import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { db } from "./db";
import {
  sessions,
  verificationSubmissions,
  auditEvents,
  campuses,
  places,
  safetyEscalationLogs,
  responderShifts,
  tripSecurityPins,
  tripLocations,
  tripShareLinks,
  ledgerAccounts,
  ledgerTransactions,
  ledgerEntries,
  paymentOrders,
  paymentEvents,
  refunds,
  userConsents,
  deletionRequests,
  users,
  rides,
  rideRequests,
  messages,
  ratings,
  externalRideHandoffs,
  type Session,
  type VerificationSubmission,
  type AuditEvent,
  type Campus,
  type Place,
  type SafetyEscalationLog,
  type ResponderShift,
  type TripSecurityPin,
  type TripLocation,
  type TripShareLink,
  type LedgerAccount,
  type LedgerTransaction,
  type LedgerEntry,
  type PaymentOrder,
  type PaymentEvent,
  type Refund,
  type UserConsent,
  type DeletionRequest,
} from "@shared/schema";
import { haversineDistance } from "./services/geospatial.service";

export interface AuditEventFilter {
  eventType?: string;
  actorId?: string;
  targetUserId?: string;
  from?: Date;
  to?: Date;
  page?: number;
  limit?: number;
}

export interface LedgerPostingEntry {
  accountId: string;
  direction: "debit" | "credit";
  amountPaise: number;
}

export interface IExtendedStorage {
  // Sessions (WS1)
  createSession(data: {
    userId: string;
    refreshTokenHash: string;
    tokenFamilyId: string;
    deviceInfo?: string | null;
    ipAddress?: string | null;
    expiresAt: Date;
  }): Promise<Session>;
  getSessionByRefreshHash(hash: string): Promise<Session | undefined>;
  getSessionById(id: string): Promise<Session | undefined>;
  listUserSessions(userId: string): Promise<Session[]>;
  updateSession(id: string, data: Partial<Session>): Promise<Session | undefined>;
  revokeSessionFamily(tokenFamilyId: string, reason: string): Promise<number>;
  revokeAllUserSessions(userId: string, reason: string): Promise<number>;

  // Verification Submissions (WS2)
  createVerificationSubmission(data: Omit<VerificationSubmission, "id" | "submittedAt" | "updatedAt" | "reviewerId" | "reviewNotes" | "reviewedAt">): Promise<VerificationSubmission>;
  getVerificationSubmission(id: string): Promise<VerificationSubmission | undefined>;
  listVerificationSubmissionsByUser(userId: string): Promise<VerificationSubmission[]>;
  listVerificationQueue(statusFilter?: string): Promise<VerificationSubmission[]>;
  updateVerificationSubmission(id: string, data: Partial<VerificationSubmission>): Promise<VerificationSubmission | undefined>;

  // Persistent Audit Events (WS3)
  createAuditEvent(data: {
    actorId?: string | null;
    targetUserId?: string | null;
    eventType: string;
    resourceType?: string | null;
    resourceId?: string | null;
    details?: Record<string, unknown> | string | null;
    ipAddress?: string | null;
  }): Promise<AuditEvent>;
  queryAuditEvents(filter: AuditEventFilter): Promise<{ items: AuditEvent[]; total: number; page: number; limit: number }>;

  // Safety Escalations, Duty Rota, Trip PIN, GPS, Share-My-Trip (WS5)
  createSafetyEscalationLog(data: Omit<SafetyEscalationLog, "id" | "createdAt">): Promise<SafetyEscalationLog>;
  listSafetyEscalationLogs(incidentId: string): Promise<SafetyEscalationLog[]>;
  upsertResponderShift(data: {
    responderId: string;
    status: string;
    shiftStart: Date;
    shiftEnd: Date;
    priorityOrder?: number;
  }): Promise<ResponderShift>;
  listActiveResponderShifts(at?: Date): Promise<ResponderShift[]>;
  setTripSecurityPin(rideId: string, pinHash: string, expiresAt: Date): Promise<TripSecurityPin>;
  getTripSecurityPin(rideId: string): Promise<TripSecurityPin | undefined>;
  updateTripSecurityPin(id: string, data: Partial<TripSecurityPin>): Promise<TripSecurityPin | undefined>;
  createTripLocation(data: Omit<TripLocation, "id" | "recordedAt">): Promise<TripLocation>;
  getLatestTripLocation(rideId: string): Promise<TripLocation | undefined>;
  listTripLocations(rideId: string, limit?: number): Promise<TripLocation[]>;
  createTripShareLink(data: { rideId: string; createdBy: string; tokenHash: string; expiresAt: Date }): Promise<TripShareLink>;
  getTripShareLinkByTokenHash(tokenHash: string): Promise<TripShareLink | undefined>;
  listTripShareLinksByRide(rideId: string): Promise<TripShareLink[]>;
  revokeTripShareLink(id: string): Promise<TripShareLink | undefined>;

  // Campuses & Places (WS6)
  createCampus(data: Omit<Campus, "id" | "createdAt" | "isActive">): Promise<Campus>;
  listCampuses(): Promise<Campus[]>;
  getCampus(id: string): Promise<Campus | undefined>;
  createPlace(data: Omit<Place, "id" | "createdAt">): Promise<Place>;
  listPlaces(campusId?: string): Promise<Place[]>;
  searchNearbyPlaces(lat: number, lng: number, radiusKm: number): Promise<Array<Place & { distanceKm: number }>>;

  // Financial Double-Entry Ledger & Payments (WS7)
  getOrCreateLedgerAccount(ownerUserId: string | null, accountType: string, currency?: string): Promise<LedgerAccount>;
  postBalancedLedgerTransaction(params: {
    idempotencyKey: string;
    rideId?: string | null;
    orderId?: string | null;
    txType: string;
    description: string;
    entries: LedgerPostingEntry[];
  }): Promise<{ transaction: LedgerTransaction; entries: LedgerEntry[] }>;
  createPaymentOrder(data: Omit<PaymentOrder, "id" | "createdAt" | "updatedAt">): Promise<PaymentOrder>;
  getPaymentOrder(id: string): Promise<PaymentOrder | undefined>;
  getPaymentOrderByProviderOrderId(providerOrderId: string): Promise<PaymentOrder | undefined>;
  getPaymentOrderByIdempotencyKey(idempotencyKey: string): Promise<PaymentOrder | undefined>;
  updatePaymentOrder(id: string, data: Partial<PaymentOrder>): Promise<PaymentOrder | undefined>;
  createPaymentEvent(data: Omit<PaymentEvent, "id" | "createdAt">): Promise<PaymentEvent>;
  getPaymentEventByProviderEventId(providerEventId: string): Promise<PaymentEvent | undefined>;
  createRefund(data: Omit<Refund, "id" | "createdAt">): Promise<Refund>;
  listLedgerEntriesForOrder(orderId: string): Promise<LedgerEntry[]>;
  listLedgerAccountsSummary(): Promise<LedgerAccount[]>;

