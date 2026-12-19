# Project State

**Updated:** 2026-12-19  
**Current Phase:** Post-Upgrade Production Engineering Verification (`WS0`–`WS14`)  
**Repository:** `D:\Desktop\CampusRideshare_improved`

CampusRideshare has transitioned from MVP (`WS0`) through all feasible production engineering workstreams (`WS1`–`WS12`, `WS14`):
- Memory-only short-lived JWTs + rotating `httpOnly` refresh cookies (`sessions` + reuse revocation + CSRF) + centralized RBAC
- Private T2/T3 verification document workflow + moderator queue + HMAC downloads
- Live Redis wiring (`ioredis`) for rate limiting, single-use `wsTickets`, distributed WebSocket Pub/Sub, and responder presence
- Persistent `audit_events`, redacted structured JSON logs, Prometheus `/metrics`, OpenTelemetry trace correlation, Sentry hooks
- Off-app SOS 60s escalation scheduler, Twilio SMS/Voice/Proxy abstractions, responder duty rota, 4-digit hashed trip PIN, live GPS, expiring read-only share-my-trip links
- PostGIS `geography` + GiST spatial indexes, `campuses`/`places`, UTC `departure_at` backfill, RFC 5545 recurring rides, Nominatim/OSRM abstractions
- ADR 0005 cost-sharing bounds + Razorpay order/HMAC/webhook/refund + balanced double-entry financial ledger
- ML demand regression (`demand_rf.pkl`), human-reviewed trust anomaly scoring (`trust_iforest.pkl`), checksums & drift stats
- DPDP consent management, `/api/users/me/export`, re-authenticated account erasure, under-18 enforcement
- Route-split Vite SPA (`react-vendor` `147.35 kB`), `i18next` (`en`/`hi`/`pa`), WCAG 2.2 AA polish, non-root Docker images, Terraform HCL, CI/CD, `k6` load benchmarks, and PostgreSQL backup/restore scripts.
