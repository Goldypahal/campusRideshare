# Privacy & DPDP Act Readiness Assessment

**Jurisdiction Reference:** India Digital Personal Data Protection (DPDP) Act, 2023 & applicable rules.  
**Notice:** This document details implemented technical privacy controls. It does **not** constitute formal legal certification or counsel sign-off.

---

## 1. Implemented Technical Privacy Controls

1. **Consent Management (`user_consents`, `/api/privacy/consents`)**
   - Persistent consent records track `userId`, `purpose` (`core_rideshare`, `location_tracking`, `safety_escalation`, `age_eligibility`, `notifications`), `status` (`granted` | `withdrawn`), `policyVersion`, `noticeVersion`, `consentedAt`, and `withdrawnAt`.
   - Initial `core_rideshare` consent is recorded upon registration; users can grant or withdraw optional purposes (`location_tracking`, `safety_escalation`) in `/profile`.
2. **Right to Access / Self-Service Data Export (`GET /api/users/me/export`)**
   - Strictly authenticated to the requesting `req.user.id` (cannot export other users' data).
   - Exports profile (excluding `password`), consents, verification submission metadata (excluding private `storageKey`), rides, ride requests, ratings received, external ride handoffs, and activity events as structured JSON and records an audit event (`DPDP_DATA_EXPORTED`).
3. **Right to Erasure / Account Deletion (`POST /api/privacy/delete-account`)**
   - Requires password re-authentication (`401` on invalid password).
   - Revokes all active refresh sessions (`sessions`) and clears auth cookies.
   - Anonymizes personal identifiers on `users` (`email` -> `deleted_<id>@anonymized.invalid`, `fullName` -> `"Deleted User"`, wipes `phoneNumber`, `emergencyContact*`, `dateOfBirth`, `homeAirport`, `housingZone`) and marks `deletedAt` / `anonymizedAt`.
   - **Statutory Retention Exception:** Immutable double-entry ledger records (`ledger_transactions`, `ledger_entries`, `payment_orders`) and safety incident records (`safety_incidents`) remain intact with non-identifying referential IDs per tax/safety legal retention requirements.
4. **Under-18 Age Policy (`MIN_ELIGIBLE_AGE=18`)**
   - `calculateAgeYears(dateOfBirth)` validates age on registration and profile updates.
   - Users under `MIN_ELIGIBLE_AGE` are flagged `isAdult=false`, `ageAssuranceStatus="restricted_minor"`, and blocked (`403 AGE_RESTRICTED`) by `requireVerified` from creating or booking rides.
   - **Honest Limitation:** Self-declared dates of birth are upgraded to `verified_document` only upon moderator approval of a government/student ID in the T2/T3 verification workflow.
5. **Data Minimization & Log Redaction**
   - Structured JSON logger ([logger.service.ts](file:///d:/Desktop/CampusRideshare_improved/server/services/logger.service.ts)) redacts `password`, `token`, `refreshToken`, `authorization`, `cookie`, `pin`, `razorpaySignature`, `phoneNumber`, and `emergencyContactPhone`.
   - External ride handoffs (`external_ride_handoffs`) never store pickup/drop-off addresses or coordinates.
   - Private ID/licence files carry a `retentionPurgeAt` timestamp (`DOCUMENT_RETENTION_DAYS`, default 14 days).
   - Live GPS trip coordinates carry an `expiresAt` timestamp (`GPS_RETENTION_HOURS`, default 72 hours) and tracking stops automatically when a ride completes or cancels.

---

## 2. External Legal & University Approvals Still Required

- [ ] **Legal Counsel Sign-Off:** Non-commercial carpooling cost-sharing caps (`calculateMaxCostCapInr`) under Motor Vehicles regulations and state transport rules.
- [ ] **Data Protection Officer / Grievance Officer Appointment:** Formal designation and monitored inbox for the published `grievance-officer@campusrideshare.edu` contact.
- [ ] **University Institutional Agreement:** Campus administration MOU permitting `.edu`/`.ac.in` verification branding, campus security SOS escalation integration, and student duty responder rota governance.
- [ ] **Under-18 Institutional Policy Decision:** University policy sign-off on whether 17-year-old incoming freshmen require parental consent workflows or strict 18+ restriction.