  // DPDP Consents & Deletion (WS9)
  upsertUserConsent(data: {
    userId: string;
    purpose: string;
    status: "granted" | "withdrawn";
    policyVersion?: string;
    noticeVersion?: string;
  }): Promise<UserConsent>;
  listUserConsents(userId: string): Promise<UserConsent[]>;
  createDeletionRequest(data: { userId: string; reason?: string | null; status?: string; retentionSummary?: string | null }): Promise<DeletionRequest>;
  listDeletionRequests(userId: string): Promise<DeletionRequest[]>;
  updateDeletionRequest(id: string, data: Partial<DeletionRequest>): Promise<DeletionRequest | undefined>;
}

class ExtendedDatabaseStorage implements IExtendedStorage {
  async createSession(data: {
    userId: string;
    refreshTokenHash: string;
    tokenFamilyId: string;
    deviceInfo?: string | null;
    ipAddress?: string | null;
    expiresAt: Date;
  }): Promise<Session> {
    if (!db) throw new Error("Database not connected");
    const [row] = await db.insert(sessions).values(data).returning();
    return row;
  }

  async getSessionByRefreshHash(hash: string): Promise<Session | undefined> {
    if (!db) return undefined;
    const [row] = await db.select().from(sessions).where(eq(sessions.refreshTokenHash, hash));
    return row;
  }

  async getSessionById(id: string): Promise<Session | undefined> {
    if (!db) return undefined;
    const [row] = await db.select().from(sessions).where(eq(sessions.id, id));
    return row;
  }

  async listUserSessions(userId: string): Promise<Session[]> {
    if (!db) return [];
    return db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      .orderBy(desc(sessions.lastUsedAt));
  }

  async updateSession(id: string, data: Partial<Session>): Promise<Session | undefined> {
    if (!db) return undefined;
    const [row] = await db.update(sessions).set(data).where(eq(sessions.id, id)).returning();
    return row;
  }

