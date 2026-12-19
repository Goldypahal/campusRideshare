import { Router, type Request, type Response, type NextFunction } from "express";
import crypto from "node:crypto";
import { storage } from "../storage";
import { extendedStorage } from "../extended-storage";
import {
  insertSafetyIncidentSchema,
  responderShiftSchema,
  tripLocationUpdateSchema,
  tripPinVerifySchema,
} from "@shared/schema";
import { authenticateToken, type AuthRequest } from "./auth.routes";
import { requirePermission } from "../services/rbac.service";
import { redisService } from "../services/redis.service";
import { safetyEscalationService } from "../services/safety-escalation.service";
import { hashToken } from "../services/email.service";
import { logTelemetryEvent } from "../services/telemetry.service";
import { metrics } from "../services/observability.service";
import { env } from "../env";
import { NotFoundError, ForbiddenError, ValidationError } from "../errors";

const router = Router();

async function isRideParticipantOrStaff(rideId: string, userId: string, role?: string): Promise<boolean> {
  if (role && ["responder", "admin", "super_admin"].includes(role)) return true;
  const ride = await storage.getRide(rideId);
  if (!ride) return false;
  if (ride.driverId === userId) return true;
  const requests = await storage.getRideRequestsByRide(rideId);
  return requests.some((r) => r.passengerId === userId && r.status === "accepted");
}

// POST /api/safety/incidents or /api/sos (Emergency Trigger + Off-App Escalation Timer)
async function handleCreateIncident(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { latitude, longitude, message, rideId, severity } = req.body;

    const validatedData = insertSafetyIncidentSchema.parse({
      userId: req.user!.id,
      rideId: rideId || undefined,
      latitude: latitude !== undefined ? Number(latitude) : undefined,
      longitude: longitude !== undefined ? Number(longitude) : undefined,
      message: message || "EMERGENCY SOS ALERT TRIGGERED",
      severity: severity || "critical",
      status: "active",
    });

    const localResponders = (req.app as any).getConnectedRespondersCount
      ? (req.app as any).getConnectedRespondersCount()
      : 0;
    const respondersOnline = await redisService.getDistributedRespondersCount(localResponders);

    const initialDispatchStatus = respondersOnline > 0 ? "delivered_to_responder" : "dispatch_pending";

    const incident = await storage.createSafetyIncident({
      ...validatedData,
      dispatchStatus: initialDispatchStatus,
    });
    const user = await storage.getUser(req.user!.id);

    metrics.sosIncidentsTotal.inc({
      severity: incident.severity,
      dispatch_status: initialDispatchStatus,
    });

    const alertPayload = {
      type: "safety_incident",
      incident: {
        ...incident,
        userName: user?.fullName || user?.email,
      },
    };

    if ((req.app as any).sendToIncidentHandlers) {
      (req.app as any).sendToIncidentHandlers(alertPayload);
    }
    if (rideId && (req.app as any).sendToRide) {
      (req.app as any).sendToRide(rideId, alertPayload);
    }
    if ((req.app as any).sendToUser) {
      (req.app as any).sendToUser(req.user!.id, {
        type: "incident_confirmed",
        incidentId: incident.id,
        status: incident.status,
      });
    }

    // Schedule off-app SMS/Call/Webhook escalation when 0 live responders are online
    if (respondersOnline === 0) {
      safetyEscalationService.scheduleEscalation(incident.id, env.SOS_ESCALATION_DELAY_SECONDS);
    }

    logTelemetryEvent("EMERGENCY_SOS", req.user!.id, rideId, {
      emergencyIncidentId: incident.id,
      severity: incident.severity,
      respondersOnline,
    });

    const deliveryStatus =
      respondersOnline > 0 ? "dispatched_to_active_responders" : "persisted_queued_for_responders";

    res.status(201).json({
      ok: true,
      incident,
      deliveryStatus,
      respondersOnline,
      escalationScheduledSeconds: respondersOnline === 0 ? env.SOS_ESCALATION_DELAY_SECONDS : null,
      emergencyNotice:
        "Off-app notifications use configured safety channels and do not automatically place calls to public 112 dispatch. Call 112 directly in immediate danger.",
    });
  } catch (error: any) {
    next(error);
  }
}

