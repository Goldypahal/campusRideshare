import { Router, type Response, type NextFunction } from "express";
import { storage } from "../storage";
import { extendedStorage } from "../extended-storage";
import { updateUserRoleSchema } from "@shared/schema";
import { authenticateToken, type AuthRequest } from "./auth.routes";
import { canAssignRole, requirePermission } from "../services/rbac.service";
import { emitStructuredLog } from "../services/logger.service";
import { NotFoundError, ForbiddenError } from "../errors";

const router = Router();

// POST /api/admin/users/:id/roles (Audited Role Assignment with RBAC hierarchy enforcement)
router.post(
  "/users/:id/roles",
  authenticateToken,
  requirePermission("admin:assign_role"),
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const targetUserId = req.params.id;
      const { role, reason } = updateUserRoleSchema.parse(req.body);

      if (!canAssignRole(req.user!.role, role)) {
        return next(new ForbiddenError(`Role '${req.user!.role}' is not authorized to assign '${role}'`, "FORBIDDEN_ROLE_ELEVATION"));
      }

      const targetUser = await storage.getUser(targetUserId);
      if (!targetUser) {
        return next(new NotFoundError("Target user not found"));
      }

      const previousRole = targetUser.role || "student";
      const updatedUser = await storage.updateUser(targetUserId, { role });

      const details = { previousRole, newRole: role, reason };
      const auditEvent = await extendedStorage.createAuditEvent({
        actorId: req.user!.id,
        targetUserId,
        eventType: "ROLE_CHANGE",
        resourceType: "user",
        resourceId: targetUserId,
        details,
        ipAddress: req.ip || null,
      });

      // Also persist to ride_events for backward telemetry continuity
      storage
        .createRideEvent({
          eventType: "ROLE_CHANGE",
          userId: req.user!.id,
          rideId: null,
          metadata: JSON.stringify({ id: auditEvent.id, targetUserId, performedBy: req.user!.id, details }),
        })
        .catch((err) => emitStructuredLog("ERROR", "audit.ride_event_persist_failed", { error: err?.message }));

      emitStructuredLog("INFO", "admin.role_changed", {
        auditLogId: auditEvent.id,
        targetUserId,
        previousRole,
        newRole: role,
        actorId: req.user!.id,
      });

      res.json({
        success: true,
        message: `Role successfully updated to ${role}`,
        user: updatedUser ? { ...updatedUser, password: undefined } : null,
        auditLogId: auditEvent.id,
      });
    } catch (error) {
      next(error);
    }
  }
);

// GET /api/admin/audit-logs (Persistent paginated & filterable audit trail)
router.get(
  "/audit-logs",
  authenticateToken,
  requirePermission("admin:view_audit"),
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const page = req.query.page ? parseInt(String(req.query.page), 10) : 1;
      const limit = req.query.limit ? parseInt(String(req.query.limit), 10) : 25;
      const eventType = req.query.eventType ? String(req.query.eventType) : undefined;
      const actorId = req.query.actorId ? String(req.query.actorId) : undefined;
      const targetUserId = req.query.targetUserId ? String(req.query.targetUserId) : undefined;
      const from = req.query.from ? new Date(String(req.query.from)) : undefined;
      const to = req.query.to ? new Date(String(req.query.to)) : undefined;

      const result = await extendedStorage.queryAuditEvents({
        eventType,
        actorId,
        targetUserId,
        from: from && !Number.isNaN(from.getTime()) ? from : undefined,
        to: to && !Number.isNaN(to.getTime()) ? to : undefined,
        page,
        limit,
      });

      // Include legacy-compatible fields on auditLogs items
      const auditLogs = result.items.map((ev) => {
        let parsedDetails: Record<string, unknown> = {};
        if (ev.details) {
          try {
            parsedDetails = JSON.parse(ev.details);
          } catch {
            parsedDetails = { raw: ev.details };
          }
        }
        return {
          id: ev.id,
          action: ev.eventType,
          eventType: ev.eventType,
          actorId: ev.actorId,
          performedBy: ev.actorId,
          targetUserId: ev.targetUserId,
          resourceType: ev.resourceType,
          resourceId: ev.resourceId,
          details: parsedDetails,
          timestamp: ev.createdAt,
          createdAt: ev.createdAt,
        };
      });

      res.json({
        auditLogs,
        total: result.total,
        page: result.page,
        limit: result.limit,
      });
    } catch (error) {
      next(error);
    }
  }
);

export default router;