  async revokeSessionFamily(tokenFamilyId: string, reason: string): Promise<number> {
    if (!db) return 0;
    const rows = await db
      .update(sessions)
      .set({ revokedAt: new Date(), revokedReason: reason })
      .where(and(eq(sessions.tokenFamilyId, tokenFamilyId), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    return rows.length;
  }

  async revokeAllUserSessions(userId: string, reason: string): Promise<number> {
    if (!db) return 0;
    const rows = await db
      .update(sessions)
      .set({ revokedAt: new Date(), revokedReason: reason })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    return rows.length;
  }

  async createVerificationSubmission(
    data: Omit<VerificationSubmission, "id" | "submittedAt" | "updatedAt" | "reviewerId" | "reviewNotes" | "reviewedAt">
  ): Promise<VerificationSubmission> {
    if (!db) throw new Error("Database not connected");
    const [row] = await db.insert(verificationSubmissions).values(data).returning();
    return row;
  }

  async getVerificationSubmission(id: string): Promise<VerificationSubmission | undefined> {
    if (!db) return undefined;
    const [row] = await db.select().from(verificationSubmissions).where(eq(verificationSubmissions.id, id));
    return row;
  }

  async listVerificationSubmissionsByUser(userId: string): Promise<VerificationSubmission[]> {
    if (!db) return [];
    return db
      .select()
      .from(verificationSubmissions)
      .where(eq(verificationSubmissions.userId, userId))
      .orderBy(desc(verificationSubmissions.submittedAt));
  }

  async listVerificationQueue(statusFilter?: string): Promise<VerificationSubmission[]> {
    if (!db) return [];
    if (statusFilter) {
      return db
        .select()
        .from(verificationSubmissions)
        .where(eq(verificationSubmissions.status, statusFilter))
        .orderBy(desc(verificationSubmissions.submittedAt));
    }
    return db.select().from(verificationSubmissions).orderBy(desc(verificationSubmissions.submittedAt));
  }

  async updateVerificationSubmission(id: string, data: Partial<VerificationSubmission>): Promise<VerificationSubmission | undefined> {
    if (!db) return undefined;
    const [row] = await db
      .update(verificationSubmissions)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(verificationSubmissions.id, id))
      .returning();
    return row;
  }

  async createAuditEvent(data: {
    actorId?: string | null;
    targetUserId?: string | null;
    eventType: string;
    resourceType?: string | null;
    resourceId?: string | null;
    details?: Record<string, unknown> | string | null;
    ipAddress?: string | null;
  }): Promise<AuditEvent> {
    if (!db) throw new Error("Database not connected");
    const serializedDetails =
      data.details === undefined || data.details === null
        ? null
        : typeof data.details === "string"
        ? data.details
        : JSON.stringify(data.details);
    const [row] = await db
      .insert(auditEvents)
      .values({
        actorId: data.actorId ?? null,
        targetUserId: data.targetUserId ?? null,
        eventType: data.eventType,
        resourceType: data.resourceType ?? null,
        resourceId: data.resourceId ?? null,
        details: serializedDetails,
        ipAddress: data.ipAddress ?? null,
      })
      .returning();
    return row;
  }

  async queryAuditEvents(filter: AuditEventFilter): Promise<{ items: AuditEvent[]; total: number; page: number; limit: number }> {
    if (!db) return { items: [], total: 0, page: 1, limit: 20 };
    const page = Math.max(filter.page || 1, 1);
    const limit = Math.min(Math.max(filter.limit || 25, 1), 100);
    const offset = (page - 1) * limit;

    const conditions = [];
    if (filter.eventType) conditions.push(eq(auditEvents.eventType, filter.eventType));
    if (filter.actorId) conditions.push(eq(auditEvents.actorId, filter.actorId));
    if (filter.targetUserId) conditions.push(eq(auditEvents.targetUserId, filter.targetUserId));
    if (filter.from) conditions.push(gte(auditEvents.createdAt, filter.from));
    if (filter.to) conditions.push(lte(auditEvents.createdAt, filter.to));

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(auditEvents)
      .where(whereClause);

    const items = await db
      .select()
      .from(auditEvents)
      .where(whereClause)
      .orderBy(desc(auditEvents.createdAt))
      .offset(offset)
      .limit(limit);

    return { items, total: count, page, limit };
  }

  async createSafetyEscalationLog(data: Omit<SafetyEscalationLog, "id" | "createdAt">): Promise<SafetyEscalationLog> {
    if (!db) throw new Error("Database not connected");
    const [row] = await db.insert(safetyEscalationLogs).values(data).returning();
    return row;
  }

  async listSafetyEscalationLogs(incidentId: string): Promise<SafetyEscalationLog[]> {
    if (!db) return [];
    return db
      .select()
      .from(safetyEscalationLogs)
      .where(eq(safetyEscalationLogs.incidentId, incidentId))
      .orderBy(desc(safetyEscalationLogs.createdAt));
  }

  async upsertResponderShift(data: {
    responderId: string;
    status: string;
    shiftStart: Date;
    shiftEnd: Date;
    priorityOrder?: number;
  }): Promise<ResponderShift> {
    if (!db) throw new Error("Database not connected");
    const existing = await db
      .select()
      .from(responderShifts)
      .where(eq(responderShifts.responderId, data.responderId))
      .limit(1);

    if (existing.length > 0) {
      const [updated] = await db
        .update(responderShifts)
        .set({
          status: data.status,
          shiftStart: data.shiftStart,
          shiftEnd: data.shiftEnd,
          priorityOrder: data.priorityOrder ?? existing[0].priorityOrder,
          updatedAt: new Date(),
        })
        .where(eq(responderShifts.id, existing[0].id))
        .returning();
      return updated;
    }

    const [created] = await db
      .insert(responderShifts)
      .values({
        responderId: data.responderId,
        status: data.status,
        shiftStart: data.shiftStart,
        shiftEnd: data.shiftEnd,
        priorityOrder: data.priorityOrder ?? 1,
      })
      .returning();
    return created;
  }

  async listActiveResponderShifts(at = new Date()): Promise<ResponderShift[]> {
    if (!db) return [];
    return db
      .select()
      .from(responderShifts)
      .where(
        and(
          eq(responderShifts.status, "on_duty"),
          lte(responderShifts.shiftStart, at),
          gte(responderShifts.shiftEnd, at)
        )
      )
      .orderBy(responderShifts.priorityOrder);
  }

  async setTripSecurityPin(rideId: string, pinHash: string, expiresAt: Date): Promise<TripSecurityPin> {
    if (!db) throw new Error("Database not connected");
    const existing = await this.getTripSecurityPin(rideId);
    if (existing) {
      const [updated] = await db
        .update(tripSecurityPins)
        .set({ pinHash, expiresAt, failedAttempts: 0, verifiedAt: null, verifiedBy: null })
        .where(eq(tripSecurityPins.id, existing.id))
        .returning();
      return updated;
    }
    const [created] = await db
      .insert(tripSecurityPins)
      .values({ rideId, pinHash, expiresAt })
      .returning();
    return created;
  }

  async getTripSecurityPin(rideId: string): Promise<TripSecurityPin | undefined> {
    if (!db) return undefined;
    const [row] = await db.select().from(tripSecurityPins).where(eq(tripSecurityPins.rideId, rideId));
    return row;
  }

  async updateTripSecurityPin(id: string, data: Partial<TripSecurityPin>): Promise<TripSecurityPin | undefined> {
    if (!db) return undefined;
    const [row] = await db.update(tripSecurityPins).set(data).where(eq(tripSecurityPins.id, id)).returning();
    return row;
  }

  async createTripLocation(data: Omit<TripLocation, "id" | "recordedAt">): Promise<TripLocation> {
    if (!db) throw new Error("Database not connected");
    const [row] = await db.insert(tripLocations).values(data).returning();
    return row;
  }

  async getLatestTripLocation(rideId: string): Promise<TripLocation | undefined> {
    if (!db) return undefined;
    const [row] = await db
      .select()
      .from(tripLocations)
      .where(eq(tripLocations.rideId, rideId))
      .orderBy(desc(tripLocations.recordedAt))
      .limit(1);
    return row;
  }

  async listTripLocations(rideId: string, limit = 50): Promise<TripLocation[]> {
    if (!db) return [];
    return db
      .select()
      .from(tripLocations)
      .where(eq(tripLocations.rideId, rideId))
      .orderBy(desc(tripLocations.recordedAt))
      .limit(limit);
  }

  async createTripShareLink(data: { rideId: string; createdBy: string; tokenHash: string; expiresAt: Date }): Promise<TripShareLink> {
    if (!db) throw new Error("Database not connected");
    const [row] = await db.insert(tripShareLinks).values(data).returning();
    return row;
  }

  async getTripShareLinkByTokenHash(tokenHash: string): Promise<TripShareLink | undefined> {
    if (!db) return undefined;
    const [row] = await db.select().from(tripShareLinks).where(eq(tripShareLinks.tokenHash, tokenHash));
    return row;
  }

  async listTripShareLinksByRide(rideId: string): Promise<TripShareLink[]> {
    if (!db) return [];
    return db
      .select()
      .from(tripShareLinks)
      .where(eq(tripShareLinks.rideId, rideId))
      .orderBy(desc(tripShareLinks.createdAt));
  }

  async revokeTripShareLink(id: string): Promise<TripShareLink | undefined> {
    if (!db) return undefined;
    const [row] = await db
      .update(tripShareLinks)
      .set({ revokedAt: new Date() })
      .where(eq(tripShareLinks.id, id))
      .returning();
    return row;
  }

  async createCampus(data: Omit<Campus, "id" | "createdAt" | "isActive">): Promise<Campus> {
    if (!db) throw new Error("Database not connected");
    const [row] = await db.insert(campuses).values(data).returning();
    return row;
  }

  async listCampuses(): Promise<Campus[]> {
    if (!db) return [];
    return db.select().from(campuses).where(eq(campuses.isActive, true));
  }

  async getCampus(id: string): Promise<Campus | undefined> {
    if (!db) return undefined;
    const [row] = await db.select().from(campuses).where(eq(campuses.id, id));
    return row;
  }

  async createPlace(data: Omit<Place, "id" | "createdAt">): Promise<Place> {
    if (!db) throw new Error("Database not connected");
    const [row] = await db.insert(places).values(data).returning();
    return row;
  }

  async listPlaces(campusId?: string): Promise<Place[]> {
    if (!db) return [];
    if (campusId) {
      return db.select().from(places).where(eq(places.campusId, campusId));
    }
    return db.select().from(places);
  }

  async searchNearbyPlaces(lat: number, lng: number, radiusKm: number): Promise<Array<Place & { distanceKm: number }>> {
    if (!db) return [];
    try {
      // Use PostGIS geography ST_DWithin when extension & column exist
      const rows = await db.execute(sql`
        SELECT id, campus_id AS "campusId", name, category, lat, lng, is_verified AS "isVerified", created_at AS "createdAt",
               ST_Distance(
                 ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography,
                 ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography
               ) / 1000.0 AS "distanceKm"
        FROM places
        WHERE ST_DWithin(
          ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography,
          ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography,
          ${radiusKm * 1000}
        )
        ORDER BY "distanceKm" ASC
      `);
      return (rows.rows || []) as Array<Place & { distanceKm: number }>;
    } catch {
      // Fallback Haversine filter if PostGIS extension isn't enabled on this Postgres instance
      const all = await this.listPlaces();
      return all
        .map((p) => ({ ...p, distanceKm: haversineDistance(lat, lng, p.lat, p.lng) }))
        .filter((p) => p.distanceKm <= radiusKm)
        .sort((a, b) => a.distanceKm - b.distanceKm);
    }
  }

  async getOrCreateLedgerAccount(ownerUserId: string | null, accountType: string, currency = "INR"): Promise<LedgerAccount> {
    if (!db) throw new Error("Database not connected");
    const existing = ownerUserId
      ? await db
          .select()
          .from(ledgerAccounts)
          .where(and(eq(ledgerAccounts.ownerUserId, ownerUserId), eq(ledgerAccounts.accountType, accountType)))
      : await db
          .select()
          .from(ledgerAccounts)
          .where(and(isNull(ledgerAccounts.ownerUserId), eq(ledgerAccounts.accountType, accountType)));

    if (existing[0]) return existing[0];
    const [created] = await db
      .insert(ledgerAccounts)
      .values({ ownerUserId, accountType, currency, balancePaise: 0 })
      .returning();
    return created;
  }

  async postBalancedLedgerTransaction(params: {
    idempotencyKey: string;
    rideId?: string | null;
    orderId?: string | null;
    txType: string;
    description: string;
    entries: LedgerPostingEntry[];
  }): Promise<{ transaction: LedgerTransaction; entries: LedgerEntry[] }> {
    if (!db) throw new Error("Database not connected");
    const totalDebits = params.entries
      .filter((e) => e.direction === "debit")
      .reduce((acc, e) => acc + e.amountPaise, 0);
    const totalCredits = params.entries
      .filter((e) => e.direction === "credit")
      .reduce((acc, e) => acc + e.amountPaise, 0);

    if (totalDebits <= 0 || totalDebits !== totalCredits) {
      throw new Error(`Unbalanced ledger transaction: debits=${totalDebits}, credits=${totalCredits}`);
    }

    return db.transaction(async (tx) => {
      const [existingTx] = await tx
        .select()
        .from(ledgerTransactions)
        .where(eq(ledgerTransactions.idempotencyKey, params.idempotencyKey));
      if (existingTx) {
        const existingEntries = await tx
          .select()
          .from(ledgerEntries)
          .where(eq(ledgerEntries.transactionId, existingTx.id));
        return { transaction: existingTx, entries: existingEntries };
      }

      const [createdTx] = await tx
        .insert(ledgerTransactions)
        .values({
          idempotencyKey: params.idempotencyKey,
          rideId: params.rideId ?? null,
          orderId: params.orderId ?? null,
          txType: params.txType,
          description: params.description,
        })
        .returning();

      const createdEntries: LedgerEntry[] = [];
      for (const entry of params.entries) {
        if (entry.amountPaise <= 0) {
          throw new Error("Ledger entry amountPaise must be positive");
        }
        const [createdEntry] = await tx
          .insert(ledgerEntries)
          .values({
            transactionId: createdTx.id,
            accountId: entry.accountId,
            direction: entry.direction,
            amountPaise: entry.amountPaise,
          })
          .returning();
        createdEntries.push(createdEntry);

        const delta = entry.direction === "credit" ? entry.amountPaise : -entry.amountPaise;
        await tx
          .update(ledgerAccounts)
          .set({ balancePaise: sql`${ledgerAccounts.balancePaise} + ${delta}` })
          .where(eq(ledgerAccounts.id, entry.accountId));
      }

      return { transaction: createdTx, entries: createdEntries };
    });
  }

  async createPaymentOrder(data: Omit<PaymentOrder, "id" | "createdAt" | "updatedAt">): Promise<PaymentOrder> {
    if (!db) throw new Error("Database not connected");
    const [row] = await db.insert(paymentOrders).values(data).returning();
    return row;
  }

  async getPaymentOrder(id: string): Promise<PaymentOrder | undefined> {
    if (!db) return undefined;
    const [row] = await db.select().from(paymentOrders).where(eq(paymentOrders.id, id));
    return row;
  }

  async getPaymentOrderByProviderOrderId(providerOrderId: string): Promise<PaymentOrder | undefined> {
    if (!db) return undefined;
    const [row] = await db.select().from(paymentOrders).where(eq(paymentOrders.providerOrderId, providerOrderId));
    return row;
  }

  async getPaymentOrderByIdempotencyKey(idempotencyKey: string): Promise<PaymentOrder | undefined> {
    if (!db) return undefined;
    const [row] = await db.select().from(paymentOrders).where(eq(paymentOrders.idempotencyKey, idempotencyKey));
    return row;
  }

  async updatePaymentOrder(id: string, data: Partial<PaymentOrder>): Promise<PaymentOrder | undefined> {
    if (!db) return undefined;
    const [row] = await db
      .update(paymentOrders)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(paymentOrders.id, id))
      .returning();
    return row;
  }

