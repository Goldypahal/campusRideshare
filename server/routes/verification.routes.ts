import { Router, type Response, type NextFunction } from "express";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import net from "node:net";
import { z } from "zod";
import { authenticateToken, type AuthRequest } from "./auth.routes";
import { requirePermission, hasPermission } from "../services/rbac.service";
import { storage } from "../storage";
import { extendedStorage } from "../extended-storage";
import { reviewVerificationSchema } from "@shared/schema";
import { env } from "../env";
import { ValidationError, NotFoundError, ForbiddenError } from "../errors";
import { emitStructuredLog } from "../services/logger.service";

const router = Router();

const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
]);

function matchesMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 4) return false;
  if (mimeType === "image/png") {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mimeType === "image/jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === "image/webp") {
    return buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP";
  }
  if (mimeType === "application/pdf") {
    return buf.subarray(0, 4).toString("ascii") === "%PDF";
  }
  return false;
}

const EICAR_SIGNATURE = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

function hasExecutableSignature(buf: Buffer): boolean {
  if (buf.length < 2) return false;
  // Windows PE / DOS MZ
  if (buf[0] === 0x4d && buf[1] === 0x5a) return true;
  // Linux ELF
  if (buf.length >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return true;
  // Mach-O 32/64-bit
  if (buf.length >= 4) {
    const magic = buf.readUInt32BE(0);
    if (
      magic === 0xfeedface ||
      magic === 0xfeedfacf ||
      magic === 0xcefaedfe ||
      magic === 0xcffaedfe
    ) {
      return true;
    }
  }
  // Script shebang
  if (buf[0] === 0x23 && buf[1] === 0x21) return true;
  return false;
}

export function scanWithClamAvTcp(
  buf: Buffer,
  host: string,
  port: number,
  timeoutMs = 10000
): Promise<{ status: "clean" | "flagged" | "scanner_unavailable"; detail?: string }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: { status: "clean" | "flagged" | "scanner_unavailable"; detail?: string }) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    const socket = net.createConnection({ host, port });
    const chunks: Buffer[] = [];

    socket.setTimeout(timeoutMs, () => {
      finish({ status: "scanner_unavailable", detail: `ClamAV TCP timeout after ${timeoutMs}ms` });
    });

    socket.on("error", (err) => {
      finish({ status: "scanner_unavailable", detail: `ClamAV TCP error: ${err.message}` });
    });

    socket.on("data", (data) => {
      chunks.push(data);
    });

    socket.on("end", () => {
      const response = Buffer.concat(chunks).toString("utf8").replace(/\0/g, "").trim();
      if (/:\s*OK$/i.test(response)) {
        finish({ status: "clean", detail: "ClamAV verified clean" });
      } else if (/FOUND$/i.test(response)) {
        finish({ status: "flagged", detail: `ClamAV detected malware: ${response}` });
      } else {
        finish({ status: "scanner_unavailable", detail: `Unexpected ClamAV response: ${response || "empty"}` });
      }
    });

    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      const CHUNK_SIZE = 64 * 1024;
      for (let offset = 0; offset < buf.length; offset += CHUNK_SIZE) {
        const slice = buf.subarray(offset, offset + CHUNK_SIZE);
        const lenBuf = Buffer.alloc(4);
        lenBuf.writeUInt32BE(slice.length, 0);
        socket.write(lenBuf);
        socket.write(slice);
      }
      const terminator = Buffer.alloc(4, 0);
      socket.write(terminator);
    });
  });
}

export async function scanDocumentBuffer(
  buf: Buffer
): Promise<{ status: "clean" | "flagged" | "scanner_unavailable"; detail?: string }> {
  // Always detect prohibited executable headers and EICAR test signature deterministically
  if (hasExecutableSignature(buf)) {
    return { status: "flagged", detail: "Executable binary signature rejected" };
  }
  if (buf.toString("latin1").includes(EICAR_SIGNATURE)) {
    return { status: "flagged", detail: "EICAR test signature detected" };
  }

  // Option A (recommended): Direct ClamAV TCP daemon (zINSTREAM)
  const clamHost = process.env.CLAMAV_HOST ?? env.CLAMAV_HOST;
  const clamPort = Number(process.env.CLAMAV_PORT ?? env.CLAMAV_PORT ?? 3310);
  const clamTimeout = Number(process.env.CLAMAV_TIMEOUT_MS ?? env.CLAMAV_TIMEOUT_MS ?? 10000);
  if (clamHost) {
    return scanWithClamAvTcp(buf, clamHost, clamPort, clamTimeout);
  }

  // Option B: HTTP malware scanner adapter webhook
  const webhookUrl = process.env.MALWARE_SCANNER_WEBHOOK_URL ?? env.MALWARE_SCANNER_WEBHOOK_URL;
  if (webhookUrl) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), clamTimeout);
      try {
        const res = await fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: new Uint8Array(buf),
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json().catch(() => ({}))) as { clean?: boolean; detail?: string };
          return data.clean
            ? { status: "clean", detail: "HTTP scanner verified clean" }
            : { status: "flagged", detail: data.detail || "HTTP scanner flagged file" };
        }
        return { status: "scanner_unavailable", detail: `HTTP scanner returned ${res.status}` };
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      return { status: "scanner_unavailable", detail: "External HTTP scanner request failed" };
    }
  }

  return { status: "scanner_unavailable", detail: "No external AV daemon configured; binary signature check ran" };
}

