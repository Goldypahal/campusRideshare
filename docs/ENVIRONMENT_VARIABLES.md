# Environment Variables Reference

All runtime environment variables are validated by [server/env.ts](file:///d:/Desktop/CampusRideshare_improved/server/env.ts). Never commit `.env` files containing real credentials.

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `NODE_ENV` | Yes | `development` | `development`, `production`, or `test` |
| `PORT` | No | `5000` | HTTP/WebSocket listen port |
| `JWT_SECRET` | **Yes** (min 32 chars in prod) | Dev fallback in non-prod | Signs short-lived access JWTs and download HMAC URLs |
| `JWT_ISSUER` | No | `campusrideshare` | Expected `iss` claim on access JWTs |
| `JWT_AUDIENCE` | No | `campusrideshare-web` | Expected `aud` claim on access JWTs |
| `ACCESS_TOKEN_TTL_SECONDS` | No | `900` | Short-lived access token lifetime (max 900s) |
| `REFRESH_TOKEN_TTL_DAYS` | No | `14` | Rotating refresh cookie session lifetime |
| `COOKIE_SECURE` | Prod HTTPS | `false` | Sets `Secure` flag on `httpOnly` refresh cookies when `NODE_ENV=production` |
| `DATABASE_URL` | **Yes** in prod | In-memory fallback in non-prod | PostgreSQL / PostGIS connection string |
| `REDIS_URL` | Recommended | Local fallback | Redis URI for distributed rate limits, wsTickets & WS Pub/Sub |
| `ML_SERVICE_URL` | No | `http://127.0.0.1:8000` | FastAPI ML scoring microservice URL |
| `RESEND_API_KEY` | Prod Email | Unset | Resend transactional email API key |
| `EMAIL_FROM` | No | `CampusRideshare <onboarding@resend.dev>` | Sender header for transactional emails |
| `APP_URL` | No | `http://localhost:5000` | Base URL for verification/reset/share-trip links |
| `ALLOWED_EMAIL_DOMAINS` | No | `edu,ac.in,edu.in` | Comma-separated institutional email domains |
| `SOS_ESCALATION_DELAY_SECONDS` | No | `60` | Timer before off-app SOS escalation when 0 responders online |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_FROM_NUMBER` | Off-app SOS | Unset | Twilio SMS and automated call credentials |
| `TWILIO_PROXY_SERVICE_SID` | Masked Call | Unset | Twilio Proxy Service SID for co-rider phone masking |
| `SAFETY_ESCALATION_PHONE` / `SAFETY_ESCALATION_WEBHOOK_URL` | Optional | Unset | Campus security phone / webhook target for unacknowledged SOS |
| `GPS_RETENTION_HOURS` | No | `72` | Retention TTL for live trip location points |
| `GEO_LIVE_LOOKUP_ENABLED` | No | `false` | Enables external Nominatim & OSRM calls (disabled in offline tests) |
| `GEOCODING_PROVIDER_URL` / `OSRM_BASE_URL` | No | OSM Nominatim / OSRM public URLs | External geocoding and road routing endpoints |
| `UPLOAD_STORAGE_DIR` | No | `./var/private_uploads` | Private non-public directory for T2/T3 verification documents |
| `MAX_DOCUMENT_BYTES` | No | `5242880` | Max upload size (5 MB) |
| `DOCUMENT_RETENTION_DAYS` | No | `14` | Post-review purge target for ID documents |
| `MIN_ELIGIBLE_AGE` | No | `18` | Minimum age enforced by under-18 policy |
| `FUEL_COST_PER_KM_INR` | No | `10` | Base fuel rate for ADR 0005 cost-sharing cap calculations |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` | Prod Payments | Unset (`razorpay_test` mode) | Razorpay gateway credentials & webhook HMAC secret |
| `SENTRY_DSN` / `VITE_SENTRY_DSN` | Optional | Unset | Error monitoring DSNs for Node API and React client |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Optional | Unset | OpenTelemetry OTLP trace collector endpoint |
| `EXTERNAL_RIDES_*` / `UBER_CLIENT_ID` | Optional | Enabled (`Uber`) | Feature flags and client ID for Stage 1 fallback links |