  async createPaymentEvent(data: Omit<PaymentEvent, "id" | "createdAt">): Promise<PaymentEvent> {
    if (!db) throw new Error("Database not connected");
    const [row] = await db.insert(paymentEvents).values(data).returning();
    return row;
  }

  async getPaymentEventByProviderEventId(providerEventId: string): Promise<PaymentEvent | undefined> {
    if (!db) return undefined;
    const [row] = await db.select().from(paymentEvents).where(eq(paymentEvents.providerEventId, providerEventId));
    return row;
  }

  async createRefund(data: Omit<Refund, "id" | "createdAt">): Promise<Refund> {
    if (!db) throw new Error("Database not connected");
    const [row] = await db.insert(refunds).values(data).returning();
    return row;
  }

  async listLedgerEntriesForOrder(orderId: string): Promise<LedgerEntry[]> {
    if (!db) return [];
    const txs = await db.select().from(ledgerTransactions).where(eq(ledgerTransactions.orderId, orderId));
    if (txs.length === 0) return [];
    const out: LedgerEntry[] = [];
    for (const tx of txs) {
      const rows = await db.select().from(ledgerEntries).where(eq(ledgerEntries.transactionId, tx.id));
      out.push(...rows);
    }
    return out;
  }

  async listLedgerAccountsSummary(): Promise<LedgerAccount[]> {
    if (!db) return [];
    return db.select().from(ledgerAccounts);
  }

