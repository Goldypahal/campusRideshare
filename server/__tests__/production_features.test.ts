import { describe, it, expect, beforeAll } from "vitest";
import express from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { registerRoutes } from "../routes";
import { storage } from "../storage";
import { extendedStorage } from "../extended-storage";
import { signAccessToken } from "../routes/auth.routes";
import { emailService } from "../services/email.service";
import { redisService } from "../services/redis.service";
import { safetyEscalationService } from "../services/safety-escalation.service";
import { hasPermission, canAssignRole } from "../services/rbac.service";
import { env } from "../env";

function extractCookieMap(setCookieHeaders: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const h of setCookieHeaders) {
    const [pair] = h.split(";");
    const eq = pair.indexOf("=");
    if (eq > 0) {
      map[pair.slice(0, eq).trim()] = decodeURIComponent(pair.slice(eq + 1).trim());
    }
  }
  return map;
}

describe("CampusRide Production Engineering Suite (WS1-WS10)", () => {
  let baseUrl = "";
  let httpServer: any;

  beforeAll(async () => {
    const app = express();
    app.use(
      express.json({
        verify: (req, _res, buf) => {
          (req as any).rawBody = buf.toString("utf-8");
        },
      })
    );
    app.use(express.urlencoded({ extended: false }));
    httpServer = await registerRoutes(app);
    const redisClient = redisService.getCommandClient();
    if (redisClient) {
      const rlKeys = await redisClient.keys("campusride:rl:auth:*");
      if (rlKeys.length > 0) await redisClient.del(...rlKeys);
    }
    await new Promise<void>((resolve) => {
      httpServer.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = httpServer.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;

    return async () => {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    };
  });

  it("WS1: Refresh token rotation, reuse detection, CSRF, password reset & RBAC hierarchy", async () => {
    const email = `ws1_${Date.now()}@campus.edu`;
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: "strongpassword123",
        fullName: "WS1 Student",
        academicYear: "Junior",
        gender: "Female",
        major: "CS",
      }),
    });
    expect(regRes.status).toBe(201);
    const regData = await regRes.json();
    expect(regData.expiresInSeconds).toBeLessThanOrEqual(900);

    const cookies1 = extractCookieMap(regRes.headers.getSetCookie());
    expect(cookies1.campusride_refresh).toBeTruthy();
    expect(cookies1.campusride_csrf).toBeTruthy();

    // Refresh without CSRF fails (403)
    const csrfFailRes = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: "POST",
      headers: { Cookie: `campusride_refresh=${cookies1.campusride_refresh}` },
    });
    expect(csrfFailRes.status).toBe(403);

    // Valid refresh rotates cookie
    const refreshRes = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: "POST",
      headers: {
        Cookie: `campusride_refresh=${cookies1.campusride_refresh}; campusride_csrf=${cookies1.campusride_csrf}`,
        "X-CSRF-Token": cookies1.campusride_csrf,
      },
    });
    expect(refreshRes.status).toBe(200);
    const cookies2 = extractCookieMap(refreshRes.headers.getSetCookie());
    expect(cookies2.campusride_refresh).not.toBe(cookies1.campusride_refresh);

    // Presenting old refresh token (reuse attack) revokes entire session family (401)
    const reuseRes = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: "POST",
      headers: {
        Cookie: `campusride_refresh=${cookies1.campusride_refresh}; campusride_csrf=${cookies1.campusride_csrf}`,
        "X-CSRF-Token": cookies1.campusride_csrf,
      },
    });
    expect(reuseRes.status).toBe(401);
    const reuseBody = await reuseRes.json();
    expect(reuseBody.code).toBe("REFRESH_TOKEN_REUSED");

    // Subsequent attempt using cookies2 from the revoked family must also fail (401)
    const postRevokeRes = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: "POST",
      headers: {
        Cookie: `campusride_refresh=${cookies2.campusride_refresh}; campusride_csrf=${cookies2.campusride_csrf}`,
        "X-CSRF-Token": cookies2.campusride_csrf,
      },
    });
    expect(postRevokeRes.status).toBe(401);

    // Password reset lifecycle
    const forgotRes = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    expect(forgotRes.status).toBe(200);
    const resetEmail = emailService.getRecentSentEmail(email);
    expect(resetEmail?.rawToken).toBeTruthy();

    const resetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: resetEmail!.rawToken, newPassword: "newstrongpassword456" }),
    });
    expect(resetRes.status).toBe(200);

    // Login succeeds with new password
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "newstrongpassword456" }),
    });
    expect(loginRes.status).toBe(200);

    // RBAC hierarchy checks
    expect(hasPermission("moderator", "verification:review")).toBe(true);
    expect(hasPermission("moderator", "admin:assign_role")).toBe(false);
    expect(canAssignRole("admin", "super_admin")).toBe(false);
    expect(canAssignRole("super_admin", "super_admin")).toBe(true);
  });

  it("WS2 & WS3: T2/T3 verification upload, malware/magic-byte check, signed download, moderator approval & persistent audit logs", async () => {
    const student = await storage.createUser({
      email: `verif_student_${Date.now()}@campus.edu`,
      password: "hashedpassword123",
      fullName: "Verif Student",
      academicYear: "Senior",
      gender: "Male",
      major: "ME",
    });
    await storage.updateUser(student.id, { isVerified: true });

    const mod = await storage.createUser({
      email: `verif_mod_${Date.now()}@campus.edu`,
      password: "hashedpassword123",
      fullName: "Campus Mod",
      academicYear: "Graduate",
      gender: "Female",
      major: "Security",
    });
    await storage.updateUser(mod.id, { role: "moderator", isVerified: true });

    const admin = await storage.createUser({
      email: `verif_admin_${Date.now()}@campus.edu`,
      password: "hashedpassword123",
      fullName: "Campus Admin",
      academicYear: "Graduate",
      gender: "Non-binary",
      major: "Admin",
    });
    await storage.updateUser(admin.id, { role: "admin", isVerified: true });

    const studentToken = signAccessToken({ id: student.id, email: student.email, role: "student" });
    const modToken = signAccessToken({ id: mod.id, email: mod.email, role: "moderator" });
    const adminToken = signAccessToken({ id: admin.id, email: admin.email, role: "admin" });

    // Spoofed PNG magic bytes rejected (400)
    const spoofRes = await fetch(`${baseUrl}/api/verification/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({
        tier: "T3",
        documentType: "driver_license",
        filename: "fake.png",
        mimeType: "image/png",
        contentBase64: Buffer.from("NOT_A_PNG_FILE").toString("base64"),
      }),
    });
    expect(spoofRes.status).toBe(400);

    // Valid PNG magic bytes accepted
    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const submitRes = await fetch(`${baseUrl}/api/verification/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({
        tier: "T3",
        documentType: "driver_license",
        filename: "dl.png",
        mimeType: "image/png",
        contentBase64: validPng.toString("base64"),
      }),
    });
    expect(submitRes.status).toBe(201);
    const submission = await submitRes.json();
    expect(submission.status).toBe("PENDING");
    expect(submission.storageKey).toBeUndefined();

    // Student forbidden from moderator queue (403)
    const forbiddenQueue = await fetch(`${baseUrl}/api/verification/queue`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    expect(forbiddenQueue.status).toBe(403);

    // Moderator views queue & downloads signed URL
    const queueRes = await fetch(`${baseUrl}/api/verification/queue`, {
      headers: { Authorization: `Bearer ${modToken}` },
    });
    expect(queueRes.status).toBe(200);
    const queueData = await queueRes.json();
    const item = queueData.items.find((i: any) => i.id === submission.id);
    expect(item?.signedDownloadUrl).toBeTruthy();

    const dlRes = await fetch(`${baseUrl}${item.signedDownloadUrl}`);
    expect(dlRes.status).toBe(200);
    const tamperedDl = await fetch(`${baseUrl}${item.signedDownloadUrl.slice(0, -4)}0000`);
    expect(tamperedDl.status).toBe(403);

    // Moderator approves T3 -> user upgraded to T3 & driver
    const reviewRes = await fetch(`${baseUrl}/api/verification/${submission.id}/review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${modToken}` },
      body: JSON.stringify({ status: "APPROVED", reviewNotes: "Valid DL verified" }),
    });
    expect(reviewRes.status).toBe(200);
    const updatedStudent = await storage.getUser(student.id);
    expect(updatedStudent?.verificationTier).toBe("T3");
    expect(updatedStudent?.role).toBe("driver");

    // Admin queries persistent audit trail
    const auditRes = await fetch(`${baseUrl}/api/admin/audit-logs?eventType=VERIFICATION_REVIEW`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(auditRes.status).toBe(200);
    const auditBody = await auditRes.json();
    expect(auditBody.auditLogs.some((a: any) => a.resourceId === submission.id)).toBe(true);

    // Clean uploaded test artifact
    const dir = path.resolve(process.cwd(), env.UPLOAD_STORAGE_DIR);
    if (fs.existsSync(dir)) {
      for (const f of fs.readdirSync(dir)) {
        if (f.startsWith(student.id)) fs.unlinkSync(path.join(dir, f));
      }
    }
  });

  it("WS5, WS6 & WS7: Trip PIN, Live GPS, Share-My-Trip, SOS escalation, Recurring RRULEs, Cost-Cap & Double-Entry Ledger", async () => {
    const driver = await storage.createUser({
      email: `ws5_driver_${Date.now()}@campus.edu`,
      password: "hashedpassword123",
      fullName: "Safety Driver",
      academicYear: "Senior",
      gender: "Female",
      major: "EE",
    });
    await storage.updateUser(driver.id, { isVerified: true });

    const passenger = await storage.createUser({
      email: `ws5_pass_${Date.now()}@campus.edu`,
      password: "hashedpassword123",
      fullName: "Safety Rider",
      academicYear: "Junior",
      gender: "Male",
      major: "Math",
    });
    await storage.updateUser(passenger.id, { isVerified: true });

    const driverToken = signAccessToken({ id: driver.id, email: driver.email, role: "driver" });
    const passToken = signAccessToken({ id: passenger.id, email: passenger.email, role: "student" });

    // Cost-sharing gouging rejected (400)
    const gougeRes = await fetch(`${baseUrl}/api/rides`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${driverToken}` },
      body: JSON.stringify({
        origin: "Hostel A",
        destination: "Library",
        date: "2027-01-10",
        time: "09:00",
        availableSeats: 2,
        costPerPerson: 999,
      }),
    });
    expect(gougeRes.status).toBe(400);

    // Recurring ride via RFC 5545 RRULE creates parent + occurrences
    const offerRes = await fetch(`${baseUrl}/api/rides`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${driverToken}` },
      body: JSON.stringify({
        origin: "Hostel A",
        destination: "Airport",
        date: "2027-01-11",
        time: "09:00",
        availableSeats: 2,
        costPerPerson: 80,
        isRecurring: true,
        recurrenceRrule: "FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=3",
      }),
    });
    expect(offerRes.status).toBe(201);
    const ride = await offerRes.json();
    expect(ride.generatedOccurrencesCount).toBe(2);

    // Book & accept ride
    const reqRes = await fetch(`${baseUrl}/api/ride-requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${passToken}` },
      body: JSON.stringify({ rideId: ride.id, seatsRequested: 1 }),
    });
    expect(reqRes.status).toBe(201);
    const rideReq = await reqRes.json();

    const acceptRes = await fetch(`${baseUrl}/api/ride-requests/${rideReq.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${driverToken}` },
      body: JSON.stringify({ status: "accepted" }),
    });
    expect(acceptRes.status).toBe(200);

    // Trip PIN generation + verification
    const pinGenRes = await fetch(`${baseUrl}/api/safety/trips/${ride.id}/pin/generate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${passToken}` },
    });
    expect(pinGenRes.status).toBe(201);
    const { pin } = await pinGenRes.json();
    expect(pin).toMatch(/^\d{4}$/);

    const badPinRes = await fetch(`${baseUrl}/api/safety/trips/${ride.id}/pin/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${driverToken}` },
      body: JSON.stringify({ pin: pin === "0000" ? "9999" : "0000" }),
    });
    expect(badPinRes.status).toBe(400);

    const goodPinRes = await fetch(`${baseUrl}/api/safety/trips/${ride.id}/pin/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${driverToken}` },
      body: JSON.stringify({ pin }),
    });
    expect(goodPinRes.status).toBe(200);

    // Live GPS update + participant read + Share-My-Trip link
    const gpsPostRes = await fetch(`${baseUrl}/api/safety/trips/${ride.id}/location`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${driverToken}` },
      body: JSON.stringify({ latitude: 30.758, longitude: 76.768, speedKmh: 28 }),
    });
    expect(gpsPostRes.status).toBe(201);

    const gpsGetRes = await fetch(`${baseUrl}/api/safety/trips/${ride.id}/location`, {
      headers: { Authorization: `Bearer ${passToken}` },
    });
    expect(gpsGetRes.status).toBe(200);
    const gpsData = await gpsGetRes.json();
    expect(gpsData.location.latitude).toBeCloseTo(30.758, 3);

    const shareRes = await fetch(`${baseUrl}/api/safety/trips/${ride.id}/share`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${passToken}` },
      body: JSON.stringify({ expiresHours: 2 }),
    });
    expect(shareRes.status).toBe(201);
    const shareBody = await shareRes.json();

    const publicShareRes = await fetch(`${baseUrl}/api/safety/share/${shareBody.shareToken}`);
    expect(publicShareRes.status).toBe(200);
    const publicShare = await publicShareRes.json();
    expect(publicShare.readOnly).toBe(true);
    expect(publicShare.ride.driverEmail).toBeUndefined();

    // Revoke share link -> 404
    const revokeRes = await fetch(`${baseUrl}/api/safety/trips/${ride.id}/share/${shareBody.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${passToken}` },
    });
    expect(revokeRes.status).toBe(200);
    const postRevokeShare = await fetch(`${baseUrl}/api/safety/share/${shareBody.shareToken}`);
    expect(postRevokeShare.status).toBe(404);

    // SOS escalation records honest unconfigured log when Twilio not configured
    const sosRes = await fetch(`${baseUrl}/api/safety/sos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${passToken}` },
      body: JSON.stringify({ message: "SOS Escalation Test", rideId: ride.id }),
    });
    expect(sosRes.status).toBe(201);
    const sosBody = await sosRes.json();
    const escalationRes = await safetyEscalationService.escalateIncident(sosBody.incident.id);
    expect(escalationRes.escalated).toBe(true);
    safetyEscalationService.cancelEscalation(sosBody.incident.id);

    // Razorpay payment order + HMAC verify + Double-entry ledger balance check + Refund
    const orderRes = await fetch(`${baseUrl}/api/payments/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${passToken}` },
      body: JSON.stringify({ rideRequestId: rideReq.id }),
    });
    expect(orderRes.status).toBe(201);
    const order = await orderRes.json();
    expect(order.amountPaise).toBe(8000);

    const paymentId = "pay_test_123456";
    const secret = env.RAZORPAY_KEY_SECRET || "razorpay_test_mode_secret_key";
    const sig = crypto.createHmac("sha256", secret).update(`${order.providerOrderId}|${paymentId}`).digest("hex");

    const verifyPayRes = await fetch(`${baseUrl}/api/payments/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${passToken}` },
      body: JSON.stringify({
        orderId: order.id,
        razorpayOrderId: order.providerOrderId,
        razorpayPaymentId: paymentId,
        razorpaySignature: sig,
      }),
    });
    expect(verifyPayRes.status).toBe(200);
    const verifyPayData = await verifyPayRes.json();
    expect(verifyPayData.order.status).toBe("captured");

    // Verify double-entry trial balance equals zero
    const accounts = await extendedStorage.listLedgerAccountsSummary();
    const netTrialBalance = accounts.reduce((acc, a) => acc + a.balancePaise, 0);
    expect(netTrialBalance).toBe(0);

    // Refund & verify trial balance remains zero
    const refundRes = await fetch(`${baseUrl}/api/payments/refunds`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${passToken}` },
      body: JSON.stringify({ paymentOrderId: order.id, reason: "Schedule changed" }),
    });
    expect(refundRes.status).toBe(201);
    const postRefundAccounts = await extendedStorage.listLedgerAccountsSummary();
    expect(postRefundAccounts.reduce((acc, a) => acc + a.balancePaise, 0)).toBe(0);
  });

  it("WS9: Under-18 policy, DPDP consents, personal data export & re-authenticated account deletion", async () => {
    const minorEmail = `minor_${Date.now()}@campus.edu`;
    const regMinor = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: minorEmail,
        password: "strongpassword123",
        fullName: "Young Student",
        academicYear: "Freshman",
        gender: "Prefer not to say",
        major: "Arts",
        dateOfBirth: "2012-06-01",
      }),
    });
    expect(regMinor.status).toBe(201);
    const minorData = await regMinor.json();
    expect(minorData.user.isAdult).toBe(false);
    await storage.updateUser(minorData.user.id, { isVerified: true });

    const minorRideRes = await fetch(`${baseUrl}/api/rides`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${minorData.token}` },
      body: JSON.stringify({
        origin: "Hostel A",
        destination: "Library",
        date: "2027-02-01",
        time: "10:00",
        availableSeats: 1,
        costPerPerson: 30,
      }),
    });
    expect(minorRideRes.status).toBe(403);
    expect((await minorRideRes.json()).code).toBe("AGE_RESTRICTED");

    // Consent update & DPDP export
    const consentRes = await fetch(`${baseUrl}/api/privacy/consents`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${minorData.token}` },
      body: JSON.stringify({ purpose: "location_tracking", status: "granted" }),
    });
    expect(consentRes.status).toBe(200);

    const exportRes = await fetch(`${baseUrl}/api/users/me/export`, {
      headers: { Authorization: `Bearer ${minorData.token}` },
    });
    expect(exportRes.status).toBe(200);
    const exportBody = await exportRes.json();
    expect(exportBody.profile.id).toBe(minorData.user.id);
    expect(exportBody.profile.password).toBeUndefined();

    // Wrong password blocks deletion (401)
    const badDel = await fetch(`${baseUrl}/api/privacy/delete-account`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${minorData.token}` },
      body: JSON.stringify({ password: "wrongpassword" }),
    });
    expect(badDel.status).toBe(401);

    // Valid password anonymizes account & revokes sessions
    const goodDel = await fetch(`${baseUrl}/api/privacy/delete-account`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${minorData.token}` },
      body: JSON.stringify({ password: "strongpassword123", reason: "Testing erasure" }),
    });
    expect(goodDel.status).toBe(200);
    const erasedUser = await storage.getUser(minorData.user.id);
    expect(erasedUser?.fullName).toBe("Deleted User");
    expect(erasedUser?.deletedAt).toBeTruthy();

    // Prometheus metrics endpoint responds cleanly
    const metricsRes = await fetch(`${baseUrl}/metrics`);
    expect(metricsRes.status).toBe(200);
    const metricsText = await metricsRes.text();
    expect(metricsText).toContain("campusride_http_requests_total");
  });
});
