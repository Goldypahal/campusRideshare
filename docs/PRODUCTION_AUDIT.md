# CampusRide Production Audit (Workstream 0)

**Audit Date:** 2026-12-19  
**Repository Root:** `D:\Desktop\CampusRideshare_improved`  
**Baseline Verification:** `npx tsc --noEmit` (exit 0), `npm run test` (6 suites passed on `MemStorage`), `npm run test:ml` (5 pytest cases passed in 1.29s).

---

## 1. Current Architecture & Technology Stack

| Layer | Current Implementation | Target Production Upgrade |
|---|---|---|
| **Frontend** | React 18, Wouter, TanStack Query v5, Tailwind CSS, Radix UI (`vite` build ~613.62 kB single bundle) | Route-based `React.lazy` + `Suspense`, bundle budget, WCAG 2.2 AA polish, `i18next` (`en`, `hi`, `pa`), no `localStorage` tokens |
| **Backend API** | Node.js 20/24, Express 4, TypeScript ESM (`esbuild` bundled), Drizzle ORM (`pg`), `ws` WebSockets | Modular RBAC, `sessions` + refresh rotation, Redis pub/sub & distributed limiters, OpenTelemetry, JSON logs, Prometheus |
| **Database** | PostgreSQL 16 + PostGIS (`postgis/postgis:16-3.4`), 9 tables in `shared/schema.ts`, 2 migrations (`0000`, `0001`) | `sessions`, `verification_submissions`, `audit_events`, `campuses`, `places`, `timestamptz` rides + RRULEs, PostGIS `geography` + GiST, `safety_incidents` escalation + `trip_locations` + `trip_shares`, Razorpay double-entry ledger, DPDP `user_consents` & `deletion_requests`, `ml_model_registry` |
| **Cache / Realtime Bus** | `campusride-redis` (Redis 7 Alpine) in `docker-compose.yml` — **NOT wired** in Node app | `ioredis` client with pool/reconnect, distributed rate limits, `wsTickets`, Redis Pub/Sub WS fan-out |
| **ML Microservice** | Python 3.12 FastAPI (`ml_service/main.py`) with `.pkl` models (`matching_rf.pkl`, `matching_lr.pkl`, `eta_rf.pkl`); `/predict/demand` & `/predict/trust` rule-based | Real dataset ingestion/validation, held-out evaluation + drift metrics, regression demand pipeline, responsible human-reviewed risk scoring, metadata registry |
| **CI/CD & Infra** | `.github/workflows/ci.yml` (`tsc`, node tests, `pytest`, Vite/esbuild, Playwright); `Dockerfile` & `Dockerfile.ml` | Multi-stage non-root Docker hardening, linting/security scan/image scan, Terraform modules, canary/blue-green deploy docs, backup/restore drills |

---

## 2. Database & API Architecture Summary

### Existing Tables (`shared/schema.ts`)
1. `users` — identity, role (`student`), `isVerified`, `rating`, `trustScore`, `cancellationCount`, `completedRidesCount`
2. `rides` — text `date` & `time`, plain `real` lat/lng, `routePolyline`, `availableSeats`, `costPerPerson`
3. `ride_requests` — atomic booking via `db.transaction` + `sql` seat decrement
4. `messages` — peer chat gated by `canUsersCommunicate`
5. `ratings` — unique `(rideId, fromUserId, toUserId)` + completed-ride eligibility
6. `ride_events` — async telemetry / `ROLE_CHANGE`
7. `verification_tokens` — SHA-256 hashed 30-min tokens
8. `safety_incidents` — persistent SOS records (`active` → `acknowledged` → `resolved`)
9. `external_ride_handoffs` — data-minimized Uber/Ola/Rapido handoff audit

### Existing Routers (`server/routes.ts`)
- `/api/auth` (`register`, `login`, `verify-email`, `resend-verification`, `me`, `profile`, `ws-ticket`)
- `/api/admin` (`POST /users/:id/roles`, `GET /audit-logs`)
- `/api/users` (`GET /:id/stats`, `GET /:id`, `PATCH /me`)
- `/api/rides` (`POST /`, `GET /`, `GET /smart-matches`, `GET /my`, `GET /:id`, `PATCH /:id`)
- `/api/ride-requests` (`POST /`, `GET /my`, `GET /driver/incoming`, `PATCH /:id`, `POST /:id/cancel`)
- `/api/messages`, `/api/ratings`, `/api/safety`, `/api/external-rides`