  async upsertUserConsent(data: {
    userId: string;
    purpose: string;
    status: "granted" | "withdrawn";
    policyVersion?: string;
    noticeVersion?: string;
  }): Promise<UserConsent> {
    if (!db) throw new Error("Database not connected");
    const existing = await db
      .select()
      .from(userConsents)
      .where(and(eq(userConsents.userId, data.userId), eq(userConsents.purpose, data.purpose)))
      .limit(1);

    const now = new Date();
    if (existing[0]) {
      const [updated] = await db
        .update(userConsents)
        .set({
          status: data.status,
          policyVersion: data.policyVersion || existing[0].policyVersion,
          noticeVersion: data.noticeVersion || existing[0].noticeVersion,
          consentedAt: data.status === "granted" ? now : existing[0].consentedAt,
          withdrawnAt: data.status === "withdrawn" ? now : null,
        })
        .where(eq(userConsents.id, existing[0].id))
        .returning();
      return updated;
    }

    const [created] = await db
      .insert(userConsents)
      .values({
        userId: data.userId,
        purpose: data.purpose,
        status: data.status,
        policyVersion: data.policyVersion || "2026-12",
        noticeVersion: data.noticeVersion || "dpdp-v1",
        consentedAt: now,
        withdrawnAt: data.status === "withdrawn" ? now : null,
      })
      .returning();
    return created;
  }

  async listUserConsents(userId: string): Promise<UserConsent[]> {
    if (!db) return [];
    return db.select().from(userConsents).where(eq(userConsents.userId, userId));
  }

  async createDeletionRequest(data: {
    userId: string;
    reason?: string | null;
    status?: string;
    retentionSummary?: string | null;
  }): Promise<DeletionRequest> {
    if (!db) throw new Error("Database not connected");
    const [row] = await db
      .insert(deletionRequests)
      .values({
        userId: data.userId,
        reason: data.reason ?? null,
        status: data.status || "pending",
        retentionSummary: data.retentionSummary ?? null,
      })
      .returning();
    return row;
  }

  async listDeletionRequests(userId: string): Promise<DeletionRequest[]> {
    if (!db) return [];
    return db
      .select()
      .from(deletionRequests)
      .where(eq(deletionRequests.userId, userId))
      .orderBy(desc(deletionRequests.requestedAt));
  }

  async updateDeletionRequest(id: string, data: Partial<DeletionRequest>): Promise<DeletionRequest | undefined> {
    if (!db) return undefined;
    const [row] = await db.update(deletionRequests).set(data).where(eq(deletionRequests.id, id)).returning();
    return row;
  }
}

class ExtendedMemStorage implements IExtendedStorage {
  private sessionsMap = new Map<string, Session>();
  private verificationsMap = new Map<string, VerificationSubmission>();
  private auditEventsList: AuditEvent[] = [];
  private escalationsList: SafetyEscalationLog[] = [];
  private shiftsMap = new Map<string, ResponderShift>();
  private pinsMap = new Map<string, TripSecurityPin>();
  private locationsList: TripLocation[] = [];
  private shareLinksMap = new Map<string, TripShareLink>();
  private campusesMap = new Map<string, Campus>();
  private placesMap = new Map<string, Place>();
  private ledgerAccountsMap = new Map<string, LedgerAccount>();
  private ledgerTransactionsMap = new Map<string, LedgerTransaction>();
  private ledgerEntriesList: LedgerEntry[] = [];
  private paymentOrdersMap = new Map<string, PaymentOrder>();
  private paymentEventsMap = new Map<string, PaymentEvent>();
  private refundsMap = new Map<string, Refund>();
  private consentsMap = new Map<string, UserConsent>();
  private deletionsMap = new Map<string, DeletionRequest>();

  async createSession(data: {
    userId: string;
    refreshTokenHash: string;
    tokenFamilyId: string;
    deviceInfo?: string | null;
    ipAddress?: string | null;
    expiresAt: Date;
  }): Promise<Session> {
    const now = new Date();
    const row: Session = {
      id: randomUUID(),
      userId: data.userId,
      refreshTokenHash: data.refreshTokenHash,
      tokenFamilyId: data.tokenFamilyId,
      deviceInfo: data.deviceInfo ?? null,
      ipAddress: data.ipAddress ?? null,
      createdAt: now,
      lastUsedAt: now,
      expiresAt: data.expiresAt,
      revokedAt: null,
      revokedReason: null,
    };
    this.sessionsMap.set(row.id, row);
    return row;
  }

