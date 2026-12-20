import { Router, type Request, type Response, type NextFunction } from "express";
import { storage } from "../storage";
import { extendedStorage } from "../extended-storage";
import {
  insertUserSchema,
  loginSchema,
  updateProfileSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  calculateAgeYears,
} from "@shared/schema";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { env } from "../env";
import { emailService, generateVerificationToken, hashToken } from "../services/email.service";
import { redisService } from "../services/redis.service";
import { emitStructuredLog } from "../services/logger.service";
import { normalizeRole } from "../services/rbac.service";
import { ValidationError, UnauthorizedError, ForbiddenError, NotFoundError } from "../errors";
import { randomBytes, randomUUID } from "node:crypto";

const router = Router();
const JWT_SECRET = env.JWT_SECRET;
export const REFRESH_COOKIE_NAME = "campusride_refresh";
export const CSRF_COOKIE_NAME = "campusride_csrf";

export interface AuthRequest extends Request {
  user?: {
    id: string;
    email: string;
    role?: string;
    isVerified?: boolean;
    verificationTier?: string;
    isAdult?: boolean;
    sessionId?: string;
  };
}

export interface AccessTokenPayload {
  id: string;
  email: string;
  role: string;
  sid?: string;
  tokenType?: "access";
}

export function signAccessToken(payload: {
  id: string;
  email: string;
  role?: string | null;
  sid?: string;
}): string {
  return jwt.sign(
    {
      id: payload.id,
      email: payload.email,
      role: normalizeRole(payload.role),
      sid: payload.sid,
      tokenType: "access",
    },
    JWT_SECRET,
    {
      expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      subject: payload.id,
    }
  );
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, JWT_SECRET, {
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
  }) as AccessTokenPayload;
  if (!decoded || !decoded.id) {
    throw new Error("Invalid access token payload");
  }
  return decoded;
}

function getCookieOptions(httpOnly: boolean, maxAgeMs: number) {
  return {
    httpOnly,
    secure: env.NODE_ENV === "production" && env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAME_SITE,
    path: "/",
    maxAge: maxAgeMs,
  };
}

function setSessionCookies(res: Response, rawRefreshToken: string, csrfToken: string) {
  const ttlMs = env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;
  res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, getCookieOptions(true, ttlMs));
  res.cookie(CSRF_COOKIE_NAME, csrfToken, getCookieOptions(false, ttlMs));
}

function clearSessionCookies(res: Response) {
  res.clearCookie(REFRESH_COOKIE_NAME, { path: "/" });
  res.clearCookie(CSRF_COOKIE_NAME, { path: "/" });
}

async function issueSessionAndTokens(
  req: Request,
  res: Response,
  user: { id: string; email: string; role?: string | null },
  tokenFamilyId: string = randomUUID()
): Promise<{ accessToken: string; refreshToken: string; sessionId: string; csrfToken: string }> {
  const rawRefreshToken = randomBytes(48).toString("hex");
  const refreshTokenHash = hashToken(rawRefreshToken);
  const csrfToken = randomBytes(24).toString("hex");
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

  const session = await extendedStorage.createSession({
    userId: user.id,
    refreshTokenHash,
    tokenFamilyId,
    deviceInfo: String(req.headers["user-agent"] || "unknown").slice(0, 200),
    ipAddress: req.ip || req.socket.remoteAddress || null,
    expiresAt,
  });

  const accessToken = signAccessToken({
    id: user.id,
    email: user.email,
    role: user.role,
    sid: session.id,
  });

  setSessionCookies(res, rawRefreshToken, csrfToken);
  return { accessToken, refreshToken: rawRefreshToken, sessionId: session.id, csrfToken };
}