function shouldFailClosedOnUnavailable(): boolean {
  if (process.env.MALWARE_SCAN_FAIL_CLOSED === "true") return true;
  if (process.env.MALWARE_SCAN_FAIL_CLOSED === "false") return false;
  if (process.env.CLAMAV_HOST || env.CLAMAV_HOST) return true;
  if (process.env.MALWARE_SCANNER_WEBHOOK_URL || env.MALWARE_SCANNER_WEBHOOK_URL) return true;
  return env.MALWARE_SCAN_FAIL_CLOSED || env.NODE_ENV === "production";
}

function getSignedDownloadUrl(submissionId: string, actorId: string, ttlSeconds = 120): string {
  const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = crypto
    .createHmac("sha256", env.JWT_SECRET)
    .update(`${submissionId}:${actorId}:${expires}`)
    .digest("hex");
  return `/api/verification/documents/${submissionId}/download?expires=${expires}&uid=${encodeURIComponent(actorId)}&sig=${sig}`;
}

function verifyDownloadSignature(submissionId: string, uid: string, expires: number, sig: string): boolean {
  if (!uid || !sig || Number.isNaN(expires) || Date.now() / 1000 > expires) return false;
  const expected = crypto
    .createHmac("sha256", env.JWT_SECRET)
    .update(`${submissionId}:${uid}:${expires}`)
    .digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  } catch {
    return false;
  }
}

const submitDocumentSchema = z.object({
  tier: z.enum(["T2", "T3"]),
  documentType: z.enum(["student_id", "driver_license", "vehicle_rc"]),
  filename: z.string().min(1).max(150),
  mimeType: z.string().min(1),
  contentBase64: z.string().min(8),
  documentNumberMasked: z.string().max(32).optional(),
  documentExpiresAt: z.string().optional(),
});

