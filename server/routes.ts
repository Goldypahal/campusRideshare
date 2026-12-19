import type { Express, Request, Response, NextFunction } from "express";
import { createServer, type Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import cookieParser from "cookie-parser";
import { storage } from "./storage";
import authRouter, { validateWsTicket, verifyAccessToken } from "./routes/auth.routes";
import adminRouter from "./routes/admin.routes";
import userRouter from "./routes/user.routes";
import rideRouter from "./routes/ride.routes";
import requestRouter from "./routes/request.routes";
import messageRouter from "./routes/message.routes";
import ratingRouter from "./routes/rating.routes";
import safetyRouter from "./routes/safety.routes";
import externalRidesRouter from "./routes/external-rides.routes";
import verificationRouter from "./routes/verification.routes";
import paymentRouter from "./routes/payment.routes";
import privacyRouter from "./routes/privacy.routes";
import { hasPermission } from "./services/rbac.service";
import { redisService, type DistributedWsEnvelope } from "./services/redis.service";
import { randomUUID } from "node:crypto";
import { metrics, metricsHandler } from "./services/observability.service";
import { emitStructuredLog } from "./services/logger.service";
import { errorHandler } from "./errors";

// -------------------- Security Headers --------------------
const securityHeaders = (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-XSS-Protection", "1; mode=block");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https:; script-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss: https:;"
  );
  next();
};

