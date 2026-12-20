import type { Request, Response, NextFunction } from "express";
import client from "prom-client";
import * as Sentry from "@sentry/node";
import { trace, SpanStatusCode, type Tracer } from "@opentelemetry/api";
import { NodeTracerProvider, BatchSpanProcessor } from "@opentelemetry/sdk-trace-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { ATTR_SERVICE_NAME } from "@opentelemetry/semantic-conventions";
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
let otelInitialized = false;
let tracerProvider: NodeTracerProvider | null = null;
let activeTracer: Tracer | null = null;

function resolveOtlpTracesUrl(endpoint: string): string {
  const trimmed = endpoint.replace(/\/+$/, "");
  return trimmed.endsWith("/v1/traces") ? trimmed : `${trimmed}/v1/traces`;
}

function getTracer(): Tracer {
  if (!activeTracer) {
    activeTracer = trace.getTracer(process.env.OTEL_SERVICE_NAME || "campusride-api", "1.0.0");
  }
  return activeTracer;
}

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

  const otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (otlpEndpoint && !otelInitialized) {
    try {
      const tracesUrl = resolveOtlpTracesUrl(otlpEndpoint);
      const serviceName = process.env.OTEL_SERVICE_NAME || "campusride-api";
      const exporter = new OTLPTraceExporter({
        url: tracesUrl,
        timeoutMillis: 3000,
      });
      const processor = new BatchSpanProcessor(exporter, {
        scheduledDelayMillis: 1000,
        exportTimeoutMillis: 3000,
        maxExportBatchSize: 100,
      });
      tracerProvider = new NodeTracerProvider({
        resource: resourceFromAttributes({
          [ATTR_SERVICE_NAME]: serviceName,
          "deployment.environment": env.NODE_ENV,
        }),
        spanProcessors: [processor],
      });
      tracerProvider.register();
      // Re-bind tracer after NodeTracerProvider registration so spans export via OTLP
      activeTracer = trace.getTracer(serviceName, "1.0.0");
      otelInitialized = true;
      emitStructuredLog("INFO", "observability.otel_initialized", {
        serviceName,
        tracesUrl,
        environment: env.NODE_ENV,
      });
    } catch (err: any) {
      emitStructuredLog("WARN", "observability.otel_init_failed", {
        error: err?.message || "Unknown OpenTelemetry initialization error",
      });
    }
  }
}

export async function shutdownObservability(): Promise<void> {
  const tasks: Promise<unknown>[] = [];

  if (tracerProvider) {
    const provider = tracerProvider;
    tracerProvider = null;
    otelInitialized = false;
    activeTracer = null;
    tasks.push(
      (async () => {
        try {
          await Promise.race([
            provider.forceFlush().then(() => provider.shutdown()),
            new Promise((resolve) => setTimeout(resolve, 4000)),
          ]);
        } catch (err: any) {
          emitStructuredLog("WARN", "observability.otel_shutdown_failed", {
            error: err?.message || "Failed to flush/shutdown OTel provider",
          });
        }
      })()
    );
  }

  if (sentryInitialized) {
    sentryInitialized = false;
    tasks.push(
      Sentry.close(2000).catch(() => {
        // Never block shutdown on external telemetry errors
      })
    );
  }

  await Promise.all(tasks);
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

export function observabilityMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = (req.headers["x-request-id"] as string) || randomUUID();
  const incomingTraceParent = req.headers["traceparent"] as string | undefined;
  const traceId = incomingTraceParent?.split("-")[1] || randomUUID().replace(/-/g, "");
  res.setHeader("X-Request-ID", requestId);
  res.setHeader("X-Trace-ID", traceId);

  const startHr = process.hrtime.bigint();

  requestContextStorage.run({ requestId, traceId }, () => {
    const safePath = (req.path || "/").split("?")[0];
    const span = getTracer().startSpan(`${req.method} ${safePath}`, {
      attributes: {
        "http.request.method": req.method,
        "http.route": safePath,
        "app.request_id": requestId,
        "app.trace_id": traceId,
      },
    });
    res.on("finish", () => {
      const durationSec = Number(process.hrtime.bigint() - startHr) / 1e9;
      const durationMs = Math.round(durationSec * 1000);
      const routeLabel = req.route?.path || safePath || "unknown";
      const statusLabel = String(res.statusCode);

      metrics.httpRequestsTotal.inc({ method: req.method, route: routeLabel, status_code: statusLabel });
      metrics.httpRequestDurationSeconds.observe(
        { method: req.method, route: routeLabel, status_code: statusLabel },
        durationSec
      );

      span.setAttribute("http.route", routeLabel);
      span.setAttribute("http.response.status_code", res.statusCode);
      span.setAttribute("http.server.duration_ms", durationMs);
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
