# CampusRideshare

CampusRideshare is a campus carpooling and ride-sharing platform designed for verified university students, faculty, and campus community members.

## Architecture Overview

- **Frontend**: React 18, Vite (route-split chunks), Tailwind CSS, Radix UI / shadcn, TanStack Query v5, Wouter, `i18next` (`en`, `hi`, `pa`), WCAG 2.2 AA accessibility controls.
- **Backend**: Node.js & TypeScript ESM, Express 4, distributed `ws` WebSockets, centralized RBAC, short-lived memory JWTs + `httpOnly` rotating refresh cookies (`sessions`).
- **Data & Messaging Tier**: PostgreSQL 16 + PostGIS (`geography` + GiST indexes), Drizzle ORM (migrations `0000`–`0003`), Redis 7 (`ioredis` rate limits, `wsTickets`, Pub/Sub fan-out).
- **ML Intelligence Service**: Python 3.12 FastAPI serving route ranking (`XGBoost`/`RF`/`LR`), ETA regression, demand forecasting regression, and human-reviewed trust anomaly detection.
- **Observability & Infra**: Redacted structured JSON logs, OpenTelemetry traces, Prometheus `/metrics`, Grafana dashboard, Sentry hooks, `k6` load suite, hardened Dockerfiles, Terraform modules, and PostgreSQL backup/restore scripts.

See detailed guides in [`docs/`](docs/ARCHITECTURE.md):
- [Architecture](docs/ARCHITECTURE.md)
- [API Documentation](docs/API_DOCUMENTATION.md)
- [Environment Variables](docs/ENVIRONMENT_VARIABLES.md)
- [Deployment Guide](docs/DEPLOYMENT_GUIDE.md)
- [Testing Guide](docs/TESTING_GUIDE.md)
- [Security Review](docs/SECURITY_REVIEW.md)
- [Privacy & DPDP Readiness](docs/PRIVACY_AND_DPDP_READINESS.md)
- [Disaster Recovery](docs/DISASTER_RECOVERY.md)
- [Production Audit](docs/PRODUCTION_AUDIT.md)
- [Implementation Tracker](docs/IMPLEMENTATION_TRACKER.md)
- [Final Production Readiness Report](docs/FINAL_PRODUCTION_READINESS_REPORT.md)

---

## Quick Start

### 1. Local Development
```bash
npm install
npm run dev
```

### 2. Full Stack via Docker Compose
```bash
cp .env.example .env
# Set a 32+ character JWT_SECRET
export JWT_SECRET="replace_with_32plus_char_unique_secret"
docker compose up -d --build
docker compose ps
```

### 3. Database Migrations
```bash
npm run db:migrate
```

### 4. Testing, ML & Load Verification
```bash
npx tsc --noEmit
npm run test:all      # Node/TS suites + Python ML pytest suite
npm run test:vitest   # WS1-WS10 security, verification, safety, payments & privacy tests
npm run test:e2e      # Chromium Playwright E2E suite
k6 run tests/load/k6-smoke-and-load.js
```

### 5. Production Build
```bash
npm run build
npm start
```
