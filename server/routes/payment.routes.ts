import { Router, type Request, type Response, type NextFunction } from "express";
import crypto from "node:crypto";
import { authenticateToken, requireVerified, type AuthRequest } from "./auth.routes";
import { requirePermission } from "../services/rbac.service";
import { paymentInitiateSchema, paymentVerifySchema, refundRequestSchema } from "@shared/schema";
import {
  paymentLedgerService,
  calculateMaxCostCapInr,
  verifyRazorpayWebhookSignature,
} from "../services/payment.service";
import { extendedStorage } from "../extended-storage";
import { storage } from "../storage";
import { ValidationError, ForbiddenError, NotFoundError } from "../errors";
import { metrics } from "../services/observability.service";

const router = Router();

// GET /api/payments/cost-cap?distanceKm=...&availableSeats=...
router.get("/cost-cap", (req: Request, res: Response) => {
  const distanceKm = req.query.distanceKm ? parseFloat(String(req.query.distanceKm)) : 5;
  const availableSeats = req.query.availableSeats ? parseInt(String(req.query.availableSeats), 10) : 1;
  const maxCostPerPersonInr = calculateMaxCostCapInr(distanceKm, availableSeats);
  res.json({
    distanceKm,
    availableSeats,
    maxCostPerPersonInr,
    formula: "max(75, (distanceKm * FUEL_COST_PER_KM_INR) / (seats + 1))",
  });
});

// POST /api/payments/orders (Initiate payment order with cost-cap enforcement)
router.post(
  "/orders",
  authenticateToken,
  requireVerified,
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const payload = paymentInitiateSchema.parse(req.body);
      const order = await paymentLedgerService.initiateRidePayment({
        rideRequestId: payload.rideRequestId,
        passengerId: req.user!.id,
        idempotencyKey: payload.idempotencyKey,
      });
      res.status(201).json(order);
    } catch (err: any) {
      metrics.paymentFailuresTotal.inc({ stage: "initiate" });
      next(new ValidationError(err?.message || "Payment initiation failed"));
    }
  }
);

// POST /api/payments/verify (Server-side HMAC verification + double-entry escrow capture)
router.post(
  "/verify",
  authenticateToken,
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const payload = paymentVerifySchema.parse(req.body);
      const existing = await extendedStorage.getPaymentOrder(payload.orderId);
      if (!existing) return next(new NotFoundError("Payment order not found"));
      if (existing.passengerId !== req.user!.id && req.user!.role !== "admin") {
        return next(new ForbiddenError("Not authorized to verify this payment order"));
      }

      const result = await paymentLedgerService.verifyAndCapturePayment(payload);
      res.json(result);
    } catch (err: any) {
      metrics.paymentFailuresTotal.inc({ stage: "verify" });
      next(new ValidationError(err?.message || "Payment verification failed"));
    }
  }
);

// POST /api/payments/webhooks/razorpay (Signature verified + replay protected)
router.post("/webhooks/razorpay", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const signature = String(req.headers["x-razorpay-signature"] || "");
    const eventId = String(req.headers["x-razorpay-event-id"] || req.body?.event_id || "");
    const rawBody =
      typeof (req as any).rawBody === "string"
        ? (req as any).rawBody
        : JSON.stringify(req.body || {});

    if (!signature || !verifyRazorpayWebhookSignature(rawBody, signature)) {
      metrics.paymentFailuresTotal.inc({ stage: "webhook_signature" });
      return next(new ForbiddenError("Invalid Razorpay webhook signature"));
    }

    if (!eventId) {
      return next(new ValidationError("Missing webhook event identifier"));
    }

    // Replay protection
    const duplicate = await extendedStorage.getPaymentEventByProviderEventId(eventId);
    if (duplicate) {
      return res.json({ status: "duplicate_ignored", eventId });
    }

    const eventType = String(req.body?.event || "unknown");
    const providerOrderId = req.body?.payload?.payment?.entity?.order_id;
    const providerPaymentId = req.body?.payload?.payment?.entity?.id;
    const order = providerOrderId
      ? await extendedStorage.getPaymentOrderByProviderOrderId(providerOrderId)
      : undefined;

    await extendedStorage.createPaymentEvent({
      providerEventId: eventId,
      orderId: order?.id ?? null,
      eventType,
      payloadHash: crypto.createHash("sha256").update(rawBody).digest("hex"),
      status: "processed",
    });

    if (order && eventType === "payment.captured" && order.status !== "captured" && providerPaymentId) {
      const passengerAcct = await extendedStorage.getOrCreateLedgerAccount(order.passengerId, "passenger_clearing", order.currency);
      const escrowAcct = await extendedStorage.getOrCreateLedgerAccount(null, "ride_escrow", order.currency);
      await extendedStorage.postBalancedLedgerTransaction({
        idempotencyKey: `webhook_capture:${order.id}:${providerPaymentId}`,
        rideId: order.rideId,
        orderId: order.id,
        txType: "capture",
        description: `Webhook payment capture for ${order.id}`,
        entries: [
          { accountId: passengerAcct.id, direction: "debit", amountPaise: order.amountPaise },
          { accountId: escrowAcct.id, direction: "credit", amountPaise: order.amountPaise },
        ],
      });
      await extendedStorage.updatePaymentOrder(order.id, {
        status: "captured",
        providerPaymentId,
      });
    }

    res.json({ status: "processed", eventId });
  } catch (err) {
    next(err);
  }
});

// POST /api/payments/refunds
router.post(
  "/refunds",
  authenticateToken,
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const payload = refundRequestSchema.parse(req.body);
      const order = await extendedStorage.getPaymentOrder(payload.paymentOrderId);
      if (!order) return next(new NotFoundError("Payment order not found"));

      const isParticipant = order.passengerId === req.user!.id || order.driverId === req.user!.id;
      const isAdmin = req.user!.role === "admin" || req.user!.role === "super_admin";
      if (!isParticipant && !isAdmin) {
        return next(new ForbiddenError("Not authorized to refund this order"));
      }

      const refund = await paymentLedgerService.refundOrder(payload);
      res.status(201).json(refund);
    } catch (err: any) {
      metrics.paymentFailuresTotal.inc({ stage: "refund" });
      next(new ValidationError(err?.message || "Refund processing failed"));
    }
  }
);

// GET /api/payments/orders/:id
router.get("/orders/:id", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const order = await extendedStorage.getPaymentOrder(req.params.id);
    if (!order) return next(new NotFoundError("Payment order not found"));
    if (
      order.passengerId !== req.user!.id &&
      order.driverId !== req.user!.id &&
      req.user!.role !== "admin" &&
      req.user!.role !== "super_admin"
    ) {
      return next(new ForbiddenError("Not authorized to view this payment order"));
    }
    const ledgerEntries = await extendedStorage.listLedgerEntriesForOrder(order.id);
    res.json({ order, ledgerEntries });
  } catch (err) {
    next(err);
  }
});

// GET /api/payments/ledger (Admin/Reconciliation Summary)
router.get(
  "/ledger",
  authenticateToken,
  requirePermission("payments:reconcile"),
  async (_req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const accounts = await extendedStorage.listLedgerAccountsSummary();
      const totalBalancePaise = accounts.reduce((sum, a) => sum + a.balancePaise, 0);
      res.json({
        balanced: totalBalancePaise === 0,
        netTrialBalancePaise: totalBalancePaise,
        accounts,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
