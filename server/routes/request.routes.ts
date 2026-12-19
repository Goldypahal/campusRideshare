import { Router, type Response, type NextFunction } from "express";
import { storage } from "../storage";
import { insertRideRequestSchema } from "@shared/schema";
import { authenticateToken, requireVerified, type AuthRequest } from "./auth.routes";
import { logTelemetryEvent } from "../services/telemetry.service";
import { ValidationError, NotFoundError, ConflictError } from "../errors";

const router = Router();

// POST /api/ride-requests (Request a Ride - Requires institutional email verification)
router.post("/", authenticateToken, requireVerified, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const requestData = insertRideRequestSchema.parse(req.body);
    const seatsRequested = requestData.seatsRequested || 1;

    const ride = await storage.getRide(requestData.rideId);
    if (!ride) return next(new NotFoundError("Ride not found"));

    if (ride.driverId === req.user!.id) {
      return next(new ValidationError("Cannot request your own ride"));
    }

    if (ride.status !== "active") {
      return next(new ValidationError(`Cannot request a ride that is ${ride.status}`));
    }

    if (ride.availableSeats < seatsRequested) {
      return next(
        new ValidationError(
          `Not enough seats available. Requested: ${seatsRequested}, Available: ${ride.availableSeats}`
        )
      );
    }

    const existingRequests = await storage.getRideRequestsByRide(requestData.rideId);
    const hasExistingActiveRequest = existingRequests.some(
      (r) => r.passengerId === req.user!.id && ["pending", "accepted"].includes(r.status ?? "")
    );
    if (hasExistingActiveRequest) {
      return next(new ConflictError("You already have an active or pending request for this ride"));
    }

    const rideRequest = await storage.createRideRequest({
      ...requestData,
      seatsRequested,
      passengerId: req.user!.id,
    });

    logTelemetryEvent("REQUEST_RIDE", req.user!.id, rideRequest.rideId, { seatsRequested });

    if ((req.app as any).sendToUser) {
      (req.app as any).sendToUser(ride.driverId, {
        type: "ride_request_created",
        request: rideRequest,
        ride,
      });
    }

    res.status(201).json(rideRequest);
  } catch (error: any) {
    next(error);
  }
});

// GET /api/ride-requests/my
router.get("/my", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const requests = await storage.getRideRequestsByPassenger(req.user!.id);
    const rideList = await Promise.all(
      Array.from(new Set(requests.map((r) => r.rideId))).map((rideId) => storage.getRide(rideId))
    );
    const rideMap = new Map(rideList.filter(Boolean).map((r) => [r!.id, r!]));
    const driverIds = Array.from(new Set(Array.from(rideMap.values()).map((r) => r.driverId)));
    const driverMap = await storage.getUsersByIds(driverIds);

    const requestsWithRides = requests.map((request) => {
      const ride = rideMap.get(request.rideId) || null;
      const driver = ride ? driverMap.get(ride.driverId) || null : null;
      const driverPublic = driver ? (({ password, ...rest }) => rest)(driver) : null;
      return {
        ...request,
        ride: ride ? { ...ride, driver: driverPublic } : null,
        driver: driverPublic,
      };
    });
    res.json(requestsWithRides);
  } catch (error: any) {
    next(error);
  }
});

// GET /api/ride-requests/driver/incoming
router.get("/driver/incoming", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const rides = await storage.getRidesByDriver(req.user!.id);
    const requestsPerRide = await Promise.all(
      rides.map(async (ride) => ({
        ride,
        requests: await storage.getRideRequestsByRide(ride.id),
      }))
    );
    const passengerIds = Array.from(
      new Set(requestsPerRide.flatMap(({ requests }) => requests.map((r) => r.passengerId)))
    );
    const passengerMap = await storage.getUsersByIds(passengerIds);

    const allRequests = requestsPerRide.flatMap(({ ride, requests }) =>
      requests.map((request) => {
        const passenger = passengerMap.get(request.passengerId);
        return {
          ...request,
          passenger: passenger ? (({ password, ...rest }) => rest)(passenger) : null,
          ride,
        };
      })
    );
    res.json(allRequests);
  } catch (error: any) {
    next(error);
  }
});