// -------------------- Redis-Backed Distributed Rate Limiter --------------------
export const authRateLimiter = async (req: Request, res: Response, next: NextFunction) => {
  const ip = req.ip || req.socket.remoteAddress || "global";
  const result = await redisService.consumeRateLimit("auth", ip, 25, 15 * 60 * 1000);
  res.setHeader("X-RateLimit-Remaining", String(result.remaining));
  if (!result.allowed) {
    return res.status(429).json({
      type: "urn:problem:rate-limited",
      title: "Too Many Requests",
      status: 429,
      detail: "Too many authentication attempts. Please try again in 15 minutes.",
      message: "Too many authentication attempts. Please try again in 15 minutes.",
    });
  }
  next();
};

// -------------------- JWT Middleware --------------------
export const authenticateToken = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers["authorization"];
  const token = authHeader && authHeader.split(" ")[1];

  if (!token) {
    return next(new UnauthorizedError("Access token required"));
  }

  try {
    const decoded = verifyAccessToken(token);
    const user = await storage.getUser(decoded.id);
    if (!user || user.deletedAt) {
      return next(new UnauthorizedError("Invalid token or account deactivated"));
    }

    if (decoded.sid) {
      const session = await extendedStorage.getSessionById(decoded.sid);
      if (session && session.revokedAt) {
        return next(new UnauthorizedError("Session has been revoked"));
      }
    }

    req.user = {
      id: user.id,
      email: user.email,
      role: normalizeRole(user.role || decoded.role),
      isVerified: user.isVerified || false,
      verificationTier: user.verificationTier || "T1",
      isAdult: user.isAdult ?? true,
      sessionId: decoded.sid,
    };
    next();
  } catch {
    return next(new UnauthorizedError("Invalid or expired token"));
  }
};

// -------------------- Institutional Email & Age Gatekeeper --------------------
export const requireVerified = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.user) {
    return next(new UnauthorizedError("Authentication required"));
  }

  const user = await storage.getUser(req.user.id);
  if (!user || !user.isVerified) {
    return res.status(403).json({
      type: "urn:problem:forbidden",
      title: "Institutional Email Verification Required",
      status: 403,
      code: "EMAIL_VERIFICATION_REQUIRED",
      detail: "Institutional email verification required to perform this action. Please verify your email first.",
      message: "Institutional email verification required to perform this action. Please verify your email first.",
    });
  }

  if (user.isAdult === false) {
    return res.status(403).json({
      type: "urn:problem:forbidden",
      title: "Age Eligibility Restricted",
      status: 403,
      code: "AGE_RESTRICTED",
      detail: `Platform ride offers and bookings require users to be at least ${env.MIN_ELIGIBLE_AGE} years old.`,
      message: `Platform ride offers and bookings require users to be at least ${env.MIN_ELIGIBLE_AGE} years old.`,
    });
  }

  next();
};

// -------------------- Role Authorization Middleware --------------------
export const requireRole = (allowedRoles: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new UnauthorizedError("Authentication required"));
    }
    const role = normalizeRole(req.user.role);
    if (!allowedRoles.includes(role)) {
      return res.status(403).json({
        type: "urn:problem:forbidden",
        title: "Access Denied",
        status: 403,
        code: "FORBIDDEN_ROLE",
        detail: `Access denied: Requires one of [${allowedRoles.join(", ")}] roles. Current role: ${role}`,
        message: `Access denied: Requires one of [${allowedRoles.join(", ")}] roles. Current role: ${role}`,
      });
    }
    next();
  };
};

