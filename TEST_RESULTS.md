# Test Results

**Verification Run Date:** 2026-12-19  
**Environment:** Windows host + Docker Compose (`postgis/postgis:16-3.4` on `5433`, `redis:7-alpine` on `6380`, `campusride-ml` on `8001`, `campusride-api` on `5000`)

## 1. TypeScript Typecheck (`npx tsc --noEmit`)
- **Result:** PASSED (exit code `0`)

## 2. Node/TypeScript Unit, Integration & Security Regression Suites
- **`npm run test:all` (MemStorage + Python ML):** PASSED (exit code `0`)
  - `server/__tests__/schema.test.ts` — passed
  - `server/__tests__/concurrency_and_matching.test.ts` — passed
  - `server/__tests__/authorization_and_safety.test.ts` — passed
  - `server/__tests__/http_api_integration.test.ts` — passed
  - `server/__tests__/external_rides.test.ts` — 10 tests passed
  - `server/__tests__/websocket_and_lifecycle.test.ts` — passed
  - `npm run test:ml` (`pytest ml_service/tests/test_ml_pipeline.py`) — **`6 passed in 1.92s`**
- **`npm run test:vitest` (`server/__tests__/production_features.test.ts` — MemStorage):** **`4 passed (4)`** in `951ms`
  1. `WS1: Refresh token rotation, reuse detection, CSRF, password reset & RBAC hierarchy`
  2. `WS2 & WS3: T2/T3 verification upload, malware/magic-byte check, signed download, moderator approval & persistent audit logs`
  3. `WS5, WS6 & WS7: Trip PIN, Live GPS, Share-My-Trip, SOS escalation, Recurring RRULEs, Cost-Cap & Double-Entry Ledger`
  4. `WS9: Under-18 policy, DPDP consents, personal data export & re-authenticated account deletion`

## 3. PostgreSQL (`campusride_test_db`) + Live Redis (`6380`) Suites
- **Migrations (`npm run db:migrate` against `postgis/postgis:16-3.4`):** `[✓] migrations applied successfully!`
- **`npm run test:integration` (PostgreSQL):** PASSED (`DatabaseStorage`)
- **`npm run test:external` (PostgreSQL):** All 10 tests PASSED
- **`npm run test:ws` (PostgreSQL + Redis):** PASSED
- **`npm run test:vitest` (`server/__tests__/production_features.test.ts` against PostgreSQL + Redis):** **`4 passed (4)`** (`1.75s` test runtime, `7.32s` total)
- **`npx tsx server/__tests__/redis_distributed.test.ts`:** **`REDIS_DIST_EXIT=0`** — Verified distributed Redis sliding rate limits, strictly single-use `wsTickets`, and two-server (`serverA`/`serverB`) cross-instance WebSocket delivery over Redis Pub/Sub.

## 4. Playwright Browser E2E Suite (`npm run test:e2e`, Chromium)
- **Target:** Live Docker Compose stack (`http://127.0.0.1:5000`)
- **Result:** **`4 passed (19.1s)`** (`E2E_EXIT=0`)
  1. `1. Registration validation, unverified gate, email verification, and profile persistence` (`5.6s`)
  2. `2. Full ride lifecycle: Offer -> Search -> Request -> Accept -> Chat -> Complete -> Rate -> Real Stats` (`6.2s`)
  3. `3. External ride fallback sheet disclosures and fare-split calculator` (`901ms`)
  4. `4. Safety SOS live dispatch to Responder Console and acknowledge/resolve` (`3.4s`)

## 5. Production Frontend & Backend Build (`npm run build`)
- **Result:** **`BUILD_EXIT=0`**
- **Client Bundle (`vite v6.4.1`, code-split):**
  - `react-vendor-Gb8-rzYq.js`: `147.35 kB` (`48.19 kB` gzip)
  - `query-vendor-DFjGFJqw.js`: `126.17 kB` (`35.62 kB` gzip)
  - `index-DTJ2I9CD.js` (entry): `103.28 kB` (`35.77 kB` gzip)
  - `schema-Czg5xxzn.js`: `61.75 kB` (`16.56 kB` gzip)
  - `i18n-vendor-Czl2fCLl.js`: `59.27 kB` (`19.54 kB` gzip)
  - Route page chunks: `3.48 kB` (`login`) to `35.92 kB` (`search`)
  - CSS (`index-Cim7fCsM.css`): `68.19 kB` (`12.39 kB` gzip)
- **Server Bundle (`esbuild`):** `dist/index.js` `305.0kb`

## 6. k6 Load Benchmark (`tests/load/k6-smoke-and-load.js`)
- **Command Profile:** `LOAD_VUS=40` (`max 60 VUs` = 40 HTTP + 20 WS) against local Docker API + PostgreSQL + Redis
- **Result:** **`K6_EXIT=0`**
  - `checks_succeeded`: `100.00%` (`5798/5798`)
  - `http_reqs`: `5,799` (`285.51 req/s`)
  - `http_req_failed`: `0.00%`
  - `http_req_duration`: `avg=53.53ms`, `med=49.87ms`, `p(90)=97.17ms`, `p(95)=111.12ms`, `p(99)=142.83ms`, `max=339.04ms`
  - `ws_sessions`: `653` (`32.15/s`), `ws_connecting`: `avg=77.21ms`, `p(95)=171.76ms`
- **Limitation:** Single-host Docker benchmark; 10,000 concurrent WebSocket socket target has **not** been tested on multi-node cloud hardware.

## 7. Disaster Recovery Drill (`pg_dump -Fc` + `pg_restore`)
- **Result:** **`DR_EXIT=0`** — Restored into isolated `campusride_restore_test` database with exact row parity (`users_cnt=33`, `rides_cnt=8`, `campuses_cnt=1`).