router.post("/incidents", authenticateToken, handleCreateIncident);
router.post("/sos", authenticateToken, handleCreateIncident);

// GET /api/safety/incidents/active (Emergency Monitor Dashboard - Responders & Admins Only)
router.get(
  "/incidents/active",
  authenticateToken,
  requirePermission("safety:view_active"),
  async (_req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const activeIncidents = await storage.listActiveIncidents();
      res.json(activeIncidents);
    } catch (error: any) {
      next(error);
    }
  }
);

// GET /api/safety/incidents/:id
router.get("/incidents/:id", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const incident = await storage.getSafetyIncident(req.params.id);
    if (!incident) return next(new NotFoundError("Incident not found"));

    const currentUserId = req.user!.id;
    const currentUserRole = req.user!.role || "student";
    const isCreator = incident.userId === currentUserId;
    const isStaff = ["responder", "admin", "super_admin"].includes(currentUserRole);
    const isRideParticipant = incident.rideId
      ? await isRideParticipantOrStaff(incident.rideId, currentUserId, currentUserRole)
      : false;

    if (!isCreator && !isStaff && !isRideParticipant) {
      return res.status(403).json({
        type: "urn:problem:forbidden",
        title: "Access Denied",
        status: 403,
        detail: "Access denied: You are not authorized to view this emergency incident record.",
        message: "Access denied: You are not authorized to view this emergency incident record.",
      });
    }

    logTelemetryEvent("SAFETY_INCIDENT_ACCESSED", currentUserId, incident.rideId || undefined, {
      incidentId: req.params.id,
      role: currentUserRole,
    });

    res.json(incident);
  } catch (error: any) {
    next(error);
  }
});

// POST /api/safety/incidents/:id/escalate (Trigger immediate off-app escalation)
router.post(
  "/incidents/:id/escalate",
  authenticateToken,
  requirePermission("safety:manage_incident"),
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const result = await safetyEscalationService.escalateIncident(req.params.id);
      if (!result.escalated) {
        return next(new ValidationError("Incident not found or no longer active"));
      }
      res.json(result);
    } catch (error) {
      next(error);
    }
  }
);

// GET /api/safety/incidents/:id/escalations
router.get(
  "/incidents/:id/escalations",
  authenticateToken,
  requirePermission("safety:view_active"),
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const logs = await extendedStorage.listSafetyEscalationLogs(req.params.id);
      res.json({ logs });
    } catch (error) {
      next(error);
    }
  }
);

// PATCH /api/safety/incidents/:id/acknowledge
router.patch(
  "/incidents/:id/acknowledge",
  authenticateToken,
  requirePermission("safety:manage_incident"),
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const incident = await storage.getSafetyIncident(req.params.id);
      if (!incident) return next(new NotFoundError("Incident not found"));

      if (incident.status !== "active") {
        return next(new ValidationError(`Cannot acknowledge incident with status: ${incident.status}`));
      }

      safetyEscalationService.cancelEscalation(incident.id);

      const updated = await storage.updateSafetyIncident(req.params.id, {
        status: "acknowledged",
        dispatchStatus: "acknowledged",
        acknowledgedBy: req.user!.id,
        acknowledgedAt: new Date(),
      });

      logTelemetryEvent("SAFETY_INCIDENT_ACKNOWLEDGED", req.user!.id, incident.rideId || undefined, {
        incidentId: req.params.id,
      });

      const notifyPayload = {
        type: "incident_acknowledged",
        incidentId: incident.id,
        acknowledgedBy: req.user!.id,
      };

      if ((req.app as any).sendToUser) {
        (req.app as any).sendToUser(incident.userId, notifyPayload);
      }
      if ((req.app as any).sendToIncidentHandlers) {
        (req.app as any).sendToIncidentHandlers(notifyPayload);
      }

      res.json(updated);
    } catch (error: any) {
      next(error);
    }
  }
);