  async getSessionByRefreshHash(hash: string): Promise<Session | undefined> {
    return Array.from(this.sessionsMap.values()).find((s) => s.refreshTokenHash === hash);
  }

  async getSessionById(id: string): Promise<Session | undefined> {
    return this.sessionsMap.get(id);
  }

  async listUserSessions(userId: string): Promise<Session[]> {
    return Array.from(this.sessionsMap.values())
      .filter((s) => s.userId === userId && !s.revokedAt)
      .sort((a, b) => b.lastUsedAt.getTime() - a.lastUsedAt.getTime());
  }

  async updateSession(id: string, data: Partial<Session>): Promise<Session | undefined> {
    const existing = this.sessionsMap.get(id);
    if (!existing) return undefined;
    const updated = { ...existing, ...data };
    this.sessionsMap.set(id, updated);
    return updated;
  }

  async revokeSessionFamily(tokenFamilyId: string, reason: string): Promise<number> {
    let count = 0;
    const now = new Date();
    for (const [id, s] of Array.from(this.sessionsMap.entries())) {
      if (s.tokenFamilyId === tokenFamilyId && !s.revokedAt) {
        this.sessionsMap.set(id, { ...s, revokedAt: now, revokedReason: reason });
        count++;
      }
    }
    return count;
  }

  async revokeAllUserSessions(userId: string, reason: string): Promise<number> {
    let count = 0;
    const now = new Date();
    for (const [id, s] of Array.from(this.sessionsMap.entries())) {
      if (s.userId === userId && !s.revokedAt) {
        this.sessionsMap.set(id, { ...s, revokedAt: now, revokedReason: reason });
        count++;
      }
    }
    return count;
  }

  async createVerificationSubmission(
    data: Omit<VerificationSubmission, "id" | "submittedAt" | "updatedAt" | "reviewerId" | "reviewNotes" | "reviewedAt">
  ): Promise<VerificationSubmission> {
    const now = new Date();
    const row: VerificationSubmission = {
      ...data,
      id: randomUUID(),
      reviewerId: null,
      reviewNotes: null,
      reviewedAt: null,
      submittedAt: now,
      updatedAt: now,
    };
    this.verificationsMap.set(row.id, row);
    return row;
  }

  async getVerificationSubmission(id: string): Promise<VerificationSubmission | undefined> {
    return this.verificationsMap.get(id);
  }

