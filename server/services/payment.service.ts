import crypto from "node:crypto";
import { env } from "../env";
import { extendedStorage } from "../extended-storage";
import { storage } from "../storage";
import { emitStructuredLog } from "./logger.service";

/**
 * ADR 0005 Cost-Sharing Bound Formula:
 * MaxPricePerSeat = (distance_km * (fuel_cost_per_km + wear_buffer)) / (seats_offered + 1)
 * With a ₹150 short-trip / airport toll floor so short hops & airport drops aren't unfairly blocked while commercial gouging (e.g. ₹500+) is rejected.
 */
export function calculateMaxCostCapInr(distanceKm: number | null | undefined, availableSeats: number): number {
  const effectiveDistance = Math.max(distanceKm || 5, 2);
  const effectiveRatePerKm = env.FUEL_COST_PER_KM_INR * 2.5;
  const raw = (effectiveDistance * effectiveRatePerKm) / (Math.max(availableSeats, 1) + 1);
  return Math.max(150, Math.round(raw * 100) / 100);
}

export function verifyRazorpayPaymentSignature(
  razorpayOrderId: string,
  razorpayPaymentId: string,
  signature: string
): boolean {
  const secret = env.RAZORPAY_KEY_SECRET || "razorpay_test_mode_secret_key";
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
  } catch {
    return false;
  }
}

export function verifyRazorpayWebhookSignature(rawBody: string, signature: string): boolean {
  const secret = env.RAZORPAY_WEBHOOK_SECRET || env.RAZORPAY_KEY_SECRET || "razorpay_test_mode_secret_key";
  const expected = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
  } catch {
    return false;
  }
}

class PaymentLedgerService {
  public isLiveConfigured(): boolean {
    return Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
  }