// POST /api/auth/register
router.post("/register", authRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userData = insertUserSchema.parse(req.body);

    const existingUser = await storage.getUserByEmail(userData.email);
    if (existingUser) {
      return res.status(400).json({
        type: "urn:problem:conflict",
        title: "Conflict",
        status: 400,
        detail: "User already exists with this email",
        message: "User already exists with this email",
      });
    }

    let isAdult = true;
    let ageAssuranceStatus = "self_declared";
    if (userData.dateOfBirth) {
      const age = calculateAgeYears(userData.dateOfBirth);
      if (age !== null && age < env.MIN_ELIGIBLE_AGE) {
        isAdult = false;
        ageAssuranceStatus = "restricted_minor";
      }
    }

    const hashedPassword = await bcrypt.hash(userData.password, 10);
    // Role is strictly forced to "student" on public registration (Finding 1)
    const user = await storage.createUser({
      ...userData,
      password: hashedPassword,
      ...(isAdult ? {} : { isAdult, ageAssuranceStatus }),
    } as any);

    if (!isAdult) {
      await storage.updateUser(user.id, { isAdult: false, ageAssuranceStatus: "restricted_minor" });
    }

    // Record initial DPDP core consent when user agrees
    await extendedStorage.upsertUserConsent({
      userId: user.id,
      purpose: "core_rideshare",
      status: "granted",
      policyVersion: "2026-12",
      noticeVersion: "dpdp-v1",
    });

    const { rawToken, tokenHash, expiresAt } = generateVerificationToken(30);

    await storage.createVerificationToken({
      userId: user.id,
      token: tokenHash,
      type: "email_verification",
      expiresAt,
    });

    await emailService.sendVerificationEmail(user.email, rawToken);

    const sessionBundle = await issueSessionAndTokens(req, res, {
      id: user.id,
      email: user.email,
      role: "student",
    });

    const isMobileClient = req.headers["x-client-type"] === "mobile";
    res.status(201).json({
      user: { ...user, isAdult, ageAssuranceStatus, role: "student", password: undefined },
      token: sessionBundle.accessToken,
      expiresInSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
      csrfToken: sessionBundle.csrfToken,
      ...(isMobileClient ? { refreshToken: sessionBundle.refreshToken } : {}),
      verification: {
        sent: true,
        expiresAt,
        message: "Account registered. Verification link has been dispatched to your institutional email.",
      },
    });
  } catch (error: any) {
    next(error);
  }
});

// POST /api/auth/verify-email
router.post("/verify-email", authRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { token } = req.body;
    if (!token || typeof token !== "string") {
      return next(new ValidationError("Verification token is required"));
    }

    const hashed = hashToken(token);
    const record = await storage.getVerificationToken(hashed);

    if (!record || record.type !== "email_verification") {
      return res.status(400).json({
        type: "urn:problem:validation-error",
        title: "Invalid Token",
        status: 400,
        detail: "Invalid verification token",
        message: "Invalid verification token",
      });
    }

    if (record.usedAt) {
      return res.status(400).json({
        type: "urn:problem:conflict",
        title: "Token Already Used",
        status: 400,
        detail: "This verification token has already been used",
        message: "This verification token has already been used",
      });
    }

    if (new Date() > new Date(record.expiresAt)) {
      return res.status(400).json({
        type: "urn:problem:validation-error",
        title: "Token Expired",
        status: 400,
        detail: "Verification token has expired. Please request a new one.",
        message: "Verification token has expired. Please request a new one.",
      });
    }

    await storage.markTokenUsed(record.id);
    const updatedUser = await storage.updateUser(record.userId, { isVerified: true });

    res.json({
      success: true,
      message: "University email successfully verified!",
      user: updatedUser ? { ...updatedUser, password: undefined } : null,
    });
  } catch (error: any) {
    next(error);
  }
});

// POST /api/auth/resend-verification
router.post("/resend-verification", authRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email } = req.body;
    if (!email) return next(new ValidationError("Email is required"));

    const user = await storage.getUserByEmail(email);
    if (!user) {
      return res.json({ success: true, message: "If an account exists, a verification link has been dispatched." });
    }

    if (user.isVerified) {
      return res.status(400).json({
        type: "urn:problem:validation-error",
        title: "Already Verified",
        status: 400,
        detail: "Account is already verified",
        message: "Account is already verified",
      });
    }

    const { rawToken, tokenHash, expiresAt } = generateVerificationToken(30);

    await storage.createVerificationToken({
      userId: user.id,
      token: tokenHash,
      type: "email_verification",
      expiresAt,
    });

    await emailService.sendVerificationEmail(user.email, rawToken);

    res.json({
      success: true,
      message: "A new verification link has been dispatched to your institutional email.",
    });
  } catch (error: any) {
    next(error);
  }
});

