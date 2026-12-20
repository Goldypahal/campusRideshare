import { z } from "zod";

const booleanFlag = (defaultValue: boolean) =>
  z.preprocess((val) => {
    if (typeof val === "boolean") return val;
    if (typeof val === "string") return val.toLowerCase() === "true" || val === "1";
    return defaultValue;
  }, z.boolean());

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.string().default("5000"),
  SERVICE_NAME: z.string().default("campus-rideshare-api"),
  APP_URL: z.string().default("http://localhost:5000"),
  JWT_SECRET: z.string().min(1, "JWT_SECRET is required"),
  JWT_ISSUER: z.string().default("campusrideshare"),
  JWT_AUDIENCE: z.string().default("campusrideshare-web"),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(900), // 15 min max
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(14),
  COOKIE_SECURE: booleanFlag(false),
  COOKIE_SAME_SITE: z.enum(["lax", "strict", "none"]).default("lax"),
  CORS_ORIGINS: z.string().optional(),
  DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().optional(),
  ML_SERVICE_URL: z.string().default("http://127.0.0.1:8000"),

  // Email Provider
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("CampusRideshare <onboarding@resend.dev>"),

  // Safety & Off-App Escalation
  SOS_ESCALATION_DELAY_SECONDS: z.coerce.number().int().min(1).max(300).default(60),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_FROM_NUMBER: z.string().optional(),
  TWILIO_PROXY_SERVICE_SID: z.string().optional(),
  SAFETY_ESCALATION_PHONE: z.string().optional(),
  SAFETY_ESCALATION_WEBHOOK_URL: z.string().optional(),
  GPS_RETENTION_HOURS: z.coerce.number().int().min(1).max(720).default(72),

  // Geospatial & Routing
  GEOCODING_PROVIDER_URL: z.string().default("https://nominatim.openstreetmap.org"),
  OSRM_BASE_URL: z.string().default("https://router.project-osrm.org"),
  GEOCODING_USER_AGENT: z.string().default("CampusRideshare/1.0 (safety@campusrideshare.edu)"),
  GEO_LIVE_LOOKUP_ENABLED: booleanFlag(false),

  // Verification & Privacy
  UPLOAD_STORAGE_DIR: z.string().default("./var/private_uploads"),
  MAX_DOCUMENT_BYTES: z.coerce.number().int().min(1024).default(5 * 1024 * 1024),
  DOCUMENT_RETENTION_DAYS: z.coerce.number().int().min(1).default(14),
  CLAMAV_HOST: z.string().optional(),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  CLAMAV_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(10000),
  MALWARE_SCANNER_WEBHOOK_URL: z.string().optional(),
  MALWARE_SCAN_FAIL_CLOSED: booleanFlag(process.env.NODE_ENV === "production"),
  MIN_ELIGIBLE_AGE: z.coerce.number().int().min(16).max(25).default(18),
  COOKIE_SIGNING_SECRET: z.string().optional(),

  // Payments & Cost Sharing
  FUEL_COST_PER_KM_INR: z.coerce.number().positive().default(10),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),

  // Observability
  SENTRY_DSN: z.string().optional(),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional(),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  // External Ride-Hailing Fallback Configuration
  EXTERNAL_RIDES_ENABLED: booleanFlag(true),
  EXTERNAL_RIDES_UBER_ENABLED: booleanFlag(true),
  EXTERNAL_RIDES_OLA_ENABLED: booleanFlag(false),
  EXTERNAL_RIDES_RAPIDO_ENABLED: booleanFlag(false),
  UBER_CLIENT_ID: z.string().default(""),
  EXTERNAL_RIDES_MATCH_THRESHOLD: z.coerce.number().default(60),
  EXTERNAL_RIDES_SOON_MINUTES: z.coerce.number().default(45),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(): Env {
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    console.warn("⚠️ Environment variables validation notice:", result.error.format());
    if (process.env.NODE_ENV === "production") {
      throw new Error("Invalid environment configuration in production. Missing required variables.");
    }
  }

  const parsed: Env = result.success
    ? result.data
    : ({
        NODE_ENV: ((process.env.NODE_ENV as any) || "development") as "development" | "production" | "test",
        PORT: process.env.PORT || "5000",
        SERVICE_NAME: process.env.SERVICE_NAME || "campus-rideshare-api",
        APP_URL: process.env.APP_URL || "http://localhost:5000",
        JWT_SECRET: process.env.JWT_SECRET || "dev-fallback-secret-key-campus-rideshare",
        JWT_ISSUER: process.env.JWT_ISSUER || "campusrideshare",
        JWT_AUDIENCE: process.env.JWT_AUDIENCE || "campusrideshare-web",
        ACCESS_TOKEN_TTL_SECONDS: Number(process.env.ACCESS_TOKEN_TTL_SECONDS) || 900,
        REFRESH_TOKEN_TTL_DAYS: Number(process.env.REFRESH_TOKEN_TTL_DAYS) || 14,
        COOKIE_SECURE: process.env.COOKIE_SECURE === "true",
        COOKIE_SAME_SITE: ((process.env.COOKIE_SAME_SITE as any) || "lax") as "lax" | "strict" | "none",
        CORS_ORIGINS: process.env.CORS_ORIGINS,
        DATABASE_URL: process.env.DATABASE_URL,
        REDIS_URL: process.env.REDIS_URL,
        ML_SERVICE_URL: process.env.ML_SERVICE_URL || "http://127.0.0.1:8000",
        RESEND_API_KEY: process.env.RESEND_API_KEY,
        EMAIL_FROM: process.env.EMAIL_FROM || "CampusRideshare <onboarding@resend.dev>",
        SOS_ESCALATION_DELAY_SECONDS: Number(process.env.SOS_ESCALATION_DELAY_SECONDS) || 60,
        TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID,
        TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN,
        TWILIO_FROM_NUMBER: process.env.TWILIO_FROM_NUMBER,
        TWILIO_PROXY_SERVICE_SID: process.env.TWILIO_PROXY_SERVICE_SID,
        SAFETY_ESCALATION_PHONE: process.env.SAFETY_ESCALATION_PHONE,
        SAFETY_ESCALATION_WEBHOOK_URL: process.env.SAFETY_ESCALATION_WEBHOOK_URL,
        GPS_RETENTION_HOURS: Number(process.env.GPS_RETENTION_HOURS) || 72,
        GEOCODING_PROVIDER_URL: process.env.GEOCODING_PROVIDER_URL || "https://nominatim.openstreetmap.org",
        OSRM_BASE_URL: process.env.OSRM_BASE_URL || "https://router.project-osrm.org",
        GEOCODING_USER_AGENT: process.env.GEOCODING_USER_AGENT || "CampusRideshare/1.0 (safety@campusrideshare.edu)",
        GEO_LIVE_LOOKUP_ENABLED: process.env.GEO_LIVE_LOOKUP_ENABLED === "true",
        UPLOAD_STORAGE_DIR: process.env.UPLOAD_STORAGE_DIR || "./var/private_uploads",
        MAX_DOCUMENT_BYTES: Number(process.env.MAX_DOCUMENT_BYTES) || 5 * 1024 * 1024,
        DOCUMENT_RETENTION_DAYS: Number(process.env.DOCUMENT_RETENTION_DAYS) || 14,
        CLAMAV_HOST: process.env.CLAMAV_HOST,
        CLAMAV_PORT: Number(process.env.CLAMAV_PORT) || 3310,
        CLAMAV_TIMEOUT_MS: Number(process.env.CLAMAV_TIMEOUT_MS) || 10000,
        MALWARE_SCANNER_WEBHOOK_URL: process.env.MALWARE_SCANNER_WEBHOOK_URL,
        MALWARE_SCAN_FAIL_CLOSED:
          process.env.MALWARE_SCAN_FAIL_CLOSED === "true" ||
          (process.env.MALWARE_SCAN_FAIL_CLOSED !== "false" && process.env.NODE_ENV === "production"),
        MIN_ELIGIBLE_AGE: Number(process.env.MIN_ELIGIBLE_AGE) || 18,
        COOKIE_SIGNING_SECRET: process.env.COOKIE_SIGNING_SECRET,
        FUEL_COST_PER_KM_INR: Number(process.env.FUEL_COST_PER_KM_INR) || 10,
        RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID,
        RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET,
        RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
        SENTRY_DSN: process.env.SENTRY_DSN,
        OTEL_EXPORTER_OTLP_ENDPOINT: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
        LOG_LEVEL: (process.env.LOG_LEVEL as any) || "info",
        EXTERNAL_RIDES_ENABLED: process.env.EXTERNAL_RIDES_ENABLED !== "false",
        EXTERNAL_RIDES_UBER_ENABLED: process.env.EXTERNAL_RIDES_UBER_ENABLED !== "false",
        EXTERNAL_RIDES_OLA_ENABLED: process.env.EXTERNAL_RIDES_OLA_ENABLED === "true",
        EXTERNAL_RIDES_RAPIDO_ENABLED: process.env.EXTERNAL_RIDES_RAPIDO_ENABLED === "true",
        UBER_CLIENT_ID: process.env.UBER_CLIENT_ID || "",
        EXTERNAL_RIDES_MATCH_THRESHOLD: Number(process.env.EXTERNAL_RIDES_MATCH_THRESHOLD) || 60,
        EXTERNAL_RIDES_SOON_MINUTES: Number(process.env.EXTERNAL_RIDES_SOON_MINUTES) || 45,
      } satisfies Env);

  if (parsed.NODE_ENV === "production") {
    if (!parsed.DATABASE_URL) {
      throw new Error("DATABASE_URL is required in production environment. MemStorage fallback is disabled in production.");
    }
    const insecureSecrets = new Set([
      "dev-fallback-secret-key-campus-rideshare",
      "production_secure_jwt_secret_change_in_env",
      "secret",
      "jwt_secret",
      "changeme",
    ]);
    if (
      !parsed.JWT_SECRET ||
      parsed.JWT_SECRET.length < 32 ||
      insecureSecrets.has(parsed.JWT_SECRET)
    ) {
      throw new Error(
        "A strong, unique JWT_SECRET (at least 32 characters, non-default) is strictly required in production."
      );
    }
  }

  return parsed;
}

export const env = validateEnv();
