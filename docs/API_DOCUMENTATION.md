# CampusRide API Documentation

All authenticated routes require `Authorization: Bearer <short_lived_access_jwt>` (15m TTL). Session refresh relies on the `httpOnly` `campusride_refresh` cookie + `X-CSRF-Token` header. Errors follow RFC 7807 `application/problem+json`.

## Auth & Sessions (`/api/auth`)
- `POST /api/auth/register` — Institutional `.edu`/`.ac.in`/`.edu.in` registration; strips `role`; sets refresh cookie; dispatches verification link.
- `POST /api/auth/login` — Authenticates credentials, creates `sessions` record, sets `httpOnly` refresh + `campusride_csrf` cookies, returns short-lived access JWT.
- `POST /api/auth/refresh` — CSRF-checked rotation of refresh token with reuse-detection family revocation.
- `POST /api/auth/logout` / `POST /api/auth/logout-all` — Revoke current session or all device sessions.
- `GET /api/auth/sessions` / `DELETE /api/auth/sessions/:id` — Manage active device sessions.
- `POST /api/auth/verify-email` / `POST /api/auth/resend-verification` — Email verification lifecycle.
- `POST /api/auth/forgot-password` / `POST /api/auth/reset-password` — Enumeration-safe single-use hashed password reset.
- `POST /api/auth/ws-ticket` — Issues single-use 30s Redis-backed WebSocket ticket.

## Verification & Moderation (`/api/verification`)
- `GET /api/verification/me` — Current verification tier (`T1`/`T2`/`T3`) & submission history.
- `POST /api/verification/submit` — Upload T2 (`student_id`) or T3 (`driver_license` / `vehicle_rc`) document (magic-byte + size + EICAR/AV check).
- `GET /api/verification/queue` — Moderator/admin queue with HMAC-signed URLs.
- `GET /api/verification/documents/:id/download` — Short-lived HMAC-verified private document download.
- `PATCH /api/verification/:id/review` — Moderator approval/rejection (`APPROVED` upgrades tier to `T2`/`T3`).

## Rides, Campuses & Geospatial (`/api/rides`)
- `POST /api/rides` — Verified adult drivers publish rides (cost-cap enforced, OSRM/estimated route, UTC `departureAt`, optional RFC 5545 `recurrenceRrule`).
- `GET /api/rides` — Search with pagination (`origin`, `destination`, `date`, `fromDate`, `toDate`, `time`, `timeWindow`, `genderPref`, `yearPref`, `campusId`).
- `GET /api/rides/smart-matches` — Multi-factor ML + spatial detour ranked matches.
- `POST /api/rides/:id/exceptions` — Add cancelled occurrence date on recurring series.
- `GET/POST /api/rides/campuses`, `GET/POST /api/rides/places`, `GET /api/rides/places/nearby` — Multi-campus & PostGIS spatial lookup.
- `POST /api/rides/geocode`, `POST /api/rides/route-preview` — Address geocoding & route/cost-cap preview.

## Safety, Escalation, PIN, GPS & Share-My-Trip (`/api/safety`)
- `POST /api/safety/sos` / `/api/safety/incidents` — Create SOS alert; schedules 60s off-app escalation when `respondersOnline === 0`.
- `GET /api/safety/incidents/active`, `PATCH /api/safety/incidents/:id/acknowledge`, `PATCH .../resolve`, `POST .../escalate`, `GET .../escalations` — Responder operations.
- `GET/POST /api/safety/rota` — Responder shift availability.
- `POST /api/safety/trips/:rideId/pin/generate`, `POST .../verify` — 4-digit hashed trip-start PIN (5-attempt lockout).
- `POST/GET /api/safety/trips/:rideId/location` — Live GPS tracking (auto-stopped on ride end).
- `POST /api/safety/trips/:rideId/share`, `DELETE .../share/:linkId`, `GET /api/safety/share/:token` — Expiring read-only trip sharing.
- `POST /api/safety/trips/:rideId/masked-call` — Twilio Proxy masked call bridge.

## Payments & Ledger (`/api/payments`)
- `GET /api/payments/cost-cap`, `POST /api/payments/orders`, `POST /api/payments/verify`, `POST /api/payments/webhooks/razorpay`, `POST /api/payments/refunds`, `GET /api/payments/orders/:id`, `GET /api/payments/ledger`.

## Privacy, DPDP & Admin (`/api/privacy`, `/api/users`, `/api/admin`)
- `GET/POST /api/privacy/consents`, `GET /api/users/me/export`, `POST /api/privacy/delete-account`, `GET /api/privacy/deletion-status`.
- `POST /api/admin/users/:id/roles`, `GET /api/admin/audit-logs`.
- Observability: `GET /livez`, `GET /readyz`, `GET /health`, `GET /metrics`.
