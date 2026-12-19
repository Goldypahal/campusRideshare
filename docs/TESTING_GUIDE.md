# CampusRide Testing & Load Verification Guide

## 1. Typechecking & Build
```bash
npx tsc --noEmit
npm run build
```

## 2. Unit, Integration, Security & Vitest Suites
```bash
# In-memory baseline suites
npm run test
npm run test:vitest

# Python ML microservice tests
npm run test:ml
```

## 3. PostgreSQL + Redis Full-Stack Integration Tests
```bash
DATABASE_URL="postgresql://campusride:campusride_secure_pass@127.0.0.1:5433/campusride_db" \
REDIS_URL="redis://:campusride_secure_redis_pass@127.0.0.1:6380" \
JWT_SECRET="prod_verify_secret_key_campus_rideshare_2026_123456" \
  npm run db:migrate

# Run suites against live Postgres & Redis
npm run test:integration
npm run test:external
npm run test:ws
npm run test:vitest
npx tsx server/__tests__/redis_distributed.test.ts
```

## 4. Playwright Browser E2E (Chromium)
```bash
npm run test:e2e
```

## 5. k6 HTTP & WebSocket Load Testing
```bash
BASE_URL="http://127.0.0.1:5000" LOAD_VUS=40 k6 run tests/load/k6-smoke-and-load.js
```
