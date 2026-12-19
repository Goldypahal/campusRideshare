import type { Request, Response, NextFunction } from "express";
import client from "prom-client";
import * as Sentry from "@sentry/node";
import { trace, SpanStatusCode } from "@opentelemetry/api";
import { randomUUID } from "node:crypto";
import { env } from "../env";
import { emitStructuredLog, requestContextStorage, sanitizeForLog } from "./logger.service";

const register = new client.Registry();
client.collectDefaultMetrics({ register, prefix: "campusride_" });

export const metrics = {
  httpRequestsTotal: new client.Counter({
    name: "campusride_http_requests_total",
    help: "Total HTTP requests processed",
    labelNames: ["method", "route", "status_code"],
    registers: [register],
  }),
  httpRequestDurationSeconds: new client.Histogram({
    name: "campusride_http_request_duration_seconds",
    help: "HTTP request latency in seconds",
    labelNames: ["method", "route", "status_code"],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [register],
  }),
  wsConnectionsActive: new client.Gauge({
    name: "campusride_ws_connections_active",
    help: "Current active authenticated WebSocket connections",
    registers: [register],
  }),
  sosIncidentsTotal: new client.Counter({
    name: "campusride_sos_incidents_total",
    help: "Total SOS incidents triggered",
    labelNames: ["severity", "dispatch_status"],
    registers: [register],
  }),
  paymentFailuresTotal: new client.Counter({
    name: "campusride_payment_failures_total",
    help: "Total payment verification or processing failures",
    labelNames: ["stage"],
    registers: [register],
  }),
  dbConnectedGauge: new client.Gauge({
    name: "campusride_db_connected",
    help: "PostgreSQL health status (1 = healthy, 0 = unhealthy)",
    registers: [register],
  }),
  redisConnectedGauge: new client.Gauge({
    name: "campusride_redis_connected",
    help: "Redis health status (1 = connected, 0 = disconnected)",
    registers: [register],
  }),
};

let sentryInitialized = false;

export function initObservability(): void {
  if (env.SENTRY_DSN && !sentryInitialized) {
    Sentry.init({
      dsn: env.SENTRY_DSN,
      environment: env.NODE_ENV,
      tracesSampleRate: 0.1,
      beforeSend(event) {
        if (event.request?.headers) {
          delete event.request.headers.authorization;
          delete event.request.headers.cookie;
        }
        if (event.request?.data && typeof event.request.data === "object") {
          event.request.data = sanitizeForLog(event.request.data) as Record<string, unknown>;
        }
        if (event.user) {
          delete event.user.email;
          delete event.user.ip_address;
        }
        return event;
      },
    });
    sentryInitialized = true;
    emitStructuredLog("INFO", "observability.sentry_initialized", { environment: env.NODE_ENV });
  }
}

export function captureServerException(err: unknown, context?: Record<string, unknown>): void {
  if (sentryInitialized) {
    Sentry.withScope((scope) => {
      if (context) {
        scope.setExtras(sanitizeForLog(context) as Record<string, unknown>);
      }
      Sentry.captureException(err);
    });
  }
}

const tracer = trace.getTracer("campus-rideshare-api", "1.0.0");

export function observabilityMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = (req.headers["x-request-id"] as string) || randomUUID();
  const incomingTraceParent = req.headers["traceparent"] as string | undefined;
  const traceId = incomingTraceParent?.split("-")[1] || randomUUID().replace(/-/g, "");
  res.setHeader("X-Request-ID", requestId);
  res.setHeader("X-Trace-ID", traceId);

  const startHr = process.hrtime.bigint();

  requestContextStorage.run({ requestId, traceId }, () => {
    const span = tracer.startSpan(`${req.method} ${req.path}`);
    res.on("finish", () => {
      const durationSec = Number(process.hrtime.bigint() - startHr) / 1e9;
      const durationMs = Math.round(durationSec * 1000);
      const routeLabel = req.route?.path || req.path || "unknown";
      const statusLabel = String(res.statusCode);

      metrics.httpRequestsTotal.inc({ method: req.method, route: routeLabel, status_code: statusLabel });
      metrics.httpRequestDurationSeconds.observe(
        { method: req.method, route: routeLabel, status_code: statusLabel },
        durationSec
      );

      if (res.statusCode >= 500) {
        span.setStatus({ code: SpanStatusCode.ERROR });
      }
      span.end();

      if (
        req.path.startsWith("/api") ||
        req.path === "/health" ||
        req.path === "/readyz" ||
        req.path === "/livez"
      ) {
        emitStructuredLog(res.statusCode >= 500 ? "ERROR" : "INFO", "http.request", {
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs,
        });
      }
    });
    next();
  });
}

export async function metricsHandler(_req: Request, res: Response): Promise<void> {
  res.setHeader("Content-Type", register.contentType);
  res.send(await register.metrics());
}