// POST /api/auth/login
router.post("/login", authRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email, password } = loginSchema.parse(req.body);

    const user = await storage.getUserByEmail(email);
    if (!user || user.deletedAt) {
      return res.status(400).json({
        type: "urn:problem:validation-error",
        title: "Invalid Credentials",
        status: 400,
        detail: "Invalid email or password",
        message: "Invalid email or password",
      });
    }

    const validPassword = await bcrypt.compare(password, user.password);
    if (!validPassword) {
      return res.status(400).json({
        type: "urn:problem:validation-error",
        title: "Invalid Credentials",
        status: 400,
        detail: "Invalid email or password",
        message: "Invalid email or password",
      });
    }

    const sessionBundle = await issueSessionAndTokens(req, res, {
      id: user.id,
      email: user.email,
      role: user.role || "student",
    });

    const isMobileClient = req.headers["x-client-type"] === "mobile";
    res.json({
      user: { ...user, password: undefined },
      token: sessionBundle.accessToken,
      expiresInSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
      csrfToken: sessionBundle.csrfToken,
      ...(isMobileClient ? { refreshToken: sessionBundle.refreshToken } : {}),
    });
  } catch (error: any) {
    next(error);
  }
});

// POST /api/auth/refresh (Rotating Refresh Cookie + Reuse Detection + CSRF Check)
router.post("/refresh", authRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const cookieRefresh = (req as any).cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    const cookieCsrf = (req as any).cookies?.[CSRF_COOKIE_NAME] as string | undefined;
    const headerCsrf = req.headers["x-csrf-token"] as string | undefined;
    const requestedWith = req.headers["x-requested-with"] as string | undefined;

    // CSRF defense: when cookie-based refresh is used, require matching CSRF header OR double-submit header
    if (cookieRefresh) {
      const hasValidCsrf =
        (cookieCsrf && headerCsrf && cookieCsrf === headerCsrf) ||
        requestedWith === "CampusRideSPA";
      if (!hasValidCsrf) {
        return next(new ForbiddenError("CSRF validation failed for session refresh", "CSRF_FAILED"));
      }
    }

    const rawRefresh = cookieRefresh || (typeof req.body?.refreshToken === "string" ? req.body.refreshToken : undefined);
    if (!rawRefresh) {
      return next(new UnauthorizedError("Refresh token missing"));
    }

    const hashed = hashToken(rawRefresh);
    const session = await extendedStorage.getSessionByRefreshHash(hashed);

    if (!session) {
      clearSessionCookies(res);
      return next(new UnauthorizedError("Invalid refresh session"));
    }

    // Refresh-token reuse detection: revoked token presented -> revoke entire family
    if (session.revokedAt) {
      const revokedCount = await extendedStorage.revokeSessionFamily(
        session.tokenFamilyId,
        "refresh_token_reuse_detected"
      );
      await extendedStorage.createAuditEvent({
        actorId: session.userId,
        targetUserId: session.userId,
        eventType: "SESSION_REUSE_REVOKED",
        resourceType: "session_family",
        resourceId: session.tokenFamilyId,
        details: { revokedCount, detectedSessionId: session.id },
        ipAddress: req.ip || null,
      });
      emitStructuredLog("WARN", "auth.refresh_token_reuse_detected", {
        userId: session.userId,
        familyId: session.tokenFamilyId,
        revokedCount,
      });
      clearSessionCookies(res);
      return res.status(401).json({
        type: "urn:problem:unauthorized",
        title: "Session Compromised",
        status: 401,
        code: "REFRESH_TOKEN_REUSED",
        detail: "Refresh token reuse detected. All sessions in this family have been revoked.",
        message: "Refresh token reuse detected. Please log in again.",
      });
    }

    if (new Date() > new Date(session.expiresAt)) {
      await extendedStorage.updateSession(session.id, {
        revokedAt: new Date(),
        revokedReason: "expired",
      });
      clearSessionCookies(res);
      return next(new UnauthorizedError("Refresh session expired"));
    }

    const user = await storage.getUser(session.userId);
    if (!user || user.deletedAt) {
      await extendedStorage.updateSession(session.id, {
        revokedAt: new Date(),
        revokedReason: "user_unavailable",
      });
      clearSessionCookies(res);
      return next(new UnauthorizedError("User account no longer active"));
    }

    // Rotate: revoke old token and issue new token within same family
    await extendedStorage.updateSession(session.id, {
      revokedAt: new Date(),
      revokedReason: "rotated",
      lastUsedAt: new Date(),
    });

    const nextBundle = await issueSessionAndTokens(
      req,
      res,
      { id: user.id, email: user.email, role: user.role },
      session.tokenFamilyId
    );

    const isMobileClient = req.headers["x-client-type"] === "mobile";
    res.json({
      user: { ...user, password: undefined },
      token: nextBundle.accessToken,
      expiresInSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
      csrfToken: nextBundle.csrfToken,
      ...(isMobileClient ? { refreshToken: nextBundle.refreshToken } : {}),
    });
  } catch (error: any) {
    next(error);
  }
});