// GET /api/verification/me
router.get("/me", authenticateToken, async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const user = await storage.getUser(req.user!.id);
    const submissions = await extendedStorage.listVerificationSubmissionsByUser(req.user!.id);

    const latestByTier = {
      T2: submissions.find((s) => s.tier === "T2") || null,
      T3: submissions.find((s) => s.tier === "T3") || null,
    };

    res.json({
      verificationTier: user?.verificationTier || "T1",
      emailVerified: Boolean(user?.isVerified),
      t2Status: latestByTier.T2?.status || "NOT_SUBMITTED",
      t3Status: latestByTier.T3?.status || "NOT_SUBMITTED",
      submissions: submissions.map((s) => ({
        ...s,
        storageKey: undefined,
      })),
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/verification/submit
router.post(
  "/submit",
  authenticateToken,
  requirePermission("verification:submit"),
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const payload = submitDocumentSchema.parse(req.body);
      if (!ALLOWED_MIME_TYPES.has(payload.mimeType)) {
        return next(new ValidationError("Unsupported file type. Allowed: PNG, JPEG, WEBP, PDF."));
      }

      if (payload.tier === "T2" && payload.documentType !== "student_id") {
        return next(new ValidationError("T2 verification requires documentType='student_id'"));
      }
      if (payload.tier === "T3" && !["driver_license", "vehicle_rc"].includes(payload.documentType)) {
        return next(new ValidationError("T3 verification requires driver_license or vehicle_rc"));
      }

      const rawBase64 = payload.contentBase64.replace(/^data:[^;]+;base64,/, "");
      const fileBuffer = Buffer.from(rawBase64, "base64");

      if (fileBuffer.length === 0 || fileBuffer.length > env.MAX_DOCUMENT_BYTES) {
        return next(
          new ValidationError(`Document size must be between 1 byte and ${env.MAX_DOCUMENT_BYTES} bytes`)
        );
      }

      if (!matchesMagicBytes(fileBuffer, payload.mimeType)) {
        return next(new ValidationError("File content signature does not match declared MIME type"));
      }

      const scan = await scanDocumentBuffer(fileBuffer);
      if (scan.status === "flagged") {
        await extendedStorage.createAuditEvent({
          actorId: req.user!.id,
          targetUserId: req.user!.id,
          eventType: "VERIFICATION_MALWARE_FLAGGED",
          resourceType: "verification_submission",
          details: { filename: payload.filename, detail: scan.detail },
          ipAddress: req.ip || null,
        });
        return next(new ValidationError("Uploaded document failed security/malware screening"));
      }
      if (scan.status === "scanner_unavailable" && shouldFailClosedOnUnavailable()) {
        await extendedStorage.createAuditEvent({
          actorId: req.user!.id,
          targetUserId: req.user!.id,
          eventType: "VERIFICATION_SCAN_UNAVAILABLE",
          resourceType: "verification_submission",
          details: { filename: payload.filename, detail: scan.detail },
          ipAddress: req.ip || null,
        });
        emitStructuredLog("WARN", "verification.scanner_unavailable_rejected", {
          userId: req.user!.id,
          filename: path.basename(payload.filename).slice(0, 150),
          detail: scan.detail,
        });
        res.status(503).json({
          error: {
            code: "MALWARE_SCANNER_UNAVAILABLE",
            message: "Malware scanning service is temporarily unavailable. Upload rejected (fail-closed policy).",
          },
          message: "Malware scanning service is temporarily unavailable. Upload rejected (fail-closed policy).",
        });
        return;
      }

      const storageDir = path.resolve(process.cwd(), env.UPLOAD_STORAGE_DIR);
      fs.mkdirSync(storageDir, { recursive: true });
      const safeKey = `${req.user!.id}_${payload.tier}_${crypto.randomUUID()}.bin`;
      const fullPath = path.join(storageDir, safeKey);
      fs.writeFileSync(fullPath, fileBuffer, { mode: 0o600 });

      const fileSha256 = crypto.createHash("sha256").update(fileBuffer).digest("hex");
      const docExpiry = payload.documentExpiresAt ? new Date(payload.documentExpiresAt) : null;
      const purgeAt = new Date(Date.now() + env.DOCUMENT_RETENTION_DAYS * 24 * 60 * 60 * 1000);

      const submission = await extendedStorage.createVerificationSubmission({
        userId: req.user!.id,
        tier: payload.tier,
        documentType: payload.documentType,
        status: "PENDING",
        storageKey: safeKey,
        originalFilename: path.basename(payload.filename).slice(0, 150),
        mimeType: payload.mimeType,
        fileSizeBytes: fileBuffer.length,
        fileSha256,
        malwareScanStatus: scan.status,
        documentNumberMasked: payload.documentNumberMasked ?? null,
        documentExpiresAt: docExpiry && !Number.isNaN(docExpiry.getTime()) ? docExpiry : null,
        retentionPurgeAt: purgeAt,
      });

      await extendedStorage.createAuditEvent({
        actorId: req.user!.id,
        targetUserId: req.user!.id,
        eventType: "VERIFICATION_SUBMITTED",
        resourceType: "verification_submission",
        resourceId: submission.id,
        details: { tier: submission.tier, documentType: submission.documentType, scanStatus: scan.status },
        ipAddress: req.ip || null,
      });

      res.status(201).json({
        ...submission,
        storageKey: undefined,
      });
    } catch (error) {
      next(error);
    }
  }
);

// GET /api/verification/queue (Moderator & Admin Queue)
router.get(
  "/queue",
  authenticateToken,
  requirePermission("verification:review"),
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const status = req.query.status ? String(req.query.status) : undefined;
      const queue = await extendedStorage.listVerificationQueue(status);
      const userIds = Array.from(new Set(queue.map((q) => q.userId)));
      const usersMap = await storage.getUsersByIds(userIds);

      const items = queue.map((item) => {
        const applicant = usersMap.get(item.userId);
        return {
          ...item,
          storageKey: undefined,
          signedDownloadUrl: getSignedDownloadUrl(item.id, req.user!.id),
          applicant: applicant
            ? {
                id: applicant.id,
                fullName: applicant.fullName,
                email: applicant.email,
                academicYear: applicant.academicYear,
                verificationTier: applicant.verificationTier,
              }
            : null,
        };
      });

      res.json({ items });
    } catch (error) {
      next(error);
    }
  }
);

// GET /api/verification/documents/:id/signed-url
router.get(
  "/documents/:id/signed-url",
  authenticateToken,
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const submission = await extendedStorage.getVerificationSubmission(req.params.id);
      if (!submission) return next(new NotFoundError("Verification submission not found"));

      if (shouldFailClosedOnUnavailable() && submission.malwareScanStatus !== "clean") {
        return next(new ForbiddenError("Document is quarantined and cannot be downloaded until malware scan passes"));
      }

      const isOwner = submission.userId === req.user!.id;
      const isReviewer = hasPermission(req.user!.role, "verification:review");
      if (!isOwner && !isReviewer) {
        return next(new ForbiddenError("Not authorized to access this verification document"));
      }

      const url = getSignedDownloadUrl(submission.id, req.user!.id, 120);
      res.json({ url, expiresInSeconds: 120 });
    } catch (error) {
      next(error);
    }
  }
);

