# Known Issues & External Blockers

1. **External Third-Party Credentials Required for Live Provider Verification**
   - **Email (`RESEND_API_KEY`):** Production stdout no longer logs verification or reset tokens (`EmailService` logs `provider_unconfigured`). Live Resend delivery is unverified without an active key.
   - **SMS / Voice / Masked Calling (`TWILIO_*`):** Off-app SOS SMS/automated calls and Twilio Proxy masked calling degrade honestly (`provider_unconfigured`) and record attempts in `safety_escalation_logs` until `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, and `TWILIO_PROXY_SERVICE_SID` are supplied.
   - **Payments (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`):** Payment orders and ledger postings operate in `razorpay_test` HMAC mode until merchant keys are configured.
   - **Malware Scanning (`MALWARE_SCANNER_WEBHOOK_URL`):** T2/T3 uploads validate magic bytes, size, and EICAR test signatures, reporting `scanner_unavailable` when no external ClamAV daemon is connected.
   - **Telemetry Collectors (`SENTRY_DSN`, `VITE_SENTRY_DSN`, `OTEL_EXPORTER_OTLP_ENDPOINT`):** Wired in code and PII-scrubbed, awaiting production DSN/OTLP collector endpoints.

2. **Host Port Bindings on Local Workstation**
   - Local host listeners occupy ports `5432` and `8000`; Docker Compose uses `POSTGRES_PORT=5433`, `REDIS_PORT=6380`, and `ML_SERVICE_PORT=8001` locally without affecting internal container-to-container networking.

3. **Synthetic ML Training Data**
   - Models (`matching_*.pkl`, `eta_rf.pkl`, `demand_rf.pkl`, `trust_iforest.pkl`) train cleanly in `Dockerfile.ml` (`metadata.json` records `is_synthetic_training: true`) and will require retraining via `python -m ml_service.train_models --dataset <real.csv>` once anonymized campus ride telemetry accumulates.

4. **Cloud Infrastructure & 10,000-Socket Scale**
   - `infra/terraform/*` defines modular AWS VPC, RDS, ElastiCache, private S3, ECS, and Blue/Green ALB target groups, but `terraform` is not installed locally and no cloud account deployment or 10,000-socket cloud load test has been executed.

5. **Out-of-Scope Mobile Client & Legal/Pen-Test Sign-Off**
   - No Expo React Native mobile app exists in this repository (`WS13`).
   - Independent penetration testing, DPDP counsel sign-off, and university administration MOUs remain external prerequisites before live student launch.