// PATCH /api/safety/incidents/:id/resolve
router.patch(
  "/incidents/:id/resolve",
  authenticateToken,
  requirePermission("safety:manage_incident"),
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const incident = await storage.getSafetyIncident(req.params.id);
      if (!incident) return next(new NotFoundError("Incident not found"));

      if (incident.status === "resolved") {
        return next(new ValidationError("Incident is already marked resolved"));
      }

      safetyEscalationService.cancelEscalation(incident.id);

      const updated = await storage.updateSafetyIncident(req.params.id, {
        status: "resolved",
        dispatchStatus: "resolved",
        resolvedBy: req.user!.id,
        resolvedAt: new Date(),
      });

      logTelemetryEvent("SAFETY_INCIDENT_RESOLVED", req.user!.id, incident.rideId || undefined, {
        incidentId: req.params.id,
      });

      const notifyPayload = {
        type: "incident_resolved",
        incidentId: incident.id,
        resolvedBy: req.user!.id,
      };

      if ((req.app as any).sendToUser) {
        (req.app as any).sendToUser(incident.userId, notifyPayload);
      }
      if ((req.app as any).sendToIncidentHandlers) {
        (req.app as any).sendToIncidentHandlers(notifyPayload);
      }

      res.json(updated);
    } catch (error: any) {
      next(error);
    }
  }
);

// -------------------- Responder Duty Rota --------------------
router.get(
  "/rota",
  authenticateToken,
  requirePermission("safety:view_active"),
  async (_req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const shifts = await extendedStorage.listActiveResponderShifts();
      res.json({ shifts });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/rota",
  authenticateToken,
  requirePermission("safety:manage_rota"),
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const payload = responderShiftSchema.parse(req.body);
      const shiftStart = new Date(payload.shiftStart);
      const shiftEnd = new Date(payload.shiftEnd);
      if (Number.isNaN(shiftStart.getTime()) || Number.isNaN(shiftEnd.getTime()) || shiftEnd <= shiftStart) {
        return next(new ValidationError("Invalid shiftStart / shiftEnd range"));
      }

      const responderId =
        req.body.responderId && ["admin", "super_admin"].includes(req.user!.role || "")
          ? String(req.body.responderId)
          : req.user!.id;

      const shift = await extendedStorage.upsertResponderShift({
        responderId,
        status: payload.status,
        shiftStart,
        shiftEnd,
        priorityOrder: payload.priorityOrder,
      });
      res.status(201).json(shift);
    } catch (error) {
      next(error);
    }
  }
);

// -------------------- Trip-Start 4-Digit PIN --------------------
router.post(
  "/trips/:rideId/pin/generate",
  authenticateToken,
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const ride = await storage.getRide(req.params.rideId);
      if (!ride) return next(new NotFoundError("Ride not found"));

      const authorized = await isRideParticipantOrStaff(ride.id, req.user!.id, req.user!.role);
      if (!authorized) {
        return next(new ForbiddenError("Only ride participants can generate a trip-start PIN"));
      }

      const pin = String(crypto.randomInt(1000, 10000));
      const pinHash = hashToken(`${ride.id}:${pin}`);
      const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000);
      await extendedStorage.setTripSecurityPin(ride.id, pinHash, expiresAt);

      // Return plaintext PIN ONLY to the requesting ride participant once at generation time
      res.status(201).json({
        rideId: ride.id,
        pin,
        expiresAt,
        notice: "Share this 4-digit PIN verbally with your driver at pickup. It cannot be retrieved again.",
      });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/trips/:rideId/pin/verify",
  authenticateToken,
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const ride = await storage.getRide(req.params.rideId);
      if (!ride) return next(new NotFoundError("Ride not found"));
      if (ride.driverId !== req.user!.id) {
        return next(new ForbiddenError("Only the ride driver may verify the trip-start PIN"));
      }

      const { pin } = tripPinVerifySchema.parse(req.body);
      const record = await extendedStorage.getTripSecurityPin(ride.id);
      if (!record) return next(new NotFoundError("No trip PIN generated for this ride"));
      if (record.verifiedAt) {
        return res.json({ verified: true, rideId: ride.id, startedAt: ride.startedAt });
      }
      if (new Date() > new Date(record.expiresAt)) {
        return next(new ValidationError("Trip PIN has expired; ask the passenger to generate a new PIN"));
      }
      if (record.failedAttempts >= record.maxAttempts) {
        return next(new ForbiddenError("Maximum trip PIN attempts exceeded", "PIN_LOCKED"));
      }

      const candidateHash = hashToken(`${ride.id}:${pin}`);
      const isMatch = crypto.timingSafeEqual(Buffer.from(candidateHash), Buffer.from(record.pinHash));
      if (!isMatch) {
        const nextAttempts = record.failedAttempts + 1;
        await extendedStorage.updateTripSecurityPin(record.id, { failedAttempts: nextAttempts });
        return next(
          new ValidationError(`Invalid trip PIN (${record.maxAttempts - nextAttempts} attempts remaining)`)
        );
      }

      const now = new Date();
      await extendedStorage.updateTripSecurityPin(record.id, { verifiedAt: now, verifiedBy: req.user!.id });
      await storage.updateRide(ride.id, { startedAt: now, trackingActive: true });

      if ((req.app as any).sendToRide) {
        (req.app as any).sendToRide(ride.id, { type: "trip_pin_verified", rideId: ride.id, startedAt: now });
      }

      res.json({ verified: true, rideId: ride.id, startedAt: now });
    } catch (error) {
      next(error);
    }
  }
);