// Handler for request status updates (shared by PATCH and POST cancel)
async function handleUpdateRequest(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const request = await storage.getRideRequest(req.params.id);
    if (!request) return next(new NotFoundError("Request not found"));

    const ride = await storage.getRide(request.rideId);
    if (!ride) return next(new NotFoundError("Associated ride not found"));

    const { status } = req.body;
    const allowedStatuses = ["accepted", "rejected", "cancelled"];
    if (!allowedStatuses.includes(status)) {
      return next(new ValidationError(`Invalid status. Allowed: ${allowedStatuses.join(", ")}`));
    }

    const isDriver = ride.driverId === req.user!.id;
    const isPassenger = request.passengerId === req.user!.id;

    // 1. Rejection state machine checks (Bug 4 fix)
    if (status === "rejected") {
      if (!isDriver) {
        return res.status(403).json({
          type: "urn:problem:forbidden",
          title: "Forbidden",
          status: 403,
          detail: "Only the driver can reject requests",
          message: "Only the driver can reject requests",
        });
      }
      if (request.status !== "pending") {
        return res.status(400).json({
          type: "urn:problem:validation-error",
          title: "Invalid State Transition",
          status: 400,
          detail: `Cannot reject request with status '${request.status}'. Only pending requests can be rejected. To terminate an accepted booking, cancel it to restore seats.`,
          message: `Cannot reject request with status '${request.status}'. Only pending requests can be rejected. To terminate an accepted booking, cancel it to restore seats.`,
        });
      }
    }

    // 2. Cancellation state machine checks
    if (status === "cancelled") {
      if (!isPassenger && !isDriver) {
        return res.status(403).json({
          type: "urn:problem:forbidden",
          title: "Forbidden",
          status: 403,
          detail: "Not authorized to cancel this request",
          message: "Not authorized to cancel this request",
        });
      }
      if (request.status === "cancelled" || request.status === "rejected") {
        return res.status(400).json({
          type: "urn:problem:validation-error",
          title: "Invalid State Transition",
          status: 400,
          detail: `Request is already ${request.status}`,
          message: `Request is already ${request.status}`,
        });
      }

      // If cancelling an accepted booking, atomically restore seats
      if (request.status === "accepted") {
        const cancellation = await storage.cancelRideRequestAtomic(request.id, req.user!.id);
        if (!cancellation.success) {
          return res.status(400).json({
            type: "urn:problem:validation-error",
            title: "Cancellation Error",
            status: 400,
            detail: cancellation.error,
            message: cancellation.error,
          });
        }

        if ((req.app as any).sendToUser) {
          const notifyUserId = isDriver ? request.passengerId : ride.driverId;
          (req.app as any).sendToUser(notifyUserId, {
            type: "ride_request_cancelled",
            request: cancellation.request,
            ride: cancellation.ride,
          });
        }
        return res.json(cancellation.request);
      }
    }

    // 3. Acceptance state machine checks
    if (status === "accepted") {
      if (!isDriver) {
        return res.status(403).json({
          type: "urn:problem:forbidden",
          title: "Forbidden",
          status: 403,
          detail: "Only the driver can accept requests",
          message: "Only the driver can accept requests",
        });
      }
      if (request.status !== "pending") {
        return res.status(400).json({
          type: "urn:problem:validation-error",
          title: "Invalid State Transition",
          status: 400,
          detail: `Cannot accept request with status '${request.status}'. Only pending requests can be accepted.`,
          message: `Cannot accept request with status '${request.status}'. Only pending requests can be accepted.`,
        });
      }

      const reservation = await storage.acceptRideRequestAtomic(request.id, req.user!.id);
      if (!reservation.success) {
        return res.status(400).json({
          type: "urn:problem:conflict",
          title: "Reservation Conflict",
          status: 400,
          detail: reservation.error || "Cannot accept request: not enough seats available.",
          message: reservation.error || "Cannot accept request: not enough seats available.",
        });
      }

      logTelemetryEvent("ACCEPT_REQUEST", req.user!.id, ride.id, { requestId: request.id });

      if ((req.app as any).sendToUser) {
        (req.app as any).sendToUser(request.passengerId, {
          type: "ride_request_accepted",
          request: reservation.request,
          ride: reservation.ride,
        });
      }
      return res.json(reservation.request);
    }

    // Default status update for pending -> rejected or pending -> cancelled
    const updatedRequest = await storage.updateRideRequest(request.id, { status });

    if (status === "rejected") {
      logTelemetryEvent("REJECT_REQUEST", req.user!.id, ride.id, { requestId: request.id });
    }

    if ((req.app as any).sendToUser) {
      const notifyUserId = isDriver ? request.passengerId : ride.driverId;
      (req.app as any).sendToUser(notifyUserId, {
        type: `ride_request_${status}`,
        request: updatedRequest,
        ride,
      });
    }

    res.json(updatedRequest);
  } catch (error: any) {
    next(error);
  }
}

// PATCH /api/ride-requests/:id
router.patch("/:id", authenticateToken, handleUpdateRequest);

// POST /api/ride-requests/:id/cancel (Backward compatibility)
router.post("/:id/cancel", authenticateToken, (req: AuthRequest, res: Response, next: NextFunction) => {
  req.body = { status: "cancelled" };
  return handleUpdateRequest(req, res, next);
});

export default router;