---

## 3. Security Weaknesses Identified
1. **Long-lived JWTs in `localStorage` (`client/src/lib/auth.ts`, `server/routes/auth.routes.ts`)**: 7-day tokens stored in `localStorage` without refresh rotation, session revocation, reuse detection, or CSRF protection.
2. **Missing Password Recovery**: `POST /api/auth/forgot-password` and `POST /api/auth/reset-password` are absent even though `verification_tokens.type` mentions `"password_reset"`.
3. **Inline Role Checks (`requireRole(["responder", "admin"])`)**: Scattered across routes; lacks centralized RBAC policy (`Moderator`, `Super Admin`, `Driver` permissions).
4. **No T2/T3 Student ID / Driver Licence Verification**: `isVerified` only validates `.edu` email; no private document upload, verification states (`NOT_SUBMITTED..EXPIRED`), malware hook, or moderator queue.
5. **Audit Log Volatility**: `GET /api/admin/audit-logs` reads process-local `roleAuditLogs` array (lost on restart, capped at 500, no pagination/filters).
6. **Sensitive Token Logging in Production**: `EmailService` logs plaintext `rawToken` and URLs to stdout in production when `RESEND_API_KEY` is absent.
7. **Safety SOS Single Point of Failure**: Zero `respondersOnline` leaves SOS queued with no automated 60s escalation timer, SMS/call provider abstraction, responder rota, trip-start PIN, live GPS sharing, share-my-trip links, or masked calling.
8. **Missing DPDP Privacy Controls & Under-18 Policy**: No persistent `user_consents`, `/api/users/me/export`, account deletion workflow with legal retention checks, or age eligibility enforcement.

---

## 4. Scalability Bottlenecks & Technical Debt
1. **Process-local State (`server/routes.ts`, `auth.routes.ts`, `message.routes.ts`, `external-rides.routes.ts`)**: `rateLimitMap`, `messageRateMap`, `handoffRateMap`, `wsTickets`, `userSockets`, `rideSockets`, and `incidentSockets` cannot span multiple API instances; Redis container is idle.
2. **Time & Spatial Representation**: `rides.date` & `rides.time` are naive strings; `geospatial.service.ts` falls back to Chandigarh coordinates + string hash; no PostGIS `geography` columns or GiST indexes; no OSRM/Nominatim routing/geocoding; no RFC 5545 recurring rides.
3. **No Payment / Cost-Sharing Enforcement**: ADR 0005 cost-sharing cap and double-entry ledger + Razorpay webhooks/refunds are unimplemented.
4. **Frontend Bundle Size & UX Gaps**: Main Vite JS chunk is >600 kB; `@replit/*` plugins/docs remain; `vitest` is unused (`tsx` standalone scripts); no `i18next`.
5. **Observability & Load Testing**: Plain text console logs, no OpenTelemetry traces, no `/metrics` Prometheus endpoint, no Grafana/alert rules, no Sentry integration, no `k6` load benchmarks.
6. **Docker & Infra**: Non-root `USER` missing in `Dockerfile` and `Dockerfile.ml`; no Terraform IaC modules or backup/DR runbooks.
7. **Mobile App Scope**: Checked repository — **no Expo / React Native mobile app exists** in the repo (`client/` is web SPA only). Verified out-of-scope for repo-internal migration unless requested; documented in tracker.

---

## 5. Dependency & Test Status
- **TypeScript (`npx tsc --noEmit`)**: PASS (0 errors)
- **Node/TS Suites (`npm run test`)**: PASS (6 scripts covering schema, concurrency, authorization/safety, HTTP API, external rides, WebSocket/lifecycle — executed against `MemStorage`)
- **Python ML Suite (`npm run test:ml`)**: PASS (`5 passed in 1.29s`)
- **Tools Available Locally**: Node v24.22.0, Python 3.12.10, Docker 29.6.1, k6 v2.4.0, Playwright Chromium. (`terraform` binary not installed locally — HCL modules will be validated structurally/syntactically).
