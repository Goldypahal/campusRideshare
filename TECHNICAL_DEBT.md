# Technical Debt

1. **Test Runner Unification (WS10 / WS12):** Legacy `tsx` suites (`schema`, `concurrency_and_matching`, `authorization_and_safety`, `http_api_integration`, `external_rides`, `websocket_and_lifecycle`) run via `npm run test` while `production_features.test.ts` runs via `npm run test:vitest`. Gradually consolidating all server specs under Vitest will unify coverage reporting.
2. **Legacy Documentation Cleanup:** `PLAN.md` and `replit.md` remain at the repository root from earlier prototyping and are superseded by `docs/`.
3. **Offline Live Geo Lookup Flag:** `GEO_LIVE_LOOKUP_ENABLED` defaults to `false` so tests never hit rate-limited public Nominatim/OSRM APIs; enable dedicated self-hosted or commercial Nominatim/OSRM endpoints in staging/production.
4. **Unused UI Primitives:** `client/src/components/ui/` still contains unused Radix/shadcn components; Vite tree-shaking and route chunking already keep the largest JS chunk (`react-vendor`) at `147.35 kB` (`48.19 kB` gzip).
5. **Ephemeral Background Escalation Timers:** `safetyEscalationService` schedules the 60s SOS escalation timeout using in-process Node timers; for multi-instance HA durability across API restarts, migrate pending escalation jobs to a Redis-backed delayed queue (e.g., BullMQ).