// -------------------- Live Trip GPS Tracking --------------------
router.post(
  "/trips/:rideId/location",
  authenticateToken,
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const ride = await storage.getRide(req.params.rideId);
      if (!ride) return next(new NotFoundError("Ride not found"));
      if (ride.driverId !== req.user!.id) {
        return next(new ForbiddenError("Only the driver can publish live trip coordinates"));
      }
      if (ride.status === "completed" || ride.status === "cancelled") {
        return next(new ValidationError(`Tracking terminated: ride is ${ride.status}`));
      }

      const loc = tripLocationUpdateSchema.parse(req.body);
      const expiresAt = new Date(Date.now() + env.GPS_RETENTION_HOURS * 3600 * 1000);
      const saved = await extendedStorage.createTripLocation({
        rideId: ride.id,
        driverId: req.user!.id,
        latitude: loc.latitude,
        longitude: loc.longitude,
        accuracyMeters: loc.accuracyMeters ?? null,
        heading: loc.heading ?? null,
        speedKmh: loc.speedKmh ?? null,
        expiresAt,
      });

      if (!ride.trackingActive) {
        await storage.updateRide(ride.id, { trackingActive: true });
      }

      if ((req.app as any).sendToRide) {
        (req.app as any).sendToRide(ride.id, {
          type: "trip_location_updated",
          rideId: ride.id,
          location: saved,
        });
      }

      res.status(201).json(saved);
    } catch (error) {
      next(error);
    }
  }
);

router.get(
  "/trips/:rideId/location",
  authenticateToken,
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const ride = await storage.getRide(req.params.rideId);
      if (!ride) return next(new NotFoundError("Ride not found"));
      const authorized = await isRideParticipantOrStaff(ride.id, req.user!.id, req.user!.role);
      if (!authorized) {
        return next(new ForbiddenError("Only ride participants or responders may view live trip location"));
      }

      const latest = await extendedStorage.getLatestTripLocation(ride.id);
      if (!latest) {
        return res.json({ rideId: ride.id, trackingActive: ride.trackingActive, location: null, isStale: false });
      }

      const ageSeconds = Math.round((Date.now() - new Date(latest.recordedAt).getTime()) / 1000);
      res.json({
        rideId: ride.id,
        trackingActive: ride.trackingActive && !["completed", "cancelled"].includes(ride.status || ""),
        location: latest,
        ageSeconds,
        isStale: ageSeconds > 120,
      });
    } catch (error) {
      next(error);
    }
  }
);

