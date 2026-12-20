import express, { type Request, Response } from "express";
import { registerRoutes } from "./routes";
import { serveStatic, log } from "./static";
import { checkDbConnection } from "./db";
import { runMigrations } from "./migrate";
import { storage } from "./storage";
import { env } from "./env";
import { redisService } from "./services/redis.service";
import {
  initObservability,
  shutdownObservability,
  observabilityMiddleware,
  metrics,
} from "./services/observability.service";
import { emitStructuredLog } from "./services/logger.service";

initObservability();

const app = express();

// Optional CORS allowlist for split frontend/backend deployments (e.g., Vercel -> Render)
if (env.CORS_ORIGINS) {
  const allowedOrigins = new Set(
    env.CORS_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean)
  );
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type, Authorization, X-CSRF-Token, X-Requested-With"
      );
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });
}

app.use(
  express.json({
    limit: "10mb",
    verify: (req, _res, buf) => {
      (req as any).rawBody = buf.toString("utf-8");
    },
  })
);
app.use(express.urlencoded({ extended: false }));
app.use(observabilityMiddleware);

// Liveness & Readiness Probes (WS10)
app.get("/livez", (_req, res) => {
  res.status(200).json({ status: "alive", uptime: process.uptime() });
});

app.get("/readyz", async (_req, res) => {
  const [isDbConnected, redisHealth] = await Promise.all([
    checkDbConnection(),
    redisService.checkHealth(),
  ]);
  metrics.dbConnectedGauge.set(isDbConnected ? 1 : 0);
  metrics.redisConnectedGauge.set(redisHealth.connected ? 1 : 0);

  if (isDbConnected || (env.NODE_ENV !== "production" && !process.env.DATABASE_URL)) {
    res.status(200).json({ status: "ready", database: isDbConnected, redis: redisHealth });
  } else {
    res.status(503).json({ status: "unhealthy", database: false, redis: redisHealth });
  }
});

const healthHandler = async (_req: Request, res: Response) => {
  const [isDbConnected, redisHealth] = await Promise.all([
    checkDbConnection(),
    redisService.checkHealth(),
  ]);
  metrics.dbConnectedGauge.set(isDbConnected ? 1 : 0);
  metrics.redisConnectedGauge.set(redisHealth.connected ? 1 : 0);

  const payload: Record<string, any> = {
    status: "ok",
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    environment: env.NODE_ENV,
    database: {
      connected: isDbConnected,
      mode: process.env.DATABASE_URL ? "postgresql" : "in-memory-fallback",
    },
    redis: redisHealth,
  };
  if (env.NODE_ENV !== "production") {
    const memoryUsage = process.memoryUsage();
    payload.memory = {
      rssMb: Math.round(memoryUsage.rss / 1024 / 1024),
      heapTotalMb: Math.round(memoryUsage.heapTotal / 1024 / 1024),
      heapUsedMb: Math.round(memoryUsage.heapUsed / 1024 / 1024),
    };
  }
  res.json(payload);
};

app.get("/health", healthHandler);
app.get("/api/health", healthHandler);

(async () => {
  try {
    await runMigrations();
  } catch (err: any) {
    emitStructuredLog("ERROR", "startup.migration_failed", { error: err?.message });
  }

  if (process.env.ADMIN_EMAIL) {
    try {
      const admin = await storage.getUserByEmail(process.env.ADMIN_EMAIL);
      if (admin && admin.role !== "admin" && admin.role !== "super_admin") {
        await storage.updateUser(admin.id, { role: "admin", isVerified: true });
        emitStructuredLog("INFO", "startup.admin_bootstrapped", { adminId: admin.id });
      }
    } catch (e: any) {
      emitStructuredLog("WARN", "startup.admin_bootstrap_skipped", { error: e?.message });
    }
  }

  const server = await registerRoutes(app);

  if (process.env.NODE_ENV === "development") {
    try {
      const { setupVite } = await import("./vite");
      await setupVite(app, server);
    } catch (err: any) {
      emitStructuredLog("WARN", "startup.vite_fallback", { error: err?.message });
      serveStatic(app);
    }
  } else {
    serveStatic(app);
  }

  const port = parseInt(env.PORT, 10);
  server.listen(port, "0.0.0.0", () => {
    log(`🚀 CampusRideshare server running on port ${port} (${env.NODE_ENV})`);
  });

  let shuttingDown = false;
  const gracefulShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    emitStructuredLog("INFO", "server.shutdown_started", { signal });
    server.close(async () => {
      await Promise.allSettled([shutdownObservability(), redisService.close()]);
      emitStructuredLog("INFO", "server.shutdown_complete", { signal });
      process.exit(0);
    });
    setTimeout(() => {
      process.exit(1);
    }, 8000).unref();
  };

  process.once("SIGTERM", () => void gracefulShutdown("SIGTERM"));
  process.once("SIGINT", () => void gracefulShutdown("SIGINT"));
})();
