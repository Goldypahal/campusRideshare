import { Router, type Response, type NextFunction } from "express";
import bcrypt from "bcrypt";
import { authenticateToken, type AuthRequest, REFRESH_COOKIE_NAME, CSRF_COOKIE_NAME } from "./auth.routes";
import { consentUpdateSchema, accountDeletionSchema } from "@shared/schema";
import { storage } from "../storage";
import { extendedStorage } from "../extended-storage";
import { UnauthorizedError, NotFoundError } from "../errors";
import { emitStructuredLog } from "../services/logger.service";

const router = Router();

// GET /api/privacy/consents
router.get("/consents", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const consents = await extendedStorage.listUserConsents(req.user!.id);
    res.json({ consents });
  } catch (error) {
    next(error);
  }
});

// POST /api/privacy/consents (Grant or withdraw DPDP consent)
router.post("/consents", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const payload = consentUpdateSchema.parse(req.body);
    const consent = await extendedStorage.upsertUserConsent({
      userId: req.user!.id,
      purpose: payload.purpose,
      status: payload.status,
      policyVersion: payload.policyVersion,
      noticeVersion: payload.noticeVersion,
    });

    await extendedStorage.createAuditEvent({
      actorId: req.user!.id,
      targetUserId: req.user!.id,
      eventType: payload.status === "withdrawn" ? "DPDP_CONSENT_WITHDRAWN" : "DPDP_CONSENT_GRANTED",
      resourceType: "user_consent",
      resourceId: consent.id,
      details: { purpose: payload.purpose, policyVersion: consent.policyVersion },
      ipAddress: req.ip || null,
    });

    res.json({ consent });
  } catch (error) {
    next(error);
  }
});

// GET /api/privacy/deletion-status
router.get("/deletion-status", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const requests = await extendedStorage.listDeletionRequests(req.user!.id);
    res.json({ deletionRequests: requests });
  } catch (error) {
    next(error);
  }
});

// POST /api/privacy/delete-account (Re-authenticated erasure + statutory financial/safety retention)
router.post("/delete-account", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const payload = accountDeletionSchema.parse(req.body);
    const user = await storage.getUser(req.user!.id);
    if (!user) return next(new NotFoundError("User not found"));

    const passwordValid = await bcrypt.compare(payload.password, user.password);
    if (!passwordValid) {
      return next(new UnauthorizedError("Password confirmation failed; account deletion aborted."));
    }

    const retentionSummary =
      "Personal profile identifiers anonymized; financial ledger entries and safety incident records retained per statutory/DPDP legal exceptions.";

    const deletionReq = await extendedStorage.createDeletionRequest({
      userId: user.id,
      reason: payload.reason ?? null,
      status: "in_progress",
      retentionSummary,
    });

    // Revoke all active refresh sessions immediately
    const revokedSessions = await extendedStorage.revokeAllUserSessions(user.id, "account_deletion");

    // Anonymize personal identifiers while preserving referential integrity for rides/ledger/safety
    const anonymizedEmail = `deleted_${user.id}@anonymized.invalid`;
    await storage.updateUser(user.id, {
      email: anonymizedEmail,
      fullName: "Deleted User",
      phoneNumber: null,
      emergencyContactName: null,
      emergencyContactPhone: null,
      dateOfBirth: null,
      homeAirport: null,
      housingZone: null,
      deletedAt: new Date(),
      anonymizedAt: new Date(),
      isVerified: false,
    });

    const completedReq = await extendedStorage.updateDeletionRequest(deletionReq.id, {
      status: "completed",
      completedAt: new Date(),
    });

    await extendedStorage.createAuditEvent({
      actorId: user.id,
      targetUserId: user.id,
      eventType: "ACCOUNT_DELETED_ANONYMIZED",
      resourceType: "user",
      resourceId: user.id,
      details: { revokedSessions, deletionRequestId: deletionReq.id },
      ipAddress: req.ip || null,
    });

    emitStructuredLog("INFO", "privacy.account_deleted", {
      userId: user.id,
      revokedSessions,
    });

    res.clearCookie(REFRESH_COOKIE_NAME, { path: "/" });
    res.clearCookie(CSRF_COOKIE_NAME, { path: "/" });

    res.json({
      success: true,
      deletionRequest: completedReq,
      revokedSessions,
      retentionSummary,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