// POST /api/auth/logout
router.post("/logout", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const cookieRefresh = (req as any).cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    const rawRefresh = cookieRefresh || (typeof req.body?.refreshToken === "string" ? req.body.refreshToken : undefined);

    if (rawRefresh) {
      const session = await extendedStorage.getSessionByRefreshHash(hashToken(rawRefresh));
      if (session && !session.revokedAt) {
        await extendedStorage.updateSession(session.id, {
          revokedAt: new Date(),
          revokedReason: "user_logout",
        });
      }
    }

    clearSessionCookies(res);
    res.json({ success: true, message: "Signed out successfully" });
  } catch (error) {
    next(error);
  }
});

// POST /api/auth/logout-all
router.post("/logout-all", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const revokedCount = await extendedStorage.revokeAllUserSessions(req.user!.id, "logout_all_devices");
    await extendedStorage.createAuditEvent({
      actorId: req.user!.id,
      targetUserId: req.user!.id,
      eventType: "SESSION_LOGOUT_ALL",
      resourceType: "user",
      resourceId: req.user!.id,
      details: { revokedCount },
      ipAddress: req.ip || null,
    });
    clearSessionCookies(res);
    res.json({ success: true, revokedSessions: revokedCount });
  } catch (error) {
    next(error);
  }
});

