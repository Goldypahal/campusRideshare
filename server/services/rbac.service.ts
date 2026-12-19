import type { Response, NextFunction } from "express";
import type { AuthRequest } from "../routes/auth.routes";
import { UnauthorizedError, ForbiddenError } from "../errors";
import type { UserRole } from "@shared/schema";

export type Permission =
  | "rides:create"
  | "rides:book"
  | "rides:manage_own"
  | "messages:send"
  | "ratings:create"
  | "verification:submit"
  | "verification:review"
  | "safety:create_sos"
  | "safety:view_active"
  | "safety:manage_incident"
  | "safety:manage_rota"
  | "admin:assign_role"
  | "admin:assign_super_admin"
  | "admin:view_audit"
  | "admin:manage_campuses"
  | "payments:initiate"
  | "payments:refund"
  | "payments:reconcile";

const BASE_STUDENT_PERMISSIONS: Permission[] = [
  "rides:create",
  "rides:book",
  "rides:manage_own",
  "messages:send",
  "ratings:create",
  "verification:submit",
  "safety:create_sos",
  "payments:initiate",
];

export const ROLE_PERMISSIONS: Record<UserRole, ReadonlySet<Permission>> = {
  student: new Set<Permission>(BASE_STUDENT_PERMISSIONS),
  driver: new Set<Permission>(BASE_STUDENT_PERMISSIONS),
  moderator: new Set<Permission>([
    ...BASE_STUDENT_PERMISSIONS,
    "verification:review",
  ]),
  responder: new Set<Permission>([
    ...BASE_STUDENT_PERMISSIONS,
    "safety:view_active",
    "safety:manage_incident",
    "safety:manage_rota",
  ]),
  admin: new Set<Permission>([
    ...BASE_STUDENT_PERMISSIONS,
    "verification:review",
    "safety:view_active",
    "safety:manage_incident",
    "safety:manage_rota",
    "admin:assign_role",
    "admin:view_audit",
    "admin:manage_campuses",
    "payments:refund",
    "payments:reconcile",
  ]),
  super_admin: new Set<Permission>([
    ...BASE_STUDENT_PERMISSIONS,
    "verification:review",
    "safety:view_active",
    "safety:manage_incident",
    "safety:manage_rota",
    "admin:assign_role",
    "admin:assign_super_admin",
    "admin:view_audit",
    "admin:manage_campuses",
    "payments:refund",
    "payments:reconcile",
  ]),
};

export function normalizeRole(role?: string | null): UserRole {
  if (
    role === "student" ||
    role === "driver" ||
    role === "moderator" ||
    role === "responder" ||
    role === "admin" ||
    role === "super_admin"
  ) {
    return role;
  }
  return "student";
}

export function hasPermission(role: string | undefined | null, permission: Permission): boolean {
  const normalized = normalizeRole(role);
  return ROLE_PERMISSIONS[normalized].has(permission);
}

export function canAssignRole(actorRole: string | undefined | null, targetRole: UserRole): boolean {
  const normalized = normalizeRole(actorRole);
  if (!hasPermission(normalized, "admin:assign_role")) {
    return false;
  }
  if (targetRole === "super_admin") {
    return hasPermission(normalized, "admin:assign_super_admin");
  }
  return true;
}

export function requirePermission(permission: Permission) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new UnauthorizedError("Authentication required"));
    }
    const role = normalizeRole(req.user.role);
    if (!hasPermission(role, permission)) {
      return res.status(403).json({
        type: "urn:problem:forbidden",
        title: "Access Denied",
        status: 403,
        code: "FORBIDDEN_PERMISSION",
        detail: `Access denied: Missing required permission '${permission}' for role '${role}'`,
        message: `Access denied: Missing required permission '${permission}' for role '${role}'`,
      });
    }
    next();
  };
}