export async function registerRoutes(app: Express): Promise<Server> {
  app.use(securityHeaders);
  app.use(cookieParser());

  // Initialize Redis pool & pub/sub (gracefully degrades to local mode if REDIS_URL is absent)
  await redisService.init();

  // Prometheus Metrics Endpoint (WS10)
  app.get("/metrics", metricsHandler);

  // Mount Domain Routers
  app.use("/api/auth", authRouter);
  app.use("/api/admin", adminRouter);
  app.use("/admin", adminRouter);
  app.use("/api/users", userRouter);
  app.use("/api/rides", rideRouter);
  app.use("/api/ride-requests", requestRouter);
  app.use("/api/messages", messageRouter);
  app.use("/api/ratings", ratingRouter);
  app.use("/api", ratingRouter);
  app.use("/api/safety", safetyRouter);
  app.use("/api", safetyRouter);
  app.use("/api/external-rides", externalRidesRouter);
  app.use("/api/verification", verificationRouter);
  app.use("/api/payments", paymentRouter);
  app.use("/api/privacy", privacyRouter);

  // Central RFC 7807 Problem+JSON Error Handler
  app.use(errorHandler);

  // -------------------- HARDENED DISTRIBUTED WEBSOCKET SERVER --------------------
  const httpServer = createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: "/ws" });

  wss.on("error", (err) => {
    emitStructuredLog("WARN", "ws.server_warning", { error: err.message });
  });

  interface AuthenticatedSocket extends WebSocket {
    userId?: string;
    isAlive?: boolean;
    subscribedRides?: Set<string>;
    msgCount?: number;
    lastMsgReset?: number;
  }

  const routeInstanceId = randomUUID();
  const userSockets = new Map<string, Set<AuthenticatedSocket>>();
  const rideSockets = new Map<string, Set<AuthenticatedSocket>>();
  const incidentSockets = new Set<AuthenticatedSocket>();

  function syncResponderMetrics() {
    metrics.wsConnectionsActive.set(wss.clients.size);
    redisService.setInstanceResponderCount(incidentSockets.size).catch(() => {});
  }

  function deliverLocalEnvelope(envelope: DistributedWsEnvelope) {
    try {
      const raw = JSON.stringify(envelope.event);
      if (envelope.target === "user" && envelope.targetId) {
        userSockets.get(envelope.targetId)?.forEach((c) => {
          if (c.readyState === WebSocket.OPEN) c.send(raw);
        });
      } else if (envelope.target === "ride" && envelope.targetId) {
        rideSockets.get(envelope.targetId)?.forEach((c) => {
          if (c.readyState === WebSocket.OPEN) c.send(raw);
        });
      } else if (envelope.target === "incidents") {
        incidentSockets.forEach((c) => {
          if (c.readyState === WebSocket.OPEN) c.send(raw);
        });
      } else if (envelope.target === "public") {
        wss.clients.forEach((c) => {
          const sock = c as AuthenticatedSocket;
          if (sock.userId && sock.readyState === WebSocket.OPEN) sock.send(raw);
        });
      }
    } catch (e: any) {
      emitStructuredLog("ERROR", "ws.local_delivery_error", { error: e?.message });
    }
  }

  // Listen to Redis Pub/Sub events emitted by sibling backend instances
  const unsubscribeRedis = redisService.onWsEvent((envelope) => {
    if (envelope.originInstanceId === routeInstanceId) return; // Already delivered locally
    deliverLocalEnvelope(envelope);
  });

  const heartbeatInterval = setInterval(() => {
    wss.clients.forEach((client) => {
      const socket = client as AuthenticatedSocket;
      if (socket.isAlive === false) {
        socket.terminate();
        return;
      }
      socket.isAlive = false;
      socket.ping();
    });
    syncResponderMetrics();
  }, 30000);
  heartbeatInterval.unref();

  httpServer.on("close", () => {
    clearInterval(heartbeatInterval);
    unsubscribeRedis();
    wss.close();
  });

  wss.on("close", () => {
    clearInterval(heartbeatInterval);
    unsubscribeRedis();
  });

  wss.on("connection", (socket: AuthenticatedSocket, req) => {
    socket.isAlive = true;
    socket.subscribedRides = new Set<string>();
    socket.msgCount = 0;
    socket.lastMsgReset = Date.now();

    socket.on("pong", () => {
      socket.isAlive = true;
    });

    socket.on("error", (err) => {
      emitStructuredLog("WARN", "ws.client_error", { error: err.message });
    });

    let authTimeout: NodeJS.Timeout | null = null;

    const authReadyPromise = (async () => {
      try {
        const url = new URL(req.url || "", `http://${req.headers.host || "localhost"}`);
        const ticket = url.searchParams.get("ticket");
        const token = url.searchParams.get("token");

        if (ticket) {
          const ticketUserId = await validateWsTicket(ticket);
          if (ticketUserId) {
            bindUserSocket(socket, ticketUserId);
          }
        } else if (token) {
          const decoded = verifyAccessToken(token);
          bindUserSocket(socket, decoded.id);
        }
      } catch {
        // Invalid token at connection time; falls back to 3s grace or closes
      }

      if (!socket.userId) {
        authTimeout = setTimeout(() => {
          if (!socket.userId) {
            socket.close(4401, "Authentication required within 3 seconds");
          }
        }, 3000);
      }
    })();

    socket.on("message", async (msg) => {
      await authReadyPromise;

      const now = Date.now();
      if (now - (socket.lastMsgReset || 0) > 10000) {
        socket.msgCount = 1;
        socket.lastMsgReset = now;
      } else {
        socket.msgCount = (socket.msgCount || 0) + 1;
        if (socket.msgCount > 30) {
          socket.send(JSON.stringify({ type: "error", message: "Rate limit exceeded" }));
          return;
        }
      }

      try {
        const data = JSON.parse(msg.toString());

        if (data.type === "auth") {
          if (data.ticket) {
            const ticketUserId = await validateWsTicket(data.ticket);
            if (ticketUserId) {
              bindUserSocket(socket, ticketUserId);
              if (authTimeout) clearTimeout(authTimeout);
              socket.send(JSON.stringify({ type: "auth_success", userId: ticketUserId }));
              return;
            }
          }
          if (data.token) {
            try {
              const decoded = verifyAccessToken(data.token);
              bindUserSocket(socket, decoded.id);
              if (authTimeout) clearTimeout(authTimeout);
              socket.send(JSON.stringify({ type: "auth_success", userId: decoded.id }));
            } catch {
              socket.close(4401, "Invalid auth token");
            }
            return;
          }
        }

        if (!socket.userId) {
          socket.send(JSON.stringify({ type: "error", message: "Unauthorized socket" }));
          return;
        }

        if (data.type === "ping") {
          socket.send(JSON.stringify({ type: "pong" }));
          return;
        }

        if (data.type === "subscribe_ride" && data.rideId) {
          const rideId = String(data.rideId);
          const ride = await storage.getRide(rideId);
          if (!ride) {
            socket.send(JSON.stringify({ type: "error", message: "Ride not found" }));
            return;
          }

          const isDriver = ride.driverId === socket.userId;
          let isAcceptedPassenger = false;
          if (!isDriver) {
            const requests = await storage.getRideRequestsByRide(rideId);
            isAcceptedPassenger = requests.some(
              (r) => r.passengerId === socket.userId && r.status === "accepted"
            );
          }

          if (!isDriver && !isAcceptedPassenger) {
            socket.send(
              JSON.stringify({
                type: "error",
                message: "Forbidden: Only confirmed participants (driver or accepted passenger) may subscribe to this ride room",
                code: "FORBIDDEN_RIDE_SUBSCRIPTION",
              })
            );
            return;
          }

          if (!rideSockets.has(rideId)) {
            rideSockets.set(rideId, new Set());
          }
          rideSockets.get(rideId)!.add(socket);
          socket.subscribedRides?.add(rideId);
          socket.send(JSON.stringify({ type: "subscribed_ride", rideId }));
          return;
        }

        if (data.type === "unsubscribe_ride" && data.rideId) {
          const rideId = String(data.rideId);
          rideSockets.get(rideId)?.delete(socket);
          socket.subscribedRides?.delete(rideId);
          socket.send(JSON.stringify({ type: "unsubscribed_ride", rideId }));
          return;
        }

        if (data.type === "subscribe_incident_stream") {
          const user = await storage.getUser(socket.userId!);
          if (!hasPermission(user?.role, "safety:view_active")) {
            socket.send(
              JSON.stringify({
                type: "error",
                message: "Forbidden: Responder or admin role required to subscribe to incident stream",
                code: "FORBIDDEN_INCIDENT_STREAM",
              })
            );
            return;
          }

          incidentSockets.add(socket);
          syncResponderMetrics();
          socket.send(JSON.stringify({ type: "subscribed_incident_stream" }));
          return;
        }
      } catch {
        socket.send(JSON.stringify({ type: "error", message: "Malformed JSON payload" }));
      }
    });

    socket.on("close", () => {
      if (authTimeout) clearTimeout(authTimeout);
      cleanupSocket(socket);
      syncResponderMetrics();
    });
  });

  function bindUserSocket(socket: AuthenticatedSocket, userId: string) {
    socket.userId = userId;
    if (!userSockets.has(userId)) {
      userSockets.set(userId, new Set());
    }
    userSockets.get(userId)!.add(socket);
    syncResponderMetrics();
  }

  function cleanupSocket(socket: AuthenticatedSocket) {
    if (socket.userId && userSockets.has(socket.userId)) {
      userSockets.get(socket.userId)!.delete(socket);
      if (userSockets.get(socket.userId)!.size === 0) {
        userSockets.delete(socket.userId);
      }
    }
    if (socket.subscribedRides) {
      for (const rideId of socket.subscribedRides) {
        rideSockets.get(rideId)?.delete(socket);
        if (rideSockets.get(rideId)?.size === 0) {
          rideSockets.delete(rideId);
        }
      }
    }
    incidentSockets.delete(socket);
  }

  function sendToUser(userId: string, event: any) {
    const envelope: DistributedWsEnvelope = {
      originInstanceId: routeInstanceId,
      target: "user",
      targetId: userId,
      event,
    };
    deliverLocalEnvelope(envelope);
    redisService.publishWsEvent({ target: "user", targetId: userId, event }, routeInstanceId).catch(() => {});
  }

  function sendToRide(rideId: string, event: any) {
    const envelope: DistributedWsEnvelope = {
      originInstanceId: routeInstanceId,
      target: "ride",
      targetId: rideId,
      event,
    };
    deliverLocalEnvelope(envelope);
    redisService.publishWsEvent({ target: "ride", targetId: rideId, event }, routeInstanceId).catch(() => {});
  }

  function sendToIncidentHandlers(event: any) {
    const envelope: DistributedWsEnvelope = {
      originInstanceId: routeInstanceId,
      target: "incidents",
      event,
    };
    deliverLocalEnvelope(envelope);
    redisService.publishWsEvent({ target: "incidents", event }, routeInstanceId).catch(() => {});
  }

  function broadcastPublicEvent(event: any) {
    const envelope: DistributedWsEnvelope = {
      originInstanceId: routeInstanceId,
      target: "public",
      event,
    };
    deliverLocalEnvelope(envelope);
    redisService.publishWsEvent({ target: "public", event }, routeInstanceId).catch(() => {});
  }

  (app as any).sendToUser = sendToUser;
  (app as any).sendToRide = sendToRide;
  (app as any).sendToIncidentHandlers = sendToIncidentHandlers;
  (app as any).getConnectedRespondersCount = () => incidentSockets.size;
  (app as any).broadcastPublicEvent = broadcastPublicEvent;
  (app as any).broadcastWS = broadcastPublicEvent;

  return httpServer;
}
