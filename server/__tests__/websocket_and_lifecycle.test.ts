import assert from "node:assert";
import express from "express";
import WebSocket from "ws";
import type { AddressInfo } from "node:net";
import { registerRoutes } from "../routes";
import { storage } from "../storage";
import { signAccessToken } from "../routes/auth.routes";
import { env } from "../env";
import { emailService } from "../services/email.service";
import { errorHandler } from "../errors";
import { filterAndSortRides, type RideWithDriver } from "../../client/src/lib/matching";

async function waitForWsMessage(ws: WebSocket, predicate: (msg: any) => boolean, timeoutMs = 3000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", onMsg);
      reject(new Error("Timed out waiting for WebSocket message"));
    }, timeoutMs);

    const onMsg = (raw: WebSocket.RawData) => {
      try {
        const parsed = JSON.parse(raw.toString());
        if (predicate(parsed)) {
          clearTimeout(timer);
          ws.off("message", onMsg);
          resolve(parsed);
        }
      } catch {
        // Ignore non-JSON frames
      }
    };

    ws.on("message", onMsg);
  });
}

async function runWebsocketAndLifecycleTests() {
  console.log("🧪 Running WebSocket Isolation, Lifecycle Guards & Frontend Matching Tests...");

  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));

  const httpServer = await registerRoutes(app);
  app.use(errorHandler);

  await new Promise<void>((resolve) => {
    httpServer.listen(0, "127.0.0.1", () => resolve());
  });

  const port = (httpServer.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBaseUrl = `ws://127.0.0.1:${port}/ws`;

  const socketsToClose: WebSocket[] = [];

  try {
    // ----------------------------------------------------
    // 1. Setup Users via Registration & Admin Promotion
    // ----------------------------------------------------
    const regUser = async (email: string, fullName: string, gender = "Female") => {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password: "strongpassword123",
          fullName,
          academicYear: "Junior",
          gender,
          major: "Computer Science",
        }),
      });
      assert.strictEqual(res.status, 201, `Register ${email} must succeed`);
      const data = await res.json();
      const sent = emailService.getRecentSentEmail(email);
      assert.ok(sent?.rawToken, `Email token dispatched for ${email}`);
      return { user: data.user, token: data.token as string, rawVerifyToken: sent!.rawToken };
    };

    const driver = await regUser("ws_driver@campus.edu", "WS Driver", "Female");
    const passenger = await regUser("ws_passenger@campus.edu", "WS Passenger", "Male");
    const outsider = await regUser("ws_outsider@campus.edu", "WS Outsider", "Female");
    const responder = await regUser("ws_responder@campus.edu", "WS Responder", "Male");

    // ----------------------------------------------------
    // 2. Email Verification Token Lifecycle (Valid, Reuse, Invalid, Resend)
    // ----------------------------------------------------
    const badVerifyRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "nonexistent-token-abc" }),
    });
    assert.strictEqual(badVerifyRes.status, 400, "Invalid verification token must be rejected");

    for (const u of [driver, passenger, outsider]) {
      const vRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: u.rawVerifyToken }),
      });
      assert.strictEqual(vRes.status, 200, `Email verification for ${u.user.email} must succeed`);
    }

    const reuseRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: driver.rawVerifyToken }),
    });
    assert.strictEqual(reuseRes.status, 400, "Used verification token cannot be reused");

    const resendVerifiedRes = await fetch(`${baseUrl}/api/auth/resend-verification`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: driver.user.email }),
    });
    assert.strictEqual(resendVerifiedRes.status, 400, "Already verified account cannot resend");

    const resendResponderRes = await fetch(`${baseUrl}/api/auth/resend-verification`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: responder.user.email }),
    });
    assert.strictEqual(resendResponderRes.status, 200);
    const latestResponderEmail = emailService.getRecentSentEmail(responder.user.email);
    assert.ok(latestResponderEmail && latestResponderEmail.rawToken !== responder.rawVerifyToken);
    const verifyResponderRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: latestResponderEmail!.rawToken }),
    });
    assert.strictEqual(verifyResponderRes.status, 200);

    const adminUser = await storage.createUser({
      email: "ws_admin@campus.edu",
      password: "hashedpassword123",
      fullName: "WS Admin",
      academicYear: "Graduate",
      gender: "Non-binary",
      major: "Admin",
    });
    await storage.updateUser(adminUser.id, { role: "admin", isVerified: true });
    const adminToken = signAccessToken({ id: adminUser.id, email: adminUser.email, role: "admin" });

    const roleGrantRes = await fetch(`${baseUrl}/api/admin/users/${responder.user.id}/roles`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ role: "responder", reason: "Campus safety officer duty roster" }),
    });
    assert.strictEqual(roleGrantRes.status, 200);

    const badJwtRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: "Bearer invalid.jwt.token" },
    });
    assert.strictEqual(badJwtRes.status, 401, "Invalid JWT must return 401 Unauthorized");

    console.log("  ✅ Passed: Verification single-use, resend, invalid JWT 401 & role audit.");

    // ----------------------------------------------------
    // 3. WebSocket Ticket Auth & Single-Use Enforcement
    // ----------------------------------------------------
    const getTicket = async (token: string) => {
      const res = await fetch(`${baseUrl}/api/auth/ws-ticket`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.strictEqual(res.status, 200);
      const body = await res.json();
      return body.ticket as string;
    };

    const driverTicket = await getTicket(driver.token);
    const driverWs = new WebSocket(`${wsBaseUrl}?ticket=${encodeURIComponent(driverTicket)}`);
    socketsToClose.push(driverWs);
    await new Promise<void>((resolve, reject) => {
      driverWs.once("open", () => resolve());
      driverWs.once("error", reject);
    });

    const reusedTicketWs = new WebSocket(`${wsBaseUrl}?ticket=${encodeURIComponent(driverTicket)}`);
    socketsToClose.push(reusedTicketWs);
    const reusedCloseCode = await new Promise<number>((resolve) => {
      reusedTicketWs.once("close", (code) => resolve(code));
    });
    assert.strictEqual(reusedCloseCode, 4401, "Reused single-use WS ticket must be rejected with 4401");

    // ----------------------------------------------------
    // 4. WebSocket Room Isolation (Findings 3 & 4)
    // ----------------------------------------------------
    const createPastRideRes = await fetch(`${baseUrl}/api/rides`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${driver.token}` },
      body: JSON.stringify({
        origin: "Hostel B",
        destination: "Chandigarh Railway Station",
        date: "2026-11-10",
        time: "10:00",
        availableSeats: 2,
        costPerPerson: 50,
      }),
    });
    assert.strictEqual(createPastRideRes.status, 201);
    const ride = await createPastRideRes.json();

    const reqRes = await fetch(`${baseUrl}/api/ride-requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${passenger.token}` },
      body: JSON.stringify({ rideId: ride.id, seatsRequested: 1 }),
    });
    assert.strictEqual(reqRes.status, 201);
    const bookingReq = await reqRes.json();

    const outsiderWs = new WebSocket(`${wsBaseUrl}?ticket=${encodeURIComponent(await getTicket(outsider.token))}`);
    socketsToClose.push(outsiderWs);
    await new Promise<void>((r) => outsiderWs.once("open", () => r()));

    const outsiderIncPromise = waitForWsMessage(outsiderWs, (m) => m.type === "error");
    outsiderWs.send(JSON.stringify({ type: "subscribe_incident_stream" }));
    const outsiderIncErr = await outsiderIncPromise;
    assert.strictEqual(outsiderIncErr.code, "FORBIDDEN_INCIDENT_STREAM");

    const outsiderRidePromise = waitForWsMessage(outsiderWs, (m) => m.type === "error");
    outsiderWs.send(JSON.stringify({ type: "subscribe_ride", rideId: ride.id }));
    const outsiderRideErr = await outsiderRidePromise;
    assert.strictEqual(outsiderRideErr.code, "FORBIDDEN_RIDE_SUBSCRIPTION");

    const passWs = new WebSocket(`${wsBaseUrl}?ticket=${encodeURIComponent(await getTicket(passenger.token))}`);
    socketsToClose.push(passWs);
    await new Promise<void>((r) => passWs.once("open", () => r()));

    const pendingPassPromise = waitForWsMessage(passWs, (m) => m.type === "error");
    passWs.send(JSON.stringify({ type: "subscribe_ride", rideId: ride.id }));
    const pendingPassErr = await pendingPassPromise;
    assert.strictEqual(pendingPassErr.code, "FORBIDDEN_RIDE_SUBSCRIPTION");

    const acceptRes = await fetch(`${baseUrl}/api/ride-requests/${bookingReq.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${driver.token}` },
      body: JSON.stringify({ status: "accepted" }),
    });
    assert.strictEqual(acceptRes.status, 200);

    const passSubPromise = waitForWsMessage(passWs, (m) => m.type === "subscribed_ride");
    passWs.send(JSON.stringify({ type: "subscribe_ride", rideId: ride.id }));
    const passSubOk = await passSubPromise;
    assert.strictEqual(passSubOk.rideId, ride.id);

    const respWs = new WebSocket(`${wsBaseUrl}?ticket=${encodeURIComponent(await getTicket(responder.token))}`);
    socketsToClose.push(respWs);
    await new Promise<void>((r) => respWs.once("open", () => r()));

    const respSubPromise = waitForWsMessage(respWs, (m) => m.type === "subscribed_incident_stream");
    respWs.send(JSON.stringify({ type: "subscribe_incident_stream" }));
    await respSubPromise;

    let outsiderGotSos = false;
    outsiderWs.on("message", (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.type === "safety_incident") outsiderGotSos = true;
    });

    const respSosPromise = waitForWsMessage(respWs, (m) => m.type === "safety_incident");
    const passRideSosPromise = waitForWsMessage(passWs, (m) => m.type === "safety_incident");

    const sosRes = await fetch(`${baseUrl}/api/safety/sos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${passenger.token}` },
      body: JSON.stringify({
        rideId: ride.id,
        latitude: 30.76,
        longitude: 76.77,
        message: "Live SOS verification test",
      }),
    });
    assert.strictEqual(sosRes.status, 201);
    const sosData = await sosRes.json();
    assert.strictEqual(sosData.respondersOnline, 1, "Only authorized responder socket is counted");
    assert.strictEqual(sosData.deliveryStatus, "dispatched_to_active_responders");

    const respSosMsg = await respSosPromise;
    assert.strictEqual(respSosMsg.incident.id, sosData.incident.id);
    await passRideSosPromise;

    await new Promise((r) => setTimeout(r, 100));
    assert.strictEqual(outsiderGotSos, false, "Unauthorized student must never receive SOS broadcast");

    console.log("  ✅ Passed: WS single-use tickets, room isolation & live SOS responder dispatch.");

    // ----------------------------------------------------
    // 5. Ride Lifecycle: Premature Completion Guard & Cancellation Cascade (Finding 12)
    // ----------------------------------------------------
    const futureRideRes = await fetch(`${baseUrl}/api/rides`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${driver.token}` },
      body: JSON.stringify({
        origin: "Hostel A",
        destination: "Airport",
        date: "2099-05-01",
        time: "12:00",
        availableSeats: 2,
        costPerPerson: 100,
      }),
    });
    assert.strictEqual(futureRideRes.status, 201);
    const futureRide = await futureRideRes.json();

    const prematureCompleteRes = await fetch(`${baseUrl}/api/rides/${futureRide.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${driver.token}` },
      body: JSON.stringify({ status: "completed" }),
    });
    assert.strictEqual(prematureCompleteRes.status, 400, "Cannot mark future ride completed before departure");

    const futureReqRes = await fetch(`${baseUrl}/api/ride-requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${passenger.token}` },
      body: JSON.stringify({ rideId: futureRide.id, seatsRequested: 1 }),
    });
    const futureReq = await futureReqRes.json();

    await fetch(`${baseUrl}/api/ride-requests/${futureReq.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${driver.token}` },
      body: JSON.stringify({ status: "accepted" }),
    });

    const passCancelNotif = waitForWsMessage(passWs, (m) => m.type === "ride_cancelled_by_driver");
    const cancelRideRes = await fetch(`${baseUrl}/api/rides/${futureRide.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${driver.token}` },
      body: JSON.stringify({ status: "cancelled" }),
    });
    assert.strictEqual(cancelRideRes.status, 200);
    await passCancelNotif;

    const cascadedReq = await storage.getRideRequest(futureReq.id);
    assert.strictEqual(cascadedReq?.status, "cancelled", "Driver ride cancellation must cascade to accepted bookings");

    const searchAllRes = await fetch(`${baseUrl}/api/rides?origin=Hostel%20B&genderPref=No%20preference`);
    assert.strictEqual(searchAllRes.status, 200);
    const searchAllBody = await searchAllRes.json();
    assert.ok(searchAllBody.items.some((r: any) => r.id === ride.id), "No preference filter must not exclude rides");

    const searchGenderMismatch = await fetch(`${baseUrl}/api/rides?origin=Hostel%20B&genderPref=Male`);
    const searchGenderMismatchBody = await searchGenderMismatch.json();
    assert.ok(
      !searchGenderMismatchBody.items.some((r: any) => r.id === ride.id),
      "Female driver ride must be excluded when genderPref=Male"
    );

    console.log("  ✅ Passed: Premature completion guard, cancellation cascade & search filter parity.");

    // ----------------------------------------------------
    // 6. Frontend Matching & Filtering Utility Check
    // ----------------------------------------------------
    const sampleRides: RideWithDriver[] = [
      {
        id: "r1",
        origin: "Hostel B",
        destination: "Chandigarh Railway Station",
        date: "2026-12-01",
        time: "09:00",
        availableSeats: 2,
        costPerPerson: 50,
        driver: {
          id: "d1",
          fullName: "Asha",
          academicYear: "Senior",
          gender: "Female",
          major: "CS",
          isVerified: true,
          rating: 4.8,
          totalRides: 12,
        },
      },
      {
        id: "r2",
        origin: "Main Gate",
        destination: "Airport",
        date: "2026-12-02",
        time: "18:00",
        availableSeats: 1,
        costPerPerson: 120,
        driver: null,
      },
    ];

    const filteredByOriginAndDate = filterAndSortRides(
      sampleRides,
      { verifiedOnly: true, date: "2026-12-01", time: "09:15" },
      "Hostel",
      "Railway"
    );
    assert.strictEqual(filteredByOriginAndDate.length, 1);
    assert.strictEqual(filteredByOriginAndDate[0].id, "r1");

    const nullDriverSafe = filterAndSortRides(sampleRides, { verifiedOnly: false });
    assert.strictEqual(nullDriverSafe.length, 2, "Null driver must not throw in filterAndSortRides");

    console.log("  ✅ Passed: Client filterAndSortRides filters origin/destination/date/time & handles null driver.");
    console.log("🎉 All WebSocket, lifecycle, and client matching tests passed!");
  } finally {
    for (const s of socketsToClose) {
      try {
        s.terminate();
      } catch {}
    }
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }
}

runWebsocketAndLifecycleTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ WebSocket & Lifecycle Test Failure:", err);
    process.exit(1);
  });
