# Next Actions Before Public Production Launch

1. **Provision External Provider Credentials & Secrets**
   - Configure AWS Secrets Manager / staging `.env` with `JWT_SECRET` (32+ chars), `COOKIE_SECURE=true`, `RESEND_API_KEY`, `TWILIO_*` (SMS, Voice, Proxy), `RAZORPAY_*` live merchant keys, `SENTRY_DSN`, `OTEL_EXPORTER_OTLP_ENDPOINT`, and ClamAV `MALWARE_SCANNER_WEBHOOK_URL`.

2. **Deploy Staging via Terraform & Execute Cloud Load Test**
   - Run `terraform init && terraform apply` in `infra/terraform/`, enable self-hosted or commercial OSRM/Nominatim (`GEO_LIVE_LOOKUP_ENABLED=true`), and run `tests/load/k6-smoke-and-load.js` at 3x peak and 10k WebSocket concurrency across multi-task ECS Fargate instances.

3. **Independent Security Penetration Test & Legal Approvals**
   - Commission an independent external penetration test against staging (`docs/SECURITY_REVIEW.md`).
   - Complete legal counsel sign-off on ADR 0005 non-commercial cost-sharing bounds, under-18 policy, and university administration MOUs (`docs/PRIVACY_AND_DPDP_READINESS.md`).

4. **Retrain ML Models on Real Campus Telemetry**
   - Export anonymized historical ride telemetry and retrain `ml_service/train_models.py --dataset <telemetry.csv>` once pilot usage provides non-synthetic observations.