  public async initiateRidePayment(params: {
    rideRequestId: string;
    passengerId: string;
    idempotencyKey?: string;
  }) {
    const request = await storage.getRideRequest(params.rideRequestId);
    if (!request) throw new Error("Ride request not found");
    if (request.passengerId !== params.passengerId) {
      throw new Error("Only the requesting passenger can initiate payment");
    }

    const ride = await storage.getRide(request.rideId);
    if (!ride) throw new Error("Ride not found");

    const idempotencyKey = params.idempotencyKey || `pay_init:${request.id}`;
    const existing = await extendedStorage.getPaymentOrderByIdempotencyKey(idempotencyKey);
    if (existing) {
      return existing;
    }

    const maxCapPerSeat = ride.maxCostCap ?? calculateMaxCostCapInr(ride.distanceKm, ride.availableSeats);
    if (ride.costPerPerson > maxCapPerSeat) {
      throw new Error(
        `Ride cost per seat (₹${ride.costPerPerson}) exceeds statutory non-commercial cost-sharing cap (₹${maxCapPerSeat})`
      );
    }

    const totalInr = Math.round(ride.costPerPerson * request.seatsRequested * 100) / 100;
    const amountPaise = Math.round(totalInr * 100);
    const maxAllowedPaise = Math.round(maxCapPerSeat * request.seatsRequested * 100);

    if (amountPaise <= 0) {
      throw new Error("Free rides (₹0) do not require a payment order");
    }

    let providerOrderId = `order_test_${crypto.randomBytes(10).toString("hex")}`;
    let provider: "razorpay" | "razorpay_test" = "razorpay_test";

    if (env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET) {
      const auth = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString("base64");
      const res = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: "INR",
          receipt: request.id,
        }),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => `HTTP ${res.status}`);
        throw new Error(`Razorpay order creation failed: ${errBody}`);
      }
      const rzOrder = (await res.json()) as { id: string };
      providerOrderId = rzOrder.id;
      provider = "razorpay";
    }

    return extendedStorage.createPaymentOrder({
      rideRequestId: request.id,
      rideId: ride.id,
      passengerId: request.passengerId,
      driverId: ride.driverId,
      amountPaise,
      maxAllowedPaise,
      currency: "INR",
      provider,
      providerOrderId,
      providerPaymentId: null,
      status: "created",
      idempotencyKey,
    });
  }

  public async verifyAndCapturePayment(params: {
    orderId: string;
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  }) {
    const order = await extendedStorage.getPaymentOrder(params.orderId);
    if (!order) throw new Error("Payment order not found");
    if (order.providerOrderId !== params.razorpayOrderId) {
      throw new Error("Order ID mismatch");
    }

    if (order.status === "captured") {
      return { order, alreadyCaptured: true };
    }

    const validSig = verifyRazorpayPaymentSignature(
      params.razorpayOrderId,
      params.razorpayPaymentId,
      params.razorpaySignature
    );
    if (!validSig) {
      throw new Error("Invalid Razorpay payment signature");
    }

    // Balanced double-entry posting: passenger_clearing (debit) -> ride_escrow (credit)
    const passengerAcct = await extendedStorage.getOrCreateLedgerAccount(order.passengerId, "passenger_clearing", order.currency);
    const escrowAcct = await extendedStorage.getOrCreateLedgerAccount(null, "ride_escrow", order.currency);

    await extendedStorage.postBalancedLedgerTransaction({
      idempotencyKey: `capture:${order.id}:${params.razorpayPaymentId}`,
      rideId: order.rideId,
      orderId: order.id,
      txType: "capture",
      description: `Escrow capture for ride request ${order.rideRequestId}`,
      entries: [
        { accountId: passengerAcct.id, direction: "debit", amountPaise: order.amountPaise },
        { accountId: escrowAcct.id, direction: "credit", amountPaise: order.amountPaise },
      ],
    });

    const updated = await extendedStorage.updatePaymentOrder(order.id, {
      status: "captured",
      providerPaymentId: params.razorpayPaymentId,
    });

    emitStructuredLog("INFO", "payment.captured_to_escrow", {
      orderId: order.id,
      amountPaise: order.amountPaise,
      provider: order.provider,
    });

    return { order: updated!, alreadyCaptured: false };
  }

  public async settleOrderToDriver(orderId: string) {
    const order = await extendedStorage.getPaymentOrder(orderId);
    if (!order) throw new Error("Payment order not found");
    if (order.status !== "captured") {
      throw new Error(`Cannot settle order with status '${order.status}'`);
    }

    const escrowAcct = await extendedStorage.getOrCreateLedgerAccount(null, "ride_escrow", order.currency);
    const driverAcct = await extendedStorage.getOrCreateLedgerAccount(order.driverId, "driver_payable", order.currency);

    return extendedStorage.postBalancedLedgerTransaction({
      idempotencyKey: `settle:${order.id}`,
      rideId: order.rideId,
      orderId: order.id,
      txType: "settlement",
      description: `Release ride escrow to driver ${order.driverId}`,
      entries: [
        { accountId: escrowAcct.id, direction: "debit", amountPaise: order.amountPaise },
        { accountId: driverAcct.id, direction: "credit", amountPaise: order.amountPaise },
      ],
    });
  }

  public async refundOrder(params: { paymentOrderId: string; amountPaise?: number; reason: string }) {
    const order = await extendedStorage.getPaymentOrder(params.paymentOrderId);
    if (!order) throw new Error("Payment order not found");
    if (order.status !== "captured") {
      throw new Error(`Only captured orders can be refunded (current status: ${order.status})`);
    }

    const refundAmount = params.amountPaise ?? order.amountPaise;
    if (refundAmount <= 0 || refundAmount > order.amountPaise) {
      throw new Error("Invalid refund amount");
    }

    const idempotencyKey = `refund:${order.id}:${refundAmount}`;
    const escrowAcct = await extendedStorage.getOrCreateLedgerAccount(null, "ride_escrow", order.currency);
    const refundClearingAcct = await extendedStorage.getOrCreateLedgerAccount(
      order.passengerId,
      "refund_clearing",
      order.currency
    );

    await extendedStorage.postBalancedLedgerTransaction({
      idempotencyKey: `ledger_${idempotencyKey}`,
      rideId: order.rideId,
      orderId: order.id,
      txType: "refund",
      description: `Reversal/refund for order ${order.id}: ${params.reason}`,
      entries: [
        { accountId: escrowAcct.id, direction: "debit", amountPaise: refundAmount },
        { accountId: refundClearingAcct.id, direction: "credit", amountPaise: refundAmount },
      ],
    });

    const refund = await extendedStorage.createRefund({
      paymentOrderId: order.id,
      providerRefundId: `rfnd_${crypto.randomBytes(8).toString("hex")}`,
      amountPaise: refundAmount,
      reason: params.reason,
      status: "processed",
      idempotencyKey,
    });

    await extendedStorage.updatePaymentOrder(order.id, { status: "refunded" });
    return refund;
  }
}

export const paymentLedgerService = new PaymentLedgerService();
