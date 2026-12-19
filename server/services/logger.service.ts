import { AsyncLocalStorage } from "node:async_hooks";

export interface RequestLogContext {
  requestId: string;
  traceId?: string;
  userId?: string;
}

export const requestContextStorage = new AsyncLocalStorage<RequestLogContext>();

const REDACT_KEYS = new Set([
  "password",
  "newpassword",
  "token",
  "rawtoken",
  "accesstoken",
  "refreshtoken",
  "refreshtokenhash",
  "authorization",
  "cookie",
  "set-cookie",
  "secret",
  "jwt_secret",
  "pin",
  "pinhash",
  "razorpaysignature",
  "razorpay_signature",
  "documentnumber",
  "phonenumber",
  "emergencycontactphone",
]);

export function sanitizeForLog(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[MaxDepth]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    if (value.startsWith("Bearer ")) return "Bearer [REDACTED]";
    return value;
  }
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeForLog(item, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (REDACT_KEYS.has(k.toLowerCase())) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = sanitizeForLog(v, depth + 1);
    }
  }
  return out;
}

export type LogSeverity = "DEBUG" | "INFO" | "WARN" | "ERROR";

export function emitStructuredLog(
  severity: LogSeverity,
  operation: string,
  details: Record<string, unknown> = {}
) {
  const ctx = requestContextStorage.getStore();
  const payload = {
    timestamp: new Date().toISOString(),
    severity,
    service: process.env.SERVICE_NAME || "campus-rideshare-api",
    environment: process.env.NODE_ENV || "development",
    requestId: ctx?.requestId || details.requestId,
    traceId: ctx?.traceId || details.traceId,
    operation,
    ...(sanitizeForLog(details) as Record<string, unknown>),
  };

  const serialized = JSON.stringify(payload);
  if (severity === "ERROR") {
    console.error(serialized);
  } else if (severity === "WARN") {
    console.warn(serialized);
  } else {
    console.log(serialized);
  }
}
