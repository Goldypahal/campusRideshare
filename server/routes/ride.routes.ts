import { Router, type Response, type NextFunction } from "express";
import { storage } from "../storage";
import { extendedStorage } from "../extended-storage";
import { insertRideSchema, campusCreateSchema, placeCreateSchema } from "@shared/schema";
import { authenticateToken, requireVerified, type AuthRequest } from "./auth.routes";
import { requirePermission } from "../services/rbac.service";
import { rankCandidateRidesML } from "../services/matching.service";
import {
  geocodeLocation,
  calculateRouteWithProvider,
  expandRecurringRideDates,
  resolveCoordinates,
} from "../services/geospatial.service";
import { calculateMaxCostCapInr, paymentLedgerService } from "../services/payment.service";
import { logTelemetryEvent } from "../services/telemetry.service";
import { ValidationError, NotFoundError, ForbiddenError } from "../errors";

const router = Router();

function computeDepartureAtUtc(dateStr: string, timeStr: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !/^\d{1,2}:\d{2}/.test(timeStr)) return null;
  const [hh, mm] = timeStr.split(":").map((n) => parseInt(n, 10));
  const iso = `${dateStr}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

// -------------------- Multi-Campus & Places Endpoints (WS6) --------------------
router.get("/campuses", async (_req, res: Response, next: NextFunction) => {
  try {
    const items = await extendedStorage.listCampuses();
    res.json({ campuses: items });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/campuses",
  authenticateToken,
  requirePermission("admin:manage_campuses"),
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const payload = campusCreateSchema.parse(req.body);
      const campus = await extendedStorage.createCampus(payload);
      res.status(201).json(campus);
    } catch (err) {
      next(err);
    }
  }
);

router.get("/places", async (req, res: Response, next: NextFunction) => {
  try {
    const campusId = req.query.campusId ? String(req.query.campusId) : undefined;
    const items = await extendedStorage.listPlaces(campusId);
    res.json({ places: items });
  } catch (err) {
    next(err);
  }
});

router.get("/places/nearby", async (req, res: Response, next: NextFunction) => {
  try {
    const lat = parseFloat(String(req.query.lat));
    const lng = parseFloat(String(req.query.lng));
    const radiusKm = req.query.radiusKm ? parseFloat(String(req.query.radiusKm)) : 5;
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      return next(new ValidationError("Valid numeric lat and lng query parameters are required"));
    }
    const items = await extendedStorage.searchNearbyPlaces(lat, lng, Math.min(Math.max(radiusKm, 0.2), 100));
    res.json({ places: items });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/places",
  authenticateToken,
  requirePermission("admin:manage_campuses"),
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const payload = placeCreateSchema.parse(req.body);
      const place = await extendedStorage.createPlace({
        ...payload,
        campusId: payload.campusId ?? null,
        isVerified: true,
      });
      res.status(201).json(place);
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/rides/geocode
router.post("/geocode", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const query = String(req.body?.query || "").trim();
    if (!query) return next(new ValidationError("Query string is required"));
    const resolved = await geocodeLocation(query);
    if (!resolved) {
      return res.json({ found: false, location: null });
    }
    res.json({ found: true, location: resolved });
  } catch (err) {
    next(err);
  }
});

// POST /api/rides/route-preview
router.post("/route-preview", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { origin, destination, originLat, originLng, destLat, destLng, availableSeats = 1 } = req.body || {};
    const oGeo = await geocodeLocation(String(origin || ""), originLat, originLng);
    const dGeo = await geocodeLocation(String(destination || ""), destLat, destLng);
    const oCoords = oGeo || resolveCoordinates(String(origin || ""), originLat, originLng);
    const dCoords = dGeo || resolveCoordinates(String(destination || ""), destLat, destLng);
    const route = await calculateRouteWithProvider(oCoords, dCoords);
    const maxCostCap = calculateMaxCostCapInr(route.distanceKm, Number(availableSeats) || 1);
    res.json({
      originResolved: oGeo,
      destinationResolved: dGeo,
      ...route,
      maxCostCap,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/rides (Offer a Ride - Requires institutional email verification + Cost-sharing bound check)
router.post("/", authenticateToken, requireVerified, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const rideData = insertRideSchema.parse(req.body);

    const oGeo = await geocodeLocation(rideData.origin, rideData.originLat, rideData.originLng);
    const dGeo = await geocodeLocation(rideData.destination, rideData.destLat, rideData.destLng);
    const oCoords = oGeo ? { lat: oGeo.lat, lng: oGeo.lng } : resolveCoordinates(rideData.origin, rideData.originLat, rideData.originLng);
    const dCoords = dGeo ? { lat: dGeo.lat, lng: dGeo.lng } : resolveCoordinates(rideData.destination, rideData.destLat, rideData.destLng);

    const routeInfo = await calculateRouteWithProvider(oCoords, dCoords);
    const maxCostCap = calculateMaxCostCapInr(routeInfo.distanceKm, rideData.availableSeats);

    if (rideData.costPerPerson > maxCostCap) {
      return next(
        new ValidationError(
          `Cost per seat (₹${rideData.costPerPerson}) exceeds the non-commercial cost-sharing cap of ₹${maxCostCap} for this ${routeInfo.distanceKm} km trip.`
        )
      );
    }

    const departureAt = rideData.departureAt
      ? new Date(rideData.departureAt)
      : computeDepartureAtUtc(rideData.date, rideData.time);

    const baseRide = await storage.createRide({
      ...rideData,
      driverId: req.user!.id,
      originLat: rideData.originLat ?? oGeo?.lat,
      originLng: rideData.originLng ?? oGeo?.lng,
      destLat: rideData.destLat ?? dGeo?.lat,
      destLng: rideData.destLng ?? dGeo?.lng,
      routePolyline: routeInfo.polyline ?? undefined,
      routeSource: routeInfo.source,
      distanceKm: routeInfo.distanceKm,
      estimatedDurationMins: routeInfo.durationMins,
      departureAt: departureAt ?? undefined,
      maxCostCap,
    } as any);

    // If RFC 5545 RRULE provided, generate future occurrence instances deduplicated by parentRideId + occurrenceDate
    let generatedOccurrencesCount = 0;
    if (rideData.isRecurring && rideData.recurrenceRrule && /^\d{4}-\d{2}-\d{2}$/.test(rideData.date)) {
      const endDate = rideData.recurrenceEndAt ? new Date(rideData.recurrenceEndAt) : null;
      const dates = expandRecurringRideDates({
        startDateIso: rideData.date,
        rruleString: rideData.recurrenceRrule,
        endDate,
        maxOccurrences: 12,
      });

      const existingDriverRides = await storage.getRidesByDriver(req.user!.id);
      for (const occDate of dates) {
        if (occDate === rideData.date) continue;
        const alreadyExists = existingDriverRides.some(
          (r) => r.parentRideId === baseRide.id && r.occurrenceDate === occDate
        );
        if (alreadyExists) continue;

        const occDeparture = computeDepartureAtUtc(occDate, rideData.time);
        await storage.createRide({
          ...rideData,
          driverId: req.user!.id,
          date: occDate,
          departureAt: occDeparture ?? undefined,
          parentRideId: baseRide.id,
          occurrenceDate: occDate,
          distanceKm: routeInfo.distanceKm,
          estimatedDurationMins: routeInfo.durationMins,
          routeSource: routeInfo.source,
          maxCostCap,
        } as any);
        generatedOccurrencesCount++;
      }
    }

    logTelemetryEvent("VIEW_RIDE", req.user!.id, baseRide.id, {
      action: "CREATE_RIDE",
      origin: baseRide.origin,
      generatedOccurrencesCount,
    });

    res.status(201).json({
      ...baseRide,
      generatedOccurrencesCount,
    });
  } catch (error: any) {
    next(error);
  }
});

// POST /api/rides/:id/exceptions (Skip/cancel an occurrence date on a recurring ride series)
router.post("/:id/exceptions", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const ride = await storage.getRide(req.params.id);
    if (!ride) return next(new NotFoundError("Ride not found"));
    if (ride.driverId !== req.user!.id) {
      return next(new ForbiddenError("Not authorized to modify recurrence exceptions for this ride"));
    }

    const exceptionDate = String(req.body?.date || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(exceptionDate)) {
      return next(new ValidationError("Valid YYYY-MM-DD exception date is required"));
    }

    let current: string[] = [];
    if (ride.recurrenceExceptions) {
      try {
        current = JSON.parse(ride.recurrenceExceptions);
      } catch {
        current = [];
      }
    }
    if (!current.includes(exceptionDate)) {
      current.push(exceptionDate);
    }

    const updated = await storage.updateRide(ride.id, {
      recurrenceExceptions: JSON.stringify(current),
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// GET /api/rides
router.get("/", async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const page = parseInt((req.query.page as string) || "1", 10);
    const limit = parseInt((req.query.limit as string) || "20", 10);
    const {
      origin,
      destination,
      date,
      fromDate,
      toDate,
      time,
      timeWindow,
      genderPref,
      yearPref,
      isRecurring,
      minSeats,
      campusId,
    } = req.query as Record<string, string>;

    const searchResult = await storage.searchRides({
      origin,
      destination,
      date,
      time,
      timeWindow: timeWindow ? parseInt(timeWindow, 10) : undefined,
      genderPref,
      yearPref,
      isRecurring: isRecurring !== undefined ? isRecurring === "true" : undefined,
      minSeats: minSeats ? parseInt(minSeats, 10) : undefined,
      page,
      limit,
    });

    // Apply optional date-range and campusId filters non-destructively
    if (fromDate || toDate || campusId) {
      const filteredItems = searchResult.items.filter((item) => {
        if (campusId && item.campusId !== campusId) return false;
        if (fromDate && item.date < fromDate) return false;
        if (toDate && item.date > toDate) return false;
        return true;
      });
      return res.json({
        ...searchResult,
        items: filteredItems,
        total: filteredItems.length,
      });
    }

    res.json(searchResult);
  } catch (error: any) {
    next(error);
  }
});

// GET /api/rides/smart-matches
router.get("/smart-matches", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const user = await storage.getUser(req.user!.id);
    if (!user) return next(new NotFoundError("User not found"));

    const allRides = await storage.getRides(0, 100);
    const eligibleRides = allRides.filter((ride) => {
      if (ride.status !== "active") return false;
      if (ride.availableSeats <= 0) return false;
      if (ride.driverId === req.user!.id) return false;
      return true;
    });

    const driverIds = Array.from(new Set(eligibleRides.map((r) => r.driverId)));
    const driverMap = await storage.getUsersByIds(driverIds);

    const queryParams = {
      origin: req.query.origin as string,
      destination: req.query.destination as string,
      date: req.query.date as string,
      time: req.query.time as string,
      timeWindow: req.query.timeWindow ? parseInt(req.query.timeWindow as string, 10) : undefined,
      genderPref: req.query.genderPref as string,
      yearPref: req.query.yearPref as string,
    };

    const filteredCandidates = eligibleRides
      .map((ride) => ({ ride, driver: driverMap.get(ride.driverId) || null }))
      .filter(({ ride, driver }) => {
        if (queryParams.date && ride.date !== queryParams.date) return false;
        if (
          queryParams.genderPref &&
          queryParams.genderPref !== "No preference" &&
          driver?.gender?.toLowerCase() !== queryParams.genderPref.toLowerCase()
        ) {
          return false;
        }
        if (
          queryParams.yearPref &&
          queryParams.yearPref !== "Any year" &&
          driver?.academicYear?.toLowerCase() !== queryParams.yearPref.toLowerCase()
        ) {
          return false;
        }
        return true;
      });

    const rankedCandidates = await rankCandidateRidesML(filteredCandidates, queryParams, user);

    const formattedMatches = rankedCandidates.map((c) => ({
      ...c.ride,
      driver: c.driver,
      matchPercentage: c.matchScore,
      matchBreakdown: c.breakdown,
    }));

    logTelemetryEvent("VIEW_RIDE", req.user!.id, undefined, {
      query: queryParams,
      resultsCount: formattedMatches.length,
    });

    res.json(formattedMatches);
  } catch (error: any) {
    next(error);
  }
});

// GET /api/rides/my
router.get("/my", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const rides = await storage.getRidesByDriver(req.user!.id);
    res.json(rides);
  } catch (error: any) {
    next(error);
  }
});

// GET /api/rides/:id
router.get("/:id", async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const ride = await storage.getRide(req.params.id);
    if (!ride) return next(new NotFoundError("Ride not found"));
    const driver = await storage.getUser(ride.driverId);

    if (req.user?.id) {
      logTelemetryEvent("CLICK_RIDE", req.user.id, ride.id);
    }

    res.json({
      ...ride,
      driver: driver
        ? {
            id: driver.id,
            fullName: driver.fullName,
            academicYear: driver.academicYear,
            major: driver.major,
            rating: driver.rating,
            totalRides: driver.totalRides,
            completedRidesCount: driver.completedRidesCount,
            trustScore: driver.trustScore,
            isVerified: driver.isVerified,
            verificationTier: driver.verificationTier,
          }
        : null,
    });
  } catch (error: any) {
    next(error);
  }
});

// PATCH /api/rides/:id and /api/rides/:id/status
async function handleRideUpdate(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const ride = await storage.getRide(req.params.id);
    if (!ride) return next(new NotFoundError("Ride not found"));

    if (ride.driverId !== req.user!.id) {
      return next(new ForbiddenError("Not authorized to update this ride"));
    }

    const { status, notes, vehicle } = req.body;
    const allowedStatuses = ["active", "full", "in_progress", "completed", "cancelled"];
    if (status && !allowedStatuses.includes(status)) {
      return next(new ValidationError(`Invalid status. Allowed: ${allowedStatuses.join(", ")}`));
    }

    if (status && status !== ride.status) {
      if (ride.status === "completed") {
        return res.status(400).json({
          type: "urn:problem:validation-error",
          title: "Terminal State",
          status: 400,
          detail: "Ride is already completed and cannot be transitioned to another status.",
          message: "Ride is already completed and cannot be transitioned to another status.",
        });
      }

      if (ride.status === "cancelled") {
        return res.status(400).json({
          type: "urn:problem:validation-error",
          title: "Terminal State",
          status: 400,
          detail: "Ride is already cancelled and cannot be reactivated or modified.",
          message: "Ride is already cancelled and cannot be reactivated or modified.",
        });
      }
    }

    if (status === "completed" && ride.status !== "completed") {
      if (/^\d{4}-\d{2}-\d{2}$/.test(ride.date) && /^\d{1,2}:\d{2}/.test(ride.time)) {
        const [hh, mm] = ride.time.split(":").map((x) => parseInt(x, 10));
        const departureMs = new Date(`${ride.date}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00`).getTime();
        if (!Number.isNaN(departureMs) && departureMs - Date.now() > 30 * 60 * 1000) {
          return next(new ValidationError("Cannot mark a ride completed before its scheduled departure window."));
        }
      }
    }

    if (status === "cancelled" && ride.status !== "cancelled") {
      const activeRequests = await storage.getRideRequestsByRide(ride.id);
      for (const reqItem of activeRequests) {
        if (["pending", "accepted"].includes(reqItem.status ?? "")) {
          await storage.updateRideRequest(reqItem.id, { status: "cancelled" });
          const payOrder = await extendedStorage.getPaymentOrderByIdempotencyKey(`pay_init:${reqItem.id}`);
          if (payOrder && payOrder.status === "captured") {
            await paymentLedgerService.refundOrder({
              paymentOrderId: payOrder.id,
              reason: "Ride cancelled by driver",
            }).catch(() => {});
          }
          if ((req.app as any).sendToUser) {
            (req.app as any).sendToUser(reqItem.passengerId, {
              type: "ride_cancelled_by_driver",
              rideId: ride.id,
              message: "The driver has cancelled this ride.",
            });
          }
        }
      }

      const driver = await storage.getUser(ride.driverId);
      if (driver) {
        await storage.updateUser(driver.id, {
          cancellationCount: (driver.cancellationCount || 0) + 1,
        });
      }
    }

    if (status === "completed" && ride.status !== "completed") {
      const driver = await storage.getUser(ride.driverId);
      if (driver) {
        await storage.updateUser(driver.id, {
          completedRidesCount: (driver.completedRidesCount || 0) + 1,
          totalRides: (driver.totalRides || 0) + 1,
        });
      }

      const acceptedRequests = (await storage.getRideRequestsByRide(ride.id)).filter(
        (r) => r.status === "accepted"
      );
      for (const reqItem of acceptedRequests) {
        const passenger = await storage.getUser(reqItem.passengerId);
        if (passenger) {
          await storage.updateUser(passenger.id, {
            completedRidesCount: (passenger.completedRidesCount || 0) + 1,
            totalRides: (passenger.totalRides || 0) + 1,
          });
        }
        const payOrder = await extendedStorage.getPaymentOrderByIdempotencyKey(`pay_init:${reqItem.id}`);
        if (payOrder && payOrder.status === "captured") {
          await paymentLedgerService.settleOrderToDriver(payOrder.id).catch(() => {});
        }
      }
    }

    const terminateTracking = status === "completed" || status === "cancelled";
    const updatedRide = await storage.updateRide(req.params.id, {
      ...(status ? { status } : {}),
      ...(notes !== undefined ? { notes } : {}),
      ...(vehicle !== undefined ? { vehicle } : {}),
      ...(terminateTracking ? { trackingActive: false } : {}),
    });

    if (status === "completed") {
      logTelemetryEvent("COMPLETE_RIDE", req.user!.id, ride.id);
    } else if (status === "cancelled") {
      logTelemetryEvent("CANCEL_RIDE", req.user!.id, ride.id);
    }

    if ((req.app as any).sendToRide) {
      (req.app as any).sendToRide(ride.id, {
        type: "ride_updated",
        ride: updatedRide,
      });
    }

    res.json(updatedRide);
  } catch (error: any) {
    next(error);
  }
}

router.patch("/:id", authenticateToken, handleRideUpdate);
router.patch("/:id/status", authenticateToken, handleRideUpdate);

export default router;
