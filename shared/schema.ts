import { sql } from "drizzle-orm";
import { pgTable, text, varchar, integer, timestamp, boolean, real, index, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const ROLES = [
  "student",
  "driver",
  "moderator",
  "responder",
  "admin",
  "super_admin",
] as const;
export type UserRole = (typeof ROLES)[number];

export const VERIFICATION_TIERS = ["T1", "T2", "T3"] as const;
export type VerificationTier = (typeof VERIFICATION_TIERS)[number];

export const VERIFICATION_STATUSES = [
  "NOT_SUBMITTED",
  "PENDING",
  "UNDER_REVIEW",
  "APPROVED",
  "REJECTED",
  "EXPIRED",
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: text("email").notNull().unique(),
  password: text("password").notNull(),
  fullName: text("full_name").notNull(),
  academicYear: text("academic_year").notNull(),
  gender: text("gender").notNull(),
  major: text("major").notNull(),
  isVerified: boolean("is_verified").default(false),
  verificationTier: text("verification_tier").default("T1"), // T1 (email), T2 (student ID), T3 (driver licence)
  rating: real("rating").default(0),
  totalRides: integer("total_rides").default(0),
  cancellationCount: integer("cancellation_count").default(0),
  completedRidesCount: integer("completed_rides_count").default(0),
  trustScore: integer("trust_score").default(85),
  role: text("role").default("student"), // student, driver, moderator, responder, admin, super_admin
  homeAirport: text("home_airport"),
  housingZone: text("housing_zone"),
  phoneNumber: text("phone_number"),
  emergencyContactName: text("emergency_contact_name"),
  emergencyContactPhone: text("emergency_contact_phone"),
  dateOfBirth: text("date_of_birth"), // YYYY-MM-DD for age eligibility check
  isAdult: boolean("is_adult").default(true),
  ageAssuranceStatus: text("age_assurance_status").default("self_declared"), // self_declared, verified_document, restricted_minor
  campusId: varchar("campus_id"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  anonymizedAt: timestamp("anonymized_at", { withTimezone: true }),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => {
  return {
    emailIdx: index("users_email_idx").on(table.email),
    roleIdx: index("users_role_idx").on(table.role),
  };
});

// WS1: Sessions table for refresh-token rotation, reuse detection, and revocation
export const sessions = pgTable("sessions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  refreshTokenHash: text("refresh_token_hash").notNull().unique(),
  tokenFamilyId: varchar("token_family_id").notNull(),
  deviceInfo: text("device_info"),
  ipAddress: text("ip_address"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  revokedReason: text("revoked_reason"),
}, (table) => {
  return {
    userIdx: index("sessions_user_idx").on(table.userId),
    familyIdx: index("sessions_family_idx").on(table.tokenFamilyId),
    expiresIdx: index("sessions_expires_idx").on(table.expiresAt),
  };
});

// WS2: Student & Driver T2/T3 Verification Submissions (Private Storage & Moderator Queue)
export const verificationSubmissions = pgTable("verification_submissions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  tier: text("tier").notNull(), // "T2" (Student ID) | "T3" (Driver Licence)
  documentType: text("document_type").notNull(), // "student_id" | "driver_license" | "vehicle_rc"
  status: text("status").notNull().default("PENDING"), // NOT_SUBMITTED, PENDING, UNDER_REVIEW, APPROVED, REJECTED, EXPIRED
  storageKey: text("storage_key").notNull(),
  originalFilename: text("original_filename").notNull(),
  mimeType: text("mime_type").notNull(),
  fileSizeBytes: integer("file_size_bytes").notNull(),
  fileSha256: text("file_sha256").notNull(),
  malwareScanStatus: text("malware_scan_status").notNull().default("pending"), // pending, clean, flagged, scanner_unavailable
  documentNumberMasked: text("document_number_masked"),
  documentExpiresAt: timestamp("document_expires_at", { withTimezone: true }),
  retentionPurgeAt: timestamp("retention_purge_at", { withTimezone: true }),
  reviewerId: varchar("reviewer_id").references(() => users.id),
  reviewNotes: text("review_notes"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => {
  return {
    userTierIdx: index("verification_submissions_user_tier_idx").on(table.userId, table.tier),
    statusIdx: index("verification_submissions_status_idx").on(table.status),
  };
});

// WS3: Durable Persistent Audit Events
export const auditEvents = pgTable("audit_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  actorId: varchar("actor_id").references(() => users.id),
  targetUserId: varchar("target_user_id").references(() => users.id),
  eventType: text("event_type").notNull(), // ROLE_CHANGE, VERIFICATION_REVIEW, SESSION_REVOKED, ACCOUNT_DELETION, SOS_ESCALATION, PAYMENT_RECONCILE
  resourceType: text("resource_type"),
  resourceId: text("resource_id"),
  details: text("details"), // JSON string
  ipAddress: text("ip_address"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => {
  return {
    createdAtIdx: index("audit_events_created_at_idx").on(table.createdAt),
    actorIdx: index("audit_events_actor_idx").on(table.actorId),
    eventTypeIdx: index("audit_events_type_idx").on(table.eventType),
    targetUserIdx: index("audit_events_target_user_idx").on(table.targetUserId),
  };
});

// WS6: Multi-Campus & Places Registry (PostGIS columns added via SQL migration)
export const campuses = pgTable("campuses", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  timezone: text("timezone").notNull().default("Asia/Kolkata"),
  centerLat: real("center_lat").notNull(),
  centerLng: real("center_lng").notNull(),
  allowedDomains: text("allowed_domains").default("edu,ac.in,edu.in"),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const places = pgTable("places", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  campusId: varchar("campus_id").references(() => campuses.id),
  name: text("name").notNull(),
  category: text("category").notNull().default("campus_landmark"), // campus_landmark, hostel, gate, transit_hub, airport
  lat: real("lat").notNull(),
  lng: real("lng").notNull(),
  isVerified: boolean("is_verified").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => {
  return {
    campusIdx: index("places_campus_idx").on(table.campusId),
    nameIdx: index("places_name_idx").on(table.name),
  };
});

export const rides = pgTable("rides", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  driverId: varchar("driver_id").notNull().references(() => users.id),
  campusId: varchar("campus_id").references(() => campuses.id),
  origin: text("origin").notNull(),
  destination: text("destination").notNull(),
  originLat: real("origin_lat"),
  originLng: real("origin_lng"),
  destLat: real("dest_lat"),
  destLng: real("dest_lng"),
  routePolyline: text("route_polyline"),
  routeSource: text("route_source").default("estimated"), // osrm, valhalla, estimated
  estimatedDurationMins: integer("estimated_duration_mins"),
  distanceKm: real("distance_km"),
  date: text("date").notNull(),
  time: text("time").notNull(),
  departureAt: timestamp("departure_at", { withTimezone: true }),
  timezone: text("timezone").default("Asia/Kolkata"),
  availableSeats: integer("available_seats").notNull(),
  costPerPerson: real("cost_per_person").notNull(),
  maxCostCap: real("max_cost_cap"),
  vehicle: text("vehicle"),
  notes: text("notes"),
  isRecurring: boolean("is_recurring").default(false),
  recurrencePattern: text("recurrence_pattern"), // e.g. "Weekly - MWF", "Daily"
  recurrenceRrule: text("recurrence_rrule"), // RFC 5545 RRULE string
  recurrenceEndAt: timestamp("recurrence_end_at", { withTimezone: true }),
  parentRideId: varchar("parent_ride_id"),
  occurrenceDate: text("occurrence_date"),
  recurrenceExceptions: text("recurrence_exceptions"), // JSON array of cancelled ISO YYYY-MM-DD dates
  tripPinRequired: boolean("trip_pin_required").default(true),
  startedAt: timestamp("started_at", { withTimezone: true }),
  trackingActive: boolean("tracking_active").default(false),
  status: text("status").default("active"), // active, full, in_progress, completed, cancelled
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => {
  return {
    driverIdx: index("rides_driver_idx").on(table.driverId),
    routeIdx: index("rides_route_idx").on(table.origin, table.destination),
    statusIdx: index("rides_status_idx").on(table.status),
    departureAtIdx: index("rides_departure_at_idx").on(table.departureAt),
    campusIdx: index("rides_campus_idx").on(table.campusId),
    parentOccurrenceIdx: uniqueIndex("rides_parent_occurrence_idx").on(table.parentRideId, table.occurrenceDate),
  };
});

export const rideRequests = pgTable("ride_requests", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  rideId: varchar("ride_id").notNull().references(() => rides.id),
  passengerId: varchar("passenger_id").notNull().references(() => users.id),
  seatsRequested: integer("seats_requested").notNull().default(1),
  status: text("status").default("pending"), // pending, accepted, rejected, cancelled
  message: text("message"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => {
  return {
    rideIdx: index("ride_requests_ride_idx").on(table.rideId),
    passengerIdx: index("ride_requests_passenger_idx").on(table.passengerId),
    ridePassengerStatusIdx: index("ride_requests_passenger_status_idx").on(table.rideId, table.passengerId, table.status),
  };
});

export const messages = pgTable("messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  fromUserId: varchar("from_user_id").notNull().references(() => users.id),
  toUserId: varchar("to_user_id").notNull().references(() => users.id),
  rideId: varchar("ride_id").references(() => rides.id),
  content: text("content").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => {
  return {
    chatIdx: index("messages_chat_idx").on(table.fromUserId, table.toUserId),
  };
});

export const ratings = pgTable("ratings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  rideId: varchar("ride_id").notNull().references(() => rides.id),
  fromUserId: varchar("from_user_id").notNull().references(() => users.id),
  toUserId: varchar("to_user_id").notNull().references(() => users.id),
  rating: integer("rating").notNull(),
  comment: text("comment"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => {
  return {
    toUserIdx: index("ratings_to_user_idx").on(table.toUserId),
    uniqueRideReviewIdx: uniqueIndex("ratings_ride_from_to_idx").on(table.rideId, table.fromUserId, table.toUserId),
  };
});

export const rideEvents = pgTable("ride_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  rideId: varchar("ride_id").references(() => rides.id),
  eventType: text("event_type").notNull(),
  metadata: text("metadata"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => {
  return {
    userEventTypeIdx: index("ride_events_user_event_idx").on(table.userId, table.eventType),
    rideIdx: index("ride_events_ride_idx").on(table.rideId),
  };
});

export const verificationTokens = pgTable("verification_tokens", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  token: text("token").notNull().unique(),
  type: text("type").notNull(), // "email_verification" | "password_reset"
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => {
  return {
    tokenIdx: index("verification_tokens_token_idx").on(table.token),
    userIdIdx: index("verification_tokens_user_idx").on(table.userId),
  };
});

export const safetyIncidents = pgTable("safety_incidents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  rideId: varchar("ride_id").references(() => rides.id),
  latitude: real("latitude"),
  longitude: real("longitude"),
  message: text("message").notNull(),
  status: text("status").notNull().default("active"), // active, acknowledged, resolved
  severity: text("severity").notNull().default("critical"), // warning, critical
  dispatchStatus: text("dispatch_status").notNull().default("persisted"), // persisted, dispatch_pending, delivered_to_responder, escalated_off_app, acknowledged, resolved
  escalationCount: integer("escalation_count").notNull().default(0),
  escalationTriggeredAt: timestamp("escalation_triggered_at", { withTimezone: true }),
  lastEscalationStatus: text("last_escalation_status"),
  acknowledgedBy: varchar("acknowledged_by").references(() => users.id),
  acknowledgedAt: timestamp("acknowledged_at"),
  resolvedBy: varchar("resolved_by").references(() => users.id),
  resolvedAt: timestamp("resolved_at"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => {
  return {
    statusIdx: index("safety_incidents_status_idx").on(table.status),
    userIdx: index("safety_incidents_user_idx").on(table.userId),
    rideIdx: index("safety_incidents_ride_idx").on(table.rideId),
  };
});

// WS5: Safety Escalation Delivery Attempts, Responder Duty Rota, Trip PIN, GPS & Share-My-Trip
export const safetyEscalationLogs = pgTable("safety_escalation_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  incidentId: varchar("incident_id").notNull().references(() => safetyIncidents.id),
  channel: text("channel").notNull(), // sms, call, webhook
  provider: text("provider").notNull(), // twilio, webhook, console
  recipientMask: text("recipient_mask").notNull(),
  status: text("status").notNull(), // queued, sent, failed, provider_unconfigured
  providerMessageId: text("provider_message_id"),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => {
  return {
    incidentIdx: index("safety_escalation_logs_incident_idx").on(table.incidentId),
  };
});

export const responderShifts = pgTable("responder_shifts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  responderId: varchar("responder_id").notNull().references(() => users.id),
  status: text("status").notNull().default("on_duty"), // on_duty, busy, off_duty
  shiftStart: timestamp("shift_start", { withTimezone: true }).notNull(),
  shiftEnd: timestamp("shift_end", { withTimezone: true }).notNull(),
  priorityOrder: integer("priority_order").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => {
  return {
    responderIdx: index("responder_shifts_responder_idx").on(table.responderId),
    statusIdx: index("responder_shifts_status_idx").on(table.status),
  };
});

export const tripSecurityPins = pgTable("trip_security_pins", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  rideId: varchar("ride_id").notNull().unique().references(() => rides.id),
  pinHash: text("pin_hash").notNull(),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(5),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  verifiedBy: varchar("verified_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const tripLocations = pgTable("trip_locations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  rideId: varchar("ride_id").notNull().references(() => rides.id),
  driverId: varchar("driver_id").notNull().references(() => users.id),
  latitude: real("latitude").notNull(),
  longitude: real("longitude").notNull(),
  accuracyMeters: real("accuracy_meters"),
  heading: real("heading"),
  speedKmh: real("speed_kmh"),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (table) => {
  return {
    rideRecordedIdx: index("trip_locations_ride_recorded_idx").on(table.rideId, table.recordedAt),
  };
});

export const tripShareLinks = pgTable("trip_share_links", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  rideId: varchar("ride_id").notNull().references(() => rides.id),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => {
  return {
    rideIdx: index("trip_share_links_ride_idx").on(table.rideId),
    tokenHashIdx: index("trip_share_links_token_hash_idx").on(table.tokenHash),
  };
});

// WS7: Payments & Double-Entry Financial Ledger (All amounts in integer paise)
export const ledgerAccounts = pgTable("ledger_accounts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  ownerUserId: varchar("owner_user_id").references(() => users.id),
  accountType: text("account_type").notNull(), // passenger_clearing, ride_escrow, driver_payable, refund_clearing, platform_fee
  currency: text("currency").notNull().default("INR"),
  balancePaise: integer("balance_paise").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => {
  return {
    ownerTypeIdx: uniqueIndex("ledger_accounts_owner_type_idx").on(table.ownerUserId, table.accountType),
  };
});

export const paymentOrders = pgTable("payment_orders", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  rideRequestId: varchar("ride_request_id").notNull().references(() => rideRequests.id),
  rideId: varchar("ride_id").notNull().references(() => rides.id),
  passengerId: varchar("passenger_id").notNull().references(() => users.id),
  driverId: varchar("driver_id").notNull().references(() => users.id),
  amountPaise: integer("amount_paise").notNull(),
  maxAllowedPaise: integer("max_allowed_paise").notNull(),
  currency: text("currency").notNull().default("INR"),
  provider: text("provider").notNull().default("razorpay_test"), // razorpay, razorpay_test
  providerOrderId: text("provider_order_id").notNull(),
  providerPaymentId: text("provider_payment_id"),
  status: text("status").notNull().default("created"), // created, authorized, captured, refunded, failed
  idempotencyKey: text("idempotency_key").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => {
  return {
    rideReqIdx: index("payment_orders_ride_request_idx").on(table.rideRequestId),
    providerOrderIdx: uniqueIndex("payment_orders_provider_order_idx").on(table.providerOrderId),
  };
});

export const ledgerTransactions = pgTable("ledger_transactions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  rideId: varchar("ride_id").references(() => rides.id),
  orderId: varchar("order_id").references(() => paymentOrders.id),
  txType: text("tx_type").notNull(), // authorization, capture, settlement, refund, reversal
  description: text("description").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const ledgerEntries = pgTable("ledger_entries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  transactionId: varchar("transaction_id").notNull().references(() => ledgerTransactions.id),
  accountId: varchar("account_id").notNull().references(() => ledgerAccounts.id),
  direction: text("direction").notNull(), // debit | credit
  amountPaise: integer("amount_paise").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => {
  return {
    txIdx: index("ledger_entries_tx_idx").on(table.transactionId),
    accountIdx: index("ledger_entries_account_idx").on(table.accountId),
  };
});

export const paymentEvents = pgTable("payment_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  providerEventId: text("provider_event_id").notNull().unique(),
  orderId: varchar("order_id").references(() => paymentOrders.id),
  eventType: text("event_type").notNull(),
  payloadHash: text("payload_hash").notNull(),
  status: text("status").notNull().default("processed"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const refunds = pgTable("refunds", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  paymentOrderId: varchar("payment_order_id").notNull().references(() => paymentOrders.id),
  providerRefundId: text("provider_refund_id"),
  amountPaise: integer("amount_paise").notNull(),
  reason: text("reason").notNull(),
  status: text("status").notNull().default("processed"),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// WS9: DPDP Consent Records & Deletion Workflow
export const userConsents = pgTable("user_consents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  purpose: text("purpose").notNull(), // core_rideshare, location_tracking, safety_escalation, age_eligibility, notifications
  status: text("status").notNull().default("granted"), // granted | withdrawn
  policyVersion: text("policy_version").notNull().default("2026-12"),
  noticeVersion: text("notice_version").notNull().default("dpdp-v1"),
  consentedAt: timestamp("consented_at", { withTimezone: true }).defaultNow().notNull(),
  withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
}, (table) => {
  return {
    userPurposeIdx: index("user_consents_user_purpose_idx").on(table.userId, table.purpose),
  };
});

export const deletionRequests = pgTable("deletion_requests", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  status: text("status").notNull().default("pending"), // pending, in_progress, completed, retained_legal_hold
  reason: text("reason"),
  retentionSummary: text("retention_summary"),
  requestedAt: timestamp("requested_at", { withTimezone: true }).defaultNow().notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
}, (table) => {
  return {
    userIdx: index("deletion_requests_user_idx").on(table.userId),
  };
});

// External ride-hailing fallback handoff audit trail (Stage 1)
export const externalRideHandoffs = pgTable("external_ride_handoffs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  providerId: text("provider_id").notNull(),
  reason: text("reason").notNull(),
  hadPickupCoords: boolean("had_pickup_coords").notNull(),
  hadDropoffCoords: boolean("had_dropoff_coords").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => {
  return {
    userCreatedAtIdx: index("external_ride_handoffs_user_created_idx").on(table.userId, table.createdAt),
  };
});

export function isValidUniversityEmail(email: string): boolean {
  if (!email || !email.includes("@")) return false;
  const domain = email.split("@")[1].toLowerCase();

  if (domain.endsWith(".edu") || domain.endsWith(".ac.in") || domain.endsWith(".edu.in")) {
    return true;
  }

  const customDomains =
    typeof process !== "undefined" && process.env?.ALLOWED_EMAIL_DOMAINS
      ? process.env.ALLOWED_EMAIL_DOMAINS.split(",").map((d) => d.trim().toLowerCase())
      : [];

  return customDomains.some((cd) => domain === cd || domain.endsWith("." + cd));
}

export function calculateAgeYears(dobIso: string, now = new Date()): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dobIso)) return null;
  const [y, m, d] = dobIso.split("-").map((n) => parseInt(n, 10));
  const birth = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(birth.getTime())) return null;
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - birth.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < birth.getUTCDate())) {
    age--;
  }
  return age;
}

export const insertUserSchema = createInsertSchema(users).omit({
  id: true,
  isVerified: true,
  verificationTier: true,
  rating: true,
  totalRides: true,
  cancellationCount: true,
  completedRidesCount: true,
  trustScore: true,
  role: true, // Role cannot be set during registration (Finding 1)
  isAdult: true,
  ageAssuranceStatus: true,
  deletedAt: true,
  anonymizedAt: true,
  createdAt: true,
}).extend({
  email: z.string().email().refine(isValidUniversityEmail, {
    message: "Must be a valid university/institutional email (.edu, .ac.in, or approved campus domain)",
  }),
  password: z.string().min(10, "Password must be at least 10 characters"),
  academicYear: z.enum(["Freshman", "Sophomore", "Junior", "Senior", "Graduate"]),
  gender: z.enum(["Female", "Male", "Non-binary", "Prefer not to say"]),
  homeAirport: z.string().optional(),
  housingZone: z.string().optional(),
  phoneNumber: z.string().max(20).optional(),
  emergencyContactName: z.string().max(100).optional(),
  emergencyContactPhone: z.string().max(20).optional(),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date of birth must be YYYY-MM-DD").optional(),
});

export const updateProfileSchema = z.object({
  fullName: z.string().min(1, "Full name cannot be empty").max(100).optional(),
  academicYear: z.enum(["Freshman", "Sophomore", "Junior", "Senior", "Graduate"]).optional(),
  major: z.string().min(1).max(100).optional(),
  homeAirport: z.string().max(10).optional(),
  housingZone: z.string().max(50).optional(),
  phoneNumber: z.string().max(20).optional(),
  emergencyContactName: z.string().max(100).optional(),
  emergencyContactPhone: z.string().max(20).optional(),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const updateUserRoleSchema = z.object({
  role: z.enum(ROLES),
  reason: z.string().min(3, "Audit reason is required for role changes").max(500),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(10, "Reset token is required"),
  newPassword: z.string().min(10, "Password must be at least 10 characters"),
});

export const reviewVerificationSchema = z.object({
  status: z.enum(["UNDER_REVIEW", "APPROVED", "REJECTED", "EXPIRED"]),
  reviewNotes: z.string().max(500).optional(),
  documentExpiresAt: z.string().optional(),
});

export const insertRideSchema = createInsertSchema(rides).omit({
  id: true,
  driverId: true,
  status: true,
  startedAt: true,
  trackingActive: true,
  createdAt: true,
}).extend({
  availableSeats: z.number().min(1).max(4),
  costPerPerson: z.number().min(0),
  originLat: z.number().optional(),
  originLng: z.number().optional(),
  destLat: z.number().optional(),
  destLng: z.number().optional(),
  departureAt: z.union([z.string(), z.date()]).optional(),
  timezone: z.string().max(64).optional(),
  campusId: z.string().optional(),
  isRecurring: z.boolean().optional(),
  recurrencePattern: z.string().optional(),
  recurrenceRrule: z.string().max(255).optional(),
  recurrenceEndAt: z.union([z.string(), z.date()]).optional(),
});

export const insertRideRequestSchema = createInsertSchema(rideRequests).omit({
  id: true,
  passengerId: true,
  status: true,
  createdAt: true,
}).extend({
  seatsRequested: z.number().min(1).max(4).default(1),
});

export const insertMessageSchema = createInsertSchema(messages).omit({
  id: true,
  fromUserId: true,
  createdAt: true,
}).extend({
  content: z.string().min(1, "Message cannot be empty").max(2000, "Message cannot exceed 2000 characters"),
});

export const insertRatingSchema = createInsertSchema(ratings).omit({
  id: true,
  fromUserId: true,
  createdAt: true,
}).extend({
  rating: z.number().min(1).max(5),
  comment: z.string().max(1000).optional(),
});

export const insertSafetyIncidentSchema = createInsertSchema(safetyIncidents).omit({
  id: true,
  acknowledgedBy: true,
  acknowledgedAt: true,
  resolvedBy: true,
  resolvedAt: true,
  escalationCount: true,
  escalationTriggeredAt: true,
  lastEscalationStatus: true,
  createdAt: true,
}).extend({
  dispatchStatus: z.string().optional(),
});

export const insertVerificationTokenSchema = createInsertSchema(verificationTokens).omit({
  id: true,
  usedAt: true,
  createdAt: true,
});

export const insertRideEventSchema = createInsertSchema(rideEvents).omit({
  id: true,
  createdAt: true,
});

export const insertExternalRideHandoffSchema = createInsertSchema(externalRideHandoffs).omit({
  id: true,
  createdAt: true,
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const consentUpdateSchema = z.object({
  purpose: z.enum(["core_rideshare", "location_tracking", "safety_escalation", "age_eligibility", "notifications"]),
  status: z.enum(["granted", "withdrawn"]),
  policyVersion: z.string().max(32).optional(),
  noticeVersion: z.string().max(32).optional(),
});

export const accountDeletionSchema = z.object({
  password: z.string().min(1, "Current password confirmation is required"),
  reason: z.string().max(500).optional(),
});

export const tripLocationUpdateSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyMeters: z.number().min(0).max(10000).optional(),
  heading: z.number().min(0).max(360).optional(),
  speedKmh: z.number().min(0).max(250).optional(),
});

export const tripPinVerifySchema = z.object({
  pin: z.string().regex(/^\d{4}$/, "Trip PIN must be 4 digits"),
});

export const responderShiftSchema = z.object({
  status: z.enum(["on_duty", "busy", "off_duty"]),
  shiftStart: z.string(),
  shiftEnd: z.string(),
  priorityOrder: z.number().int().min(1).max(100).optional(),
});

export const campusCreateSchema = z.object({
  code: z.string().min(2).max(32),
  name: z.string().min(2).max(120),
  city: z.string().min(2).max(80),
  timezone: z.string().min(3).max(64).default("Asia/Kolkata"),
  centerLat: z.number().min(-90).max(90),
  centerLng: z.number().min(-180).max(180),
  allowedDomains: z.string().default("edu,ac.in,edu.in"),
});

export const placeCreateSchema = z.object({
  campusId: z.string().optional(),
  name: z.string().min(2).max(120),
  category: z.enum(["campus_landmark", "hostel", "gate", "transit_hub", "airport"]).default("campus_landmark"),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const paymentInitiateSchema = z.object({
  rideRequestId: z.string().min(1),
  idempotencyKey: z.string().min(8).max(128).optional(),
});

export const paymentVerifySchema = z.object({
  orderId: z.string().min(1),
  razorpayOrderId: z.string().min(1),
  razorpayPaymentId: z.string().min(1),
  razorpaySignature: z.string().min(1),
});

export const refundRequestSchema = z.object({
  paymentOrderId: z.string().min(1),
  amountPaise: z.number().int().positive().optional(),
  reason: z.string().min(3).max(300),
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type VerificationSubmission = typeof verificationSubmissions.$inferSelect;
export type AuditEvent = typeof auditEvents.$inferSelect;
export type Campus = typeof campuses.$inferSelect;
export type Place = typeof places.$inferSelect;
export type InsertRide = z.infer<typeof insertRideSchema>;
export type Ride = typeof rides.$inferSelect;
export type InsertRideRequest = z.infer<typeof insertRideRequestSchema>;
export type RideRequest = typeof rideRequests.$inferSelect;
export type InsertMessage = z.infer<typeof insertMessageSchema>;
export type Message = typeof messages.$inferSelect;
export type InsertRating = z.infer<typeof insertRatingSchema>;
export type Rating = typeof ratings.$inferSelect;
export type InsertRideEvent = z.infer<typeof insertRideEventSchema>;
export type RideEvent = typeof rideEvents.$inferSelect;
export type InsertSafetyIncident = z.infer<typeof insertSafetyIncidentSchema>;
export type SafetyIncident = typeof safetyIncidents.$inferSelect;
export type SafetyEscalationLog = typeof safetyEscalationLogs.$inferSelect;
export type ResponderShift = typeof responderShifts.$inferSelect;
export type TripSecurityPin = typeof tripSecurityPins.$inferSelect;
export type TripLocation = typeof tripLocations.$inferSelect;
export type TripShareLink = typeof tripShareLinks.$inferSelect;
export type LedgerAccount = typeof ledgerAccounts.$inferSelect;
export type LedgerTransaction = typeof ledgerTransactions.$inferSelect;
export type LedgerEntry = typeof ledgerEntries.$inferSelect;
export type PaymentOrder = typeof paymentOrders.$inferSelect;
export type PaymentEvent = typeof paymentEvents.$inferSelect;
export type Refund = typeof refunds.$inferSelect;
export type UserConsent = typeof userConsents.$inferSelect;
export type DeletionRequest = typeof deletionRequests.$inferSelect;
export type InsertVerificationToken = z.infer<typeof insertVerificationTokenSchema>;
export type VerificationToken = typeof verificationTokens.$inferSelect;
export type InsertExternalRideHandoff = z.infer<typeof insertExternalRideHandoffSchema>;
export type ExternalRideHandoff = typeof externalRideHandoffs.$inferSelect;
export type LoginData = z.infer<typeof loginSchema>;
export type UpdateProfileData = z.infer<typeof updateProfileSchema>;
export type UpdateUserRoleData = z.infer<typeof updateUserRoleSchema>;