// GET /api/verification/documents/:id/download (Strict HMAC-signed private download)
router.get(
  "/documents/:id/download",
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const uid = String(req.query.uid || "");
      const expires = parseInt(String(req.query.expires || "0"), 10);
      const sig = String(req.query.sig || "");

      if (!verifyDownloadSignature(req.params.id, uid, expires, sig)) {
        return next(new ForbiddenError("Invalid or expired signed document URL"));
      }

      const submission = await extendedStorage.getVerificationSubmission(req.params.id);
      if (!submission) return next(new NotFoundError("Verification submission not found"));

      if (shouldFailClosedOnUnavailable() && submission.malwareScanStatus !== "clean") {
        return next(new ForbiddenError("Document is quarantined and cannot be downloaded until malware scan passes"));
      }

      const actor = await storage.getUser(uid);
      if (!actor) return next(new ForbiddenError("Authorized actor not found"));
      const isOwner = submission.userId === actor.id;
      const isReviewer = hasPermission(actor.role, "verification:review");
      if (!isOwner && !isReviewer) {
        return next(new ForbiddenError("Access denied"));
      }

      const storageDir = path.resolve(process.cwd(), env.UPLOAD_STORAGE_DIR);
      const safeFilename = path.basename(submission.storageKey);
      const fullPath = path.join(storageDir, safeFilename);
      if (!fs.existsSync(fullPath)) {
        return next(new NotFoundError("Document file has been purged per retention policy or is missing"));
      }

      await extendedStorage.createAuditEvent({
        actorId: actor.id,
        targetUserId: submission.userId,
        eventType: "VERIFICATION_DOCUMENT_ACCESSED",
        resourceType: "verification_submission",
        resourceId: submission.id,
        ipAddress: req.ip || null,
      });

      res.setHeader("Content-Type", submission.mimeType);
      res.setHeader("Content-Disposition", `attachment; filename="${path.basename(submission.originalFilename)}"`);
      res.setHeader("Cache-Control", "no-store");
      res.sendFile(fullPath);
    } catch (error) {
      next(error);
    }
  }
);

// PATCH /api/verification/:id/review (Moderator Approval / Rejection)
router.patch(
  "/:id/review",
  authenticateToken,
  requirePermission("verification:review"),
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const submission = await extendedStorage.getVerificationSubmission(req.params.id);
      if (!submission) return next(new NotFoundError("Verification submission not found"));

      if (shouldFailClosedOnUnavailable() && submission.malwareScanStatus !== "clean") {
        return next(new ForbiddenError("Document is quarantined and cannot be downloaded until malware scan passes"));
      }

      const review = reviewVerificationSchema.parse(req.body);
      const purgeAt = new Date(Date.now() + env.DOCUMENT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
      const exp = review.documentExpiresAt ? new Date(review.documentExpiresAt) : submission.documentExpiresAt;

      const updated = await extendedStorage.updateVerificationSubmission(submission.id, {
        status: review.status,
        reviewNotes: review.reviewNotes ?? null,
        reviewerId: req.user!.id,
        reviewedAt: new Date(),
        retentionPurgeAt: purgeAt,
        documentExpiresAt: exp && !Number.isNaN(exp.getTime()) ? exp : null,
      });

      if (review.status === "APPROVED") {
        const applicant = await storage.getUser(submission.userId);
        if (applicant) {
          const currentTier = applicant.verificationTier || "T1";
          const nextTier =
            submission.tier === "T3" ? "T3" : currentTier === "T3" ? "T3" : "T2";
          const nextRole =
            submission.tier === "T3" && applicant.role === "student" ? "driver" : applicant.role;
          await storage.updateUser(applicant.id, {
            verificationTier: nextTier,
            role: nextRole,
            ageAssuranceStatus: "verified_document",
          });
        }
      }

      await extendedStorage.createAuditEvent({
        actorId: req.user!.id,
        targetUserId: submission.userId,
        eventType: "VERIFICATION_REVIEW",
        resourceType: "verification_submission",
        resourceId: submission.id,
        details: { tier: submission.tier, status: review.status, reviewNotes: review.reviewNotes },
        ipAddress: req.ip || null,
      });

      emitStructuredLog("INFO", "verification.reviewed", {
        submissionId: submission.id,
        status: review.status,
        tier: submission.tier,
      });

      res.json({ ...updated, storageKey: undefined });
    } catch (error) {
      next(error);
    }
  }
);

export default router;
