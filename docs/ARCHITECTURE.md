# CampusRide System Architecture

## 1. Architectural Overview (Modular Monolith + ML Microservice)

CampusRide separates transactional business guarantees from specialized ML scoring and distributed realtime signaling:

1. **Web Client (`client/src/`)**
   - React 18 SPA with Wouter lazy route splitting, TanStack Query v5, `i18next` (`en`, `hi`, `pa`), WCAG 2.2 AA accessibility controls (`skip-to-content`, `prefers-reduced-motion`, focus indicators), and Sentry browser monitoring.
   - Short-lived access tokens (`15m`) are kept **strictly in JS memory**, refreshed automatically via `httpOnly` `campusride_refresh` cookies and double-submit `X-CSRF-Token`.

2. **Node.js / Express API & Distributed WebSocket Server (`server/`)**
   - **Auth & RBAC (`routes/auth.routes.ts`, `services/rbac.service.ts`)**: `sessions` table with SHA-256 refresh hashes, `tokenFamilyId` reuse detection, password recovery, centralized RBAC permissions (`student`, `driver`, `moderator`, `responder`, `admin`, `super_admin`).
   - **Verification (`routes/verification.routes.ts`)**: Private T2/T3 document storage, magic-byte validation, EICAR + webhook AV scan hook, HMAC-signed downloads, moderator queue.
   - **Mobility, Recurring Rides & PostGIS (`routes/ride.routes.ts`, `services/geospatial.service.ts`)**: Timezone-aware UTC `departureAt`, RFC 5545 `rrule` recurring occurrences, `campuses` & `places` tables with PostGIS `geography(Point, 4326)` + GiST indexes, Nominatim & OSRM provider abstractions.
   - **Safety & SOS (`routes/safety.routes.ts`, `services/safety-escalation.service.ts`)**: Persistent incidents, 60s escalation timer when `respondersOnline === 0`, Twilio SMS/Voice/Proxy + webhook abstractions, duty rota, 4-digit hashed trip PIN, live GPS updates, expiring read-only share-my-trip tokens.
   - **Payments & Double-Entry Ledger (`routes/payment.routes.ts`, `services/payment.service.ts`)**: ADR 0005 cost-sharing cap, Razorpay order/HMAC verify/webhook replay protection, balanced `ledger_transactions` + `ledger_entries`.
   - **DPDP Privacy (`routes/privacy.routes.ts`, `routes/user.routes.ts`)**: `user_consents`, `/api/users/me/export`, re-authenticated account anonymization with statutory ledger/safety retention, under-18 gate.
   - **Observability (`services/observability.service.ts`, `services/logger.service.ts`)**: Redacted JSON logs, OpenTelemetry traces, `/metrics` Prometheus endpoint, `/livez`, `/readyz`, `/health`, Sentry integration.

3. **Data & Messaging Tier**
   - **PostgreSQL 16 + PostGIS (`postgis/postgis:16-3.4`)**: 27 relational/spatial tables managed via Drizzle ORM + SQL migrations (`0000`–`0003`).
   - **Redis 7 (`redis:7-alpine`, `services/redis.service.ts`)**: Atomic Lua sliding-window rate limits, single-use `wsTickets`, multi-instance WebSocket Pub/Sub fan-out, distributed responder presence.

4. **Python ML Microservice (`ml_service/`)**
   - FastAPI serving route matching (`XGBoost`/`RF`/`LR`), ETA regression (`RandomForestRegressor`), Demand forecasting regression (`RandomForestRegressor`), and behavioral human-reviewed Trust anomaly scoring (`IsolationForest`), plus `/models/metadata` drift stats and `/metrics`.
