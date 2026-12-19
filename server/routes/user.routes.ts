import { Router, type Response, type NextFunction } from "express";
import { storage } from "../storage";
import { extendedStorage } from "../extended-storage";
import { authenticateToken, type AuthRequest } from "./auth.routes";
import { updateProfileSchema, calculateAgeYears } from "@shared/schema";
import { env } from "../env";
import { NotFoundError } from "../errors";

const router = Router();

// GET /api/users/me/export (DPDP Self-Service Data Export — Must precede /:id)
router.get("/me/export", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.user!.id;
    const user = await storage.getUser(userId);
    if (!user) return next(new NotFoundError("User not found"));

    const [
      offeredRides,
      rideRequests,
      ratingsReceived,
      consents,
      verificationSubmissions,
      handoffs,
      events,
      sessions,
      deletionRequests,
    ] = await Promise.all([
      storage.getRidesByDriver(userId),
      storage.getRideRequestsByPassenger(userId),
      storage.getRatingsByUser(userId),
      extendedStorage.listUserConsents(userId),
      extendedStorage.listVerificationSubmissionsByUser(userId),
      storage.getExternalRideHandoffsByUser(userId),
      storage.getRideEventsByUser(userId),
      extendedStorage.listUserSessions(userId),
      extendedStorage.listDeletionRequests(userId),
    ]);

    await extendedStorage.createAuditEvent({
      actorId: userId,
      targetUserId: userId,
      eventType: "DPDP_DATA_EXPORTED",
      resourceType: "user",
      resourceId: userId,
      ipAddress: req.ip || null,
    });

    const { password: _pw, ...safeProfile } = user;

    res.setHeader("Content-Disposition", `attachment; filename="campusride-export-${userId.slice(0, 8)}.json"`);
    res.json({
      exportedAt: new Date().toISOString(),
      dpdpNoticeVersion: "dpdp-v1",
      profile: safeProfile,
      consents,
      verificationSubmissions: verificationSubmissions.map((v) => ({
        ...v,
        storageKey: undefined,
      })),
      offeredRides,
      rideRequests,
      ratingsReceived,
      externalRideHandoffs: handoffs,
      activityEvents: events,
      activeSessionsCount: sessions.length,
      deletionRequests,
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/users/:id/stats
router.get("/:id/stats", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.params.id;
    const user = await storage.getUser(userId);
    if (!user) {
      return next(new NotFoundError("User not found"));
    }

    const completed = user.completedRidesCount || 0;
    const total = user.totalRides || 0;
    const cancellations = user.cancellationCount || 0;

    const co2SavedKg = Math.round(completed * 4.2 * 10) / 10;
    const moneySaved = completed * 150;
    const completionRate = total > 0 ? Math.round((completed / total) * 100) : 100;

    res.json({
      userId: user.id,
      totalRides: total,
      completedRides: completed,
      cancellationCount: cancellations,
      trustScore: user.trustScore || 85,
      rating: user.rating || 0,
      completionRate,
      co2SavedKg,
      moneySaved,
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/users/:id
router.get("/:id", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const user = await storage.getUser(req.params.id);
    if (!user) {
      return next(new NotFoundError("User not found"));
    }

    const isSelfOrAdmin = req.user && (req.user.id === user.id || req.user.role === "admin" || req.user.role === "super_admin");
    if (isSelfOrAdmin) {
      const { password, ...safeSelf } = user;
      return res.json(safeSelf);
    }

    // Public sanitized profile (never expose email, phoneNumber, DOB, emergency contacts)
    res.json({
      id: user.id,
      fullName: user.fullName,
      academicYear: user.academicYear,
      major: user.major,
      rating: user.rating,
      totalRides: user.totalRides,
      completedRidesCount: user.completedRidesCount,
      trustScore: user.trustScore,
      isVerified: user.isVerified,
      verificationTier: user.verificationTier,
      createdAt: user.createdAt,
    });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/users/me
router.patch("/me", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const updateData = updateProfileSchema.parse(req.body);
    let ageUpdates: Record<string, unknown> = {};
    if (updateData.dateOfBirth) {
      const age = calculateAgeYears(updateData.dateOfBirth);
      if (age !== null) {
        ageUpdates = {
          dateOfBirth: updateData.dateOfBirth,
          isAdult: age >= env.MIN_ELIGIBLE_AGE,
          ageAssuranceStatus: age >= env.MIN_ELIGIBLE_AGE ? "self_declared" : "restricted_minor",
        };
      }
    }

    const updatedUser = await storage.updateUser(req.user!.id, {
      ...(updateData.fullName ? { fullName: updateData.fullName } : {}),
      ...(updateData.academicYear ? { academicYear: updateData.academicYear } : {}),
      ...(updateData.major ? { major: updateData.major } : {}),
      ...(updateData.homeAirport !== undefined ? { homeAirport: updateData.homeAirport || null } : {}),
      ...(updateData.housingZone !== undefined ? { housingZone: updateData.housingZone || null } : {}),
      ...(updateData.phoneNumber !== undefined ? { phoneNumber: updateData.phoneNumber || null } : {}),
      ...(updateData.emergencyContactName !== undefined ? { emergencyContactName: updateData.emergencyContactName || null } : {}),
      ...(updateData.emergencyContactPhone !== undefined ? { emergencyContactPhone: updateData.emergencyContactPhone || null } : {}),
      ...ageUpdates,
    });

    if (!updatedUser) return next(new NotFoundError("User not found"));

    res.json({ ...updatedUser, password: undefined });
  } catch (error) {
    next(error);
  }
});

export default router;
