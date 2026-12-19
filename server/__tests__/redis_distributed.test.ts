import assert from "node:assert";
import express from "express";
import WebSocket from "ws";
import type { AddressInfo } from "node:net";
import { registerRoutes } from "../routes";
import { storage } from "../storage";
import { signAccessToken } from "../routes/auth.routes";
import { redisService } from "../services/redis.service";

async function runRedisDistributedTests() {
  console.log("🧪 Running Redis Distributed Rate Limit, Ticket & Pub/Sub Multi-Instance Tests...");

  const health = await redisService.checkHealth();
  if (!process.env.REDIS_URL) {
    console.log("ℹ️ REDIS_URL not set; skipping live Redis multi-instance test.");
    return;
  }
  assert.strictEqual(health.connected, true, "Redis must be connected when REDIS_URL is set");

  // 1. Test distributed rate limiting across calls
  const rlKey = `dist_rl_${Date.now()}`;
  const r1 = await redisService.consumeRateLimit("test", rlKey, 2, 10_000);
  const r2 = await redisService.consumeRateLimit("test", rlKey, 2, 10_000);
  const r3 = await redisService.consumeRateLimit("test", rlKey, 2, 10_000);
  assert.strictEqual(r1.allowed, true);
  assert.strictEqual(r2.allowed, true);
  assert.strictEqual(r3.allowed, false, "3rd request over Redis limit must be rejected");

  // 2. Test single-use Redis wsTicket
  const ticket = await redisService.issueWsTicket("user-redis-123", 30);
  const firstConsume = await redisService.consumeWsTicket(ticket);
  const secondConsume = await redisService.consumeWsTicket(ticket);
  assert.strictEqual(firstConsume, "user-redis-123");
  assert.strictEqual(secondConsume, null, "Redis wsTicket must be strictly single-use");

  // 3. Test multi-instance WebSocket event delivery across two Express/WSS servers sharing Redis
  const appA = express();
  appA.use(express.json());
  const serverA = await registerRoutes(appA);

  const appB = express();
  appB.use(express.json());
  const serverB = await registerRoutes(appB);

  await Promise.all([
    new Promise<void>((res) => serverA.listen(0, "127.0.0.1", () => res())),
    new Promise<void>((res) => serverB.listen(0, "127.0.0.1", () => res())),
  ]);

  const portA = (serverA.address() as AddressInfo).port;
  const user = await storage.createUser({
    email: `redis_ws_${Date.now()}@campus.edu`,
    password: "hashedpassword123",
    fullName: "Redis MultiNode User",
    academicYear: "Senior",
    gender: "Female",
    major: "Distributed Systems",
  });
  await storage.updateUser(user.id, { isVerified: true });
  const token = signAccessToken({ id: user.id, email: user.email, role: "student" });

  // Client connects to Instance A
  const ws = new WebSocket(`ws://127.0.0.1:${portA}/ws?token=${encodeURIComponent(token)}`);
  try {
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });

    // Wait briefly for connection binding on Instance A
    await new Promise((r) => setTimeout(r, 150));

    const msgPromise = new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out waiting for cross-instance Redis WS event")), 3000);
      ws.on("message", (raw) => {
        const parsed = JSON.parse(raw.toString());
        if (parsed.type === "cross_instance_ping") {
          clearTimeout(timer);
          resolve(parsed);
        }
      });
    });

    // Instance B emits event to user connected on Instance A -> delivered via Redis Pub/Sub!
    (appB as any).sendToUser(user.id, { type: "cross_instance_ping", from: "instance_B" });
    const received = await msgPromise;
    assert.strictEqual(received.from, "instance_B");

    console.log("✅ Passed: Distributed Redis rate limits, single-use wsTickets & multi-instance WS Pub/Sub verified!");
  } finally {
    ws.close();
    await Promise.all([
      new Promise<void>((res) => serverA.close(() => res())),
      new Promise<void>((res) => serverB.close(() => res())),
    ]);
    await redisService.close();
  }
}

runRedisDistributedTests()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error("❌ Redis Distributed Test Failed:", err);
    process.exit(1);
  });