  async listVerificationSubmissionsByUser(userId: string): Promise<VerificationSubmission[]> {
    return Array.from(this.verificationsMap.values())
      .filter((v) => v.userId === userId)
      .sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime());
  }

  async listVerificationQueue(statusFilter?: string): Promise<VerificationSubmission[]> {
    return Array.from(this.verificationsMap.values())
      .filter((v) => !statusFilter || v.status === statusFilter)
      .sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime());
  }

  async updateVerificationSubmission(id: string, data: Partial<VerificationSubmission>): Promise<VerificationSubmission | undefined> {
    const existing = this.verificationsMap.get(id);
    if (!existing) return undefined;
    const updated = { ...existing, ...data, updatedAt: new Date() };
    this.verificationsMap.set(id, updated);
    return updated;
  }

  async createAuditEvent(data: {
    actorId?: string | null;
    targetUserId?: string | null;
    eventType: string;
    resourceType?: string | null;
    resourceId?: string | null;
    details?: Record<string, unknown> | string | null;
    ipAddress?: string | null;
  }): Promise<AuditEvent> {
    const row: AuditEvent = {
      id: randomUUID(),
      actorId: data.actorId ?? null,
      targetUserId: data.targetUserId ?? null,
      eventType: data.eventType,
      resourceType: data.resourceType ?? null,
      resourceId: data.resourceId ?? null,
      details:
        data.details === undefined || data.details === null
          ? null
          : typeof data.details === "string"
          ? data.details
          : JSON.stringify(data.details),
      ipAddress: data.ipAddress ?? null,
      createdAt: new Date(),
    };
    this.auditEventsList.unshift(row);
    if (this.auditEventsList.length > 5000) this.auditEventsList.pop();
    return row;
  }

  async queryAuditEvents(filter: AuditEventFilter): Promise<{ items: AuditEvent[]; total: number; page: number; limit: number }> {
    const page = Math.max(filter.page || 1, 1);
    const limit = Math.min(Math.max(filter.limit || 25, 1), 100);
    const filtered = this.auditEventsList.filter((ev) => {
      if (filter.eventType && ev.eventType !== filter.eventType) return false;
      if (filter.actorId && ev.actorId !== filter.actorId) return false;
      if (filter.targetUserId && ev.targetUserId !== filter.targetUserId) return false;
      if (filter.from && ev.createdAt < filter.from) return false;
      if (filter.to && ev.createdAt > filter.to) return false;
      return true;
    });
    const offset = (page - 1) * limit;
    return {
      items: filtered.slice(offset, offset + limit),
      total: filtered.length,
      page,
      limit,
    };
  }

  async createSafetyEscalationLog(data: Omit<SafetyEscalationLog, "id" | "createdAt">): Promise<SafetyEscalationLog> {
    const row: SafetyEscalationLog = { ...data, id: randomUUID(), createdAt: new Date() };
    this.escalationsList.unshift(row);
    return row;
  }

  async listSafetyEscalationLogs(incidentId: string): Promise<SafetyEscalationLog[]> {
    return this.escalationsList.filter((l) => l.incidentId === incidentId);
  }

  async upsertResponderShift(data: {
    responderId: string;
    status: string;
    shiftStart: Date;
    shiftEnd: Date;
    priorityOrder?: number;
  }): Promise<ResponderShift> {
    const existing = Array.from(this.shiftsMap.values()).find((s) => s.responderId === data.responderId);
    const now = new Date();
    if (existing) {
      const updated: ResponderShift = {
        ...existing,
        status: data.status,
        shiftStart: data.shiftStart,
        shiftEnd: data.shiftEnd,
        priorityOrder: data.priorityOrder ?? existing.priorityOrder,
        updatedAt: now,
      };
      this.shiftsMap.set(existing.id, updated);
      return updated;
    }
    const created: ResponderShift = {
      id: randomUUID(),
      responderId: data.responderId,
      status: data.status,
      shiftStart: data.shiftStart,
      shiftEnd: data.shiftEnd,
      priorityOrder: data.priorityOrder ?? 1,
      createdAt: now,
      updatedAt: now,
    };
    this.shiftsMap.set(created.id, created);
    return created;
  }

  async listActiveResponderShifts(at = new Date()): Promise<ResponderShift[]> {
    return Array.from(this.shiftsMap.values())
      .filter((s) => s.status === "on_duty" && s.shiftStart <= at && s.shiftEnd >= at)
      .sort((a, b) => a.priorityOrder - b.priorityOrder);
  }

  async setTripSecurityPin(rideId: string, pinHash: string, expiresAt: Date): Promise<TripSecurityPin> {
    const existing = await this.getTripSecurityPin(rideId);
    if (existing) {
      const updated: TripSecurityPin = {
        ...existing,
        pinHash,
        expiresAt,
        failedAttempts: 0,
        verifiedAt: null,
        verifiedBy: null,
      };
      this.pinsMap.set(existing.id, updated);
      return updated;
    }
    const created: TripSecurityPin = {
      id: randomUUID(),
      rideId,
      pinHash,
      failedAttempts: 0,
      maxAttempts: 5,
      expiresAt,
      verifiedAt: null,
      verifiedBy: null,
      createdAt: new Date(),
    };
    this.pinsMap.set(created.id, created);
    return created;
  }

  async getTripSecurityPin(rideId: string): Promise<TripSecurityPin | undefined> {
    return Array.from(this.pinsMap.values()).find((p) => p.rideId === rideId);
  }

  async updateTripSecurityPin(id: string, data: Partial<TripSecurityPin>): Promise<TripSecurityPin | undefined> {
    const existing = this.pinsMap.get(id);
    if (!existing) return undefined;
    const updated = { ...existing, ...data };
    this.pinsMap.set(id, updated);
    return updated;
  }

  async createTripLocation(data: Omit<TripLocation, "id" | "recordedAt">): Promise<TripLocation> {
    const row: TripLocation = { ...data, id: randomUUID(), recordedAt: new Date() };
    this.locationsList.unshift(row);
    if (this.locationsList.length > 5000) this.locationsList.pop();
    return row;
  }

  async getLatestTripLocation(rideId: string): Promise<TripLocation | undefined> {
    return this.locationsList.find((l) => l.rideId === rideId);
  }

  async listTripLocations(rideId: string, limit = 50): Promise<TripLocation[]> {
    return this.locationsList.filter((l) => l.rideId === rideId).slice(0, limit);
  }

  async createTripShareLink(data: { rideId: string; createdBy: string; tokenHash: string; expiresAt: Date }): Promise<TripShareLink> {
    const row: TripShareLink = {
      ...data,
      id: randomUUID(),
      revokedAt: null,
      createdAt: new Date(),
    };
    this.shareLinksMap.set(row.id, row);
    return row;
  }

  async getTripShareLinkByTokenHash(tokenHash: string): Promise<TripShareLink | undefined> {
    return Array.from(this.shareLinksMap.values()).find((l) => l.tokenHash === tokenHash);
  }

  async listTripShareLinksByRide(rideId: string): Promise<TripShareLink[]> {
    return Array.from(this.shareLinksMap.values()).filter((l) => l.rideId === rideId);
  }

  async revokeTripShareLink(id: string): Promise<TripShareLink | undefined> {
    const existing = this.shareLinksMap.get(id);
    if (!existing) return undefined;
    const updated = { ...existing, revokedAt: new Date() };
    this.shareLinksMap.set(id, updated);
    return updated;
  }

  async createCampus(data: Omit<Campus, "id" | "createdAt" | "isActive">): Promise<Campus> {
    const row: Campus = { ...data, id: randomUUID(), isActive: true, createdAt: new Date() };
    this.campusesMap.set(row.id, row);
    return row;
  }

  async listCampuses(): Promise<Campus[]> {
    return Array.from(this.campusesMap.values()).filter((c) => c.isActive);
  }

  async getCampus(id: string): Promise<Campus | undefined> {
    return this.campusesMap.get(id);
  }

  async createPlace(data: Omit<Place, "id" | "createdAt">): Promise<Place> {
    const row: Place = { ...data, id: randomUUID(), createdAt: new Date() };
    this.placesMap.set(row.id, row);
    return row;
  }

  async listPlaces(campusId?: string): Promise<Place[]> {
    return Array.from(this.placesMap.values()).filter((p) => !campusId || p.campusId === campusId);
  }

  async searchNearbyPlaces(lat: number, lng: number, radiusKm: number): Promise<Array<Place & { distanceKm: number }>> {
    return Array.from(this.placesMap.values())
      .map((p) => ({ ...p, distanceKm: haversineDistance(lat, lng, p.lat, p.lng) }))
      .filter((p) => p.distanceKm <= radiusKm)
      .sort((a, b) => a.distanceKm - b.distanceKm);
  }

  async getOrCreateLedgerAccount(ownerUserId: string | null, accountType: string, currency = "INR"): Promise<LedgerAccount> {
    const existing = Array.from(this.ledgerAccountsMap.values()).find(
      (a) => a.ownerUserId === ownerUserId && a.accountType === accountType
    );
    if (existing) return existing;
    const created: LedgerAccount = {
      id: randomUUID(),
      ownerUserId,
      accountType,
      currency,
      balancePaise: 0,
      createdAt: new Date(),
    };
    this.ledgerAccountsMap.set(created.id, created);
    return created;
  }

  async postBalancedLedgerTransaction(params: {
    idempotencyKey: string;
    rideId?: string | null;
    orderId?: string | null;
    txType: string;
    description: string;
    entries: LedgerPostingEntry[];
  }): Promise<{ transaction: LedgerTransaction; entries: LedgerEntry[] }> {
    const existingTx = Array.from(this.ledgerTransactionsMap.values()).find(
      (t) => t.idempotencyKey === params.idempotencyKey
    );
    if (existingTx) {
      return {
        transaction: existingTx,
        entries: this.ledgerEntriesList.filter((e) => e.transactionId === existingTx.id),
      };
    }

    const totalDebits = params.entries.filter((e) => e.direction === "debit").reduce((s, e) => s + e.amountPaise, 0);
    const totalCredits = params.entries.filter((e) => e.direction === "credit").reduce((s, e) => s + e.amountPaise, 0);
    if (totalDebits <= 0 || totalDebits !== totalCredits) {
      throw new Error(`Unbalanced ledger transaction: debits=${totalDebits}, credits=${totalCredits}`);
    }

    const tx: LedgerTransaction = {
      id: randomUUID(),
      idempotencyKey: params.idempotencyKey,
      rideId: params.rideId ?? null,
      orderId: params.orderId ?? null,
      txType: params.txType,
      description: params.description,
      createdAt: new Date(),
    };
    this.ledgerTransactionsMap.set(tx.id, tx);

    const createdEntries: LedgerEntry[] = [];
    for (const entry of params.entries) {
      const ledgerEntry: LedgerEntry = {
        id: randomUUID(),
        transactionId: tx.id,
        accountId: entry.accountId,
        direction: entry.direction,
        amountPaise: entry.amountPaise,
        createdAt: new Date(),
      };
      this.ledgerEntriesList.push(ledgerEntry);
      createdEntries.push(ledgerEntry);

      const acct = this.ledgerAccountsMap.get(entry.accountId);
      if (acct) {
        const delta = entry.direction === "credit" ? entry.amountPaise : -entry.amountPaise;
        this.ledgerAccountsMap.set(acct.id, { ...acct, balancePaise: acct.balancePaise + delta });
      }
    }

    return { transaction: tx, entries: createdEntries };
  }

  async createPaymentOrder(data: Omit<PaymentOrder, "id" | "createdAt" | "updatedAt">): Promise<PaymentOrder> {
    const now = new Date();
    const row: PaymentOrder = { ...data, id: randomUUID(), createdAt: now, updatedAt: now };
    this.paymentOrdersMap.set(row.id, row);
    return row;
  }

  async getPaymentOrder(id: string): Promise<PaymentOrder | undefined> {
    return this.paymentOrdersMap.get(id);
  }

  async getPaymentOrderByProviderOrderId(providerOrderId: string): Promise<PaymentOrder | undefined> {
    return Array.from(this.paymentOrdersMap.values()).find((o) => o.providerOrderId === providerOrderId);
  }

  async getPaymentOrderByIdempotencyKey(idempotencyKey: string): Promise<PaymentOrder | undefined> {
    return Array.from(this.paymentOrdersMap.values()).find((o) => o.idempotencyKey === idempotencyKey);
  }

  async updatePaymentOrder(id: string, data: Partial<PaymentOrder>): Promise<PaymentOrder | undefined> {
    const existing = this.paymentOrdersMap.get(id);
    if (!existing) return undefined;
    const updated = { ...existing, ...data, updatedAt: new Date() };
    this.paymentOrdersMap.set(id, updated);
    return updated;
  }

  async createPaymentEvent(data: Omit<PaymentEvent, "id" | "createdAt">): Promise<PaymentEvent> {
    const row: PaymentEvent = { ...data, id: randomUUID(), createdAt: new Date() };
    this.paymentEventsMap.set(row.id, row);
    return row;
  }

  async getPaymentEventByProviderEventId(providerEventId: string): Promise<PaymentEvent | undefined> {
    return Array.from(this.paymentEventsMap.values()).find((e) => e.providerEventId === providerEventId);
  }

  async createRefund(data: Omit<Refund, "id" | "createdAt">): Promise<Refund> {
    const row: Refund = { ...data, id: randomUUID(), createdAt: new Date() };
    this.refundsMap.set(row.id, row);
    return row;
  }

  async listLedgerEntriesForOrder(orderId: string): Promise<LedgerEntry[]> {
    const txIds = new Set(
      Array.from(this.ledgerTransactionsMap.values())
        .filter((t) => t.orderId === orderId)
        .map((t) => t.id)
    );
    return this.ledgerEntriesList.filter((e) => txIds.has(e.transactionId));
  }

  async listLedgerAccountsSummary(): Promise<LedgerAccount[]> {
    return Array.from(this.ledgerAccountsMap.values());
  }

  async upsertUserConsent(data: {
    userId: string;
    purpose: string;
    status: "granted" | "withdrawn";
    policyVersion?: string;
    noticeVersion?: string;
  }): Promise<UserConsent> {
    const key = `${data.userId}:${data.purpose}`;
    const existing = this.consentsMap.get(key);
    const now = new Date();
    const row: UserConsent = {
      id: existing?.id || randomUUID(),
      userId: data.userId,
      purpose: data.purpose,
      status: data.status,
      policyVersion: data.policyVersion || existing?.policyVersion || "2026-12",
      noticeVersion: data.noticeVersion || existing?.noticeVersion || "dpdp-v1",
      consentedAt: data.status === "granted" ? now : existing?.consentedAt || now,
      withdrawnAt: data.status === "withdrawn" ? now : null,
    };
    this.consentsMap.set(key, row);
    return row;
  }

  async listUserConsents(userId: string): Promise<UserConsent[]> {
    return Array.from(this.consentsMap.values()).filter((c) => c.userId === userId);
  }

  async createDeletionRequest(data: {
    userId: string;
    reason?: string | null;
    status?: string;
    retentionSummary?: string | null;
  }): Promise<DeletionRequest> {
    const row: DeletionRequest = {
      id: randomUUID(),
      userId: data.userId,
      status: data.status || "pending",
      reason: data.reason ?? null,
      retentionSummary: data.retentionSummary ?? null,
      requestedAt: new Date(),
      completedAt: null,
    };
    this.deletionsMap.set(row.id, row);
    return row;
  }

  async listDeletionRequests(userId: string): Promise<DeletionRequest[]> {
    return Array.from(this.deletionsMap.values()).filter((d) => d.userId === userId);
  }

  async updateDeletionRequest(id: string, data: Partial<DeletionRequest>): Promise<DeletionRequest | undefined> {
    const existing = this.deletionsMap.get(id);
    if (!existing) return undefined;
    const updated = { ...existing, ...data };
    this.deletionsMap.set(id, updated);
    return updated;
  }
}

export const extendedStorage: IExtendedStorage = process.env.DATABASE_URL
  ? new ExtendedDatabaseStorage()
  : new ExtendedMemStorage();