// -------------------- Share-My-Trip (Expiring Read-Only Links) --------------------
router.post(
  "/trips/:rideId/share",
  authenticateToken,
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const ride = await storage.getRide(req.params.rideId);
      if (!ride) return next(new NotFoundError("Ride not found"));
      const authorized = await isRideParticipantOrStaff(ride.id, req.user!.id, req.user!.role);
      if (!authorized) {
        return next(new ForbiddenError("Only confirmed ride participants can generate a share-my-trip link"));
      }

      const rawToken = crypto.randomBytes(24).toString("hex");
      const tokenHash = hashToken(rawToken);
      const ttlHours = Math.min(Math.max(Number(req.body?.expiresHours || 6), 1), 24);
      const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000);

      const link = await extendedStorage.createTripShareLink({
        rideId: ride.id,
        createdBy: req.user!.id,
        tokenHash,
        expiresAt,
      });

      res.status(201).json({
        id: link.id,
        shareToken: rawToken,
        shareUrl: `${env.APP_URL}/api/safety/share/${rawToken}`,
        expiresAt: link.expiresAt,
      });
    } catch (error) {
      next(error);
    }
  }
);

router.delete(
  "/trips/:rideId/share/:linkId",
  authenticateToken,
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const links = await extendedStorage.listTripShareLinksByRide(req.params.rideId);
      const link = links.find((l) => l.id === req.params.linkId);
      if (!link) return next(new NotFoundError("Share link not found"));
      if (link.createdBy !== req.user!.id && !["admin", "super_admin"].includes(req.user!.role || "")) {
        return next(new ForbiddenError("Not authorized to revoke this share link"));
      }
      const revoked = await extendedStorage.revokeTripShareLink(link.id);
      res.json({ revoked: true, link: revoked });
    } catch (error) {
      next(error);
    }
  }
);

// Public read-only minimal endpoint for share-my-trip link (zero account/email/phone exposure)
router.get("/share/:token", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const link = await extendedStorage.getTripShareLinkByTokenHash(hashToken(req.params.token));
    if (!link || link.revokedAt || new Date() > new Date(link.expiresAt)) {
      return next(new NotFoundError("Share link is invalid, expired, or has been revoked"));
    }

    const ride = await storage.getRide(link.rideId);
    if (!ride) return next(new NotFoundError("Ride not found"));
    const driver = await storage.getUser(ride.driverId);
    const latestLoc =
      ride.status === "completed" || ride.status === "cancelled"
        ? null
        : await extendedStorage.getLatestTripLocation(ride.id);

    res.json({
      readOnly: true,
      ride: {
        id: ride.id,
        origin: ride.origin,
        destination: ride.destination,
        date: ride.date,
        time: ride.time,
        status: ride.status,
        driverFirstName: driver?.fullName?.split(" ")[0] || "Driver",
        vehicle: ride.vehicle,
      },
      latestLocation: latestLoc
        ? {
            latitude: latestLoc.latitude,
            longitude: latestLoc.longitude,
            recordedAt: latestLoc.recordedAt,
          }
        : null,
      expiresAt: link.expiresAt,
    });
  } catch (error) {
    next(error);
  }
});

// -------------------- Masked Calling Bridge --------------------
router.post(
  "/trips/:rideId/masked-call",
  authenticateToken,
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const ride = await storage.getRide(req.params.rideId);
      if (!ride) return next(new NotFoundError("Ride not found"));
      const authorized = await isRideParticipantOrStaff(ride.id, req.user!.id, req.user!.role);
      if (!authorized) {
        return next(new ForbiddenError("Only ride participants may initiate a masked call"));
      }
      const targetUserId = String(req.body?.targetUserId || "");
      if (!targetUserId || targetUserId === req.user!.id) {
        return next(new ValidationError("Valid targetUserId is required"));
      }
      const targetAuthorized = await isRideParticipantOrStaff(ride.id, targetUserId);
      if (!targetAuthorized) {
        return next(new ForbiddenError("Target user is not a confirmed participant in this ride"));
      }

      const session = await safetyEscalationService.createMaskedCallSession({
        rideId: ride.id,
        callerUserId: req.user!.id,
        calleeUserId: targetUserId,
      });

      res.json(session);
    } catch (error) {
      next(error);
    }
  }
);

export default router;