// GET /api/auth/sessions
router.get("/sessions", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const rows = await extendedStorage.listUserSessions(req.user!.id);
    const sanitized = rows.map((s) => ({
      id: s.id,
      deviceInfo: s.deviceInfo,
      createdAt: s.createdAt,
      lastUsedAt: s.lastUsedAt,
      expiresAt: s.expiresAt,
      isCurrent: s.id === req.user!.sessionId,
    }));
    res.json({ sessions: sanitized });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/auth/sessions/:id
router.delete("/sessions/:id", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const session = await extendedStorage.getSessionById(req.params.id);
    if (!session || session.userId !== req.user!.id) {
      return next(new NotFoundError("Session not found"));
    }
    await extendedStorage.updateSession(session.id, {
      revokedAt: new Date(),
      revokedReason: "revoked_by_user",
    });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

// POST /api/auth/forgot-password (Enumeration-safe, hashed single-use token, 15m TTL)
router.post("/forgot-password", authRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email } = forgotPasswordSchema.parse(req.body);
    const user = await storage.getUserByEmail(email);

    if (user && !user.deletedAt) {
      const { rawToken, tokenHash, expiresAt } = generateVerificationToken(15);
      await storage.createVerificationToken({
        userId: user.id,
        token: tokenHash,
        type: "password_reset",
        expiresAt,
      });
      await emailService.sendPasswordResetEmail(user.email, rawToken);
    }

    res.json({
      success: true,
      message: "If an account exists with that institutional email, password reset instructions have been sent.",
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/auth/reset-password
router.post("/reset-password", authRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { token, newPassword } = resetPasswordSchema.parse(req.body);
    const hashed = hashToken(token);
    const record = await storage.getVerificationToken(hashed);

    if (!record || record.type !== "password_reset") {
      return next(new ValidationError("Invalid or expired password reset token"));
    }
    if (record.usedAt) {
      return next(new ValidationError("This password reset token has already been used"));
    }
    if (new Date() > new Date(record.expiresAt)) {
      return next(new ValidationError("Password reset token has expired"));
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await storage.markTokenUsed(record.id);
    await storage.updateUser(record.userId, { password: passwordHash });
    const revokedCount = await extendedStorage.revokeAllUserSessions(record.userId, "password_reset");

    await extendedStorage.createAuditEvent({
      actorId: record.userId,
      targetUserId: record.userId,
      eventType: "PASSWORD_RESET",
      resourceType: "user",
      resourceId: record.userId,
      details: { revokedSessions: revokedCount },
      ipAddress: req.ip || null,
    });

    clearSessionCookies(res);
    res.json({
      success: true,
      message: "Password updated successfully. Please sign in with your new password.",
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/auth/me
router.get("/me", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const user = await storage.getUser(req.user!.id);
    if (!user) return next(new NotFoundError("User not found"));

    res.json({ ...user, password: undefined });
  } catch (error: any) {
    next(error);
  }
});

// PUT & PATCH /api/auth/profile and /api/users/me
async function handleProfileUpdate(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const updateData = updateProfileSchema.parse(req.body);
    let ageUpdates: Record<string, unknown> = {};
    if (updateData.dateOfBirth) {
      const age = calculateAgeYears(updateData.dateOfBirth);
      if (age !== null) {
        ageUpdates = {
          dateOfBirth: updateData.dateOfBirth,
          isAdult: age >= env.MIN_ELIGIBLE_AGE,
          ageAssuranceStatus: age >= env.MIN_ELIGIBLE_AGE ? "self_declared" : "restricted_minor",
        };
      }
    }

    const updatedUser = await storage.updateUser(req.user!.id, {
      ...(updateData.fullName ? { fullName: updateData.fullName } : {}),
      ...(updateData.academicYear ? { academicYear: updateData.academicYear } : {}),
      ...(updateData.major ? { major: updateData.major } : {}),
      ...(updateData.homeAirport !== undefined ? { homeAirport: updateData.homeAirport || null } : {}),
      ...(updateData.housingZone !== undefined ? { housingZone: updateData.housingZone || null } : {}),
      ...(updateData.phoneNumber !== undefined ? { phoneNumber: updateData.phoneNumber || null } : {}),
      ...(updateData.emergencyContactName !== undefined ? { emergencyContactName: updateData.emergencyContactName || null } : {}),
      ...(updateData.emergencyContactPhone !== undefined ? { emergencyContactPhone: updateData.emergencyContactPhone || null } : {}),
      ...ageUpdates,
    });

    if (!updatedUser) return next(new NotFoundError("User not found"));

    res.json({ ...updatedUser, password: undefined });
  } catch (error: any) {
    next(error);
  }
}

router.put("/profile", authenticateToken, handleProfileUpdate);
router.put("/me", authenticateToken, handleProfileUpdate);
router.patch("/me", authenticateToken, handleProfileUpdate);

// POST /api/auth/ws-ticket (Redis-backed single-use WebSocket ticket)
export async function validateWsTicket(ticket: string): Promise<string | null> {
  return redisService.consumeWsTicket(ticket);
}

router.post("/ws-ticket", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const ticket = await redisService.issueWsTicket(req.user!.id, 30);
    res.json({ ticket, expiresInSeconds: 30 });
  } catch (error) {
    next(error);
  }
});

export default router;
