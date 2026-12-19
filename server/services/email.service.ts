import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { env } from "../env";
import { emitStructuredLog } from "./logger.service";

export interface SentEmail {
  to: string;
  subject: string;
  template: string;
  rawToken?: string;
  delivered: boolean;
  provider: "resend" | "dev_console" | "unconfigured";
  providerMessageId?: string;
  sentAt: Date;
}

export interface EmailSendResult {
  delivered: boolean;
  provider: "resend" | "dev_console" | "unconfigured";
  providerMessageId?: string;
  error?: string;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

class EmailService {
  private sentEmails: SentEmail[] = [];

  private recordEmail(entry: SentEmail) {
    this.sentEmails.push(entry);
    if (this.sentEmails.length > 200) {
      this.sentEmails.shift();
    }

    // Optional E2E sink file (explicitly configured only in test harnesses, never production stdout)
    const sinkFile = process.env.E2E_EMAIL_SINK_FILE;
    if (sinkFile) {
      try {
        fs.mkdirSync(path.dirname(sinkFile), { recursive: true });
        fs.appendFileSync(
          sinkFile,
          JSON.stringify({
            to: entry.to,
            subject: entry.subject,
            template: entry.template,
            rawToken: entry.rawToken,
            sentAt: entry.sentAt.toISOString(),
          }) + "\n",
          "utf-8"
        );
      } catch {
        // Ignore E2E sink failures
      }
    }
  }

  private async dispatchViaResendWithRetry(params: {
    to: string;
    subject: string;
    html: string;
    text: string;
    idempotencyKey?: string;
  }): Promise<{ ok: boolean; id?: string; error?: string }> {
    const apiKey = env.RESEND_API_KEY || process.env.RESEND_API_KEY;
    if (!apiKey) {
      return { ok: false, error: "RESEND_API_KEY not configured" };
    }

    const fromEmail = env.EMAIL_FROM || process.env.EMAIL_FROM || "CampusRideshare <onboarding@resend.dev>";
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        };
        if (params.idempotencyKey) {
          headers["Idempotency-Key"] = params.idempotencyKey;
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 6000);
        try {
          const res = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers,
            signal: controller.signal,
            body: JSON.stringify({
              from: fromEmail,
              to: [params.to],
              subject: params.subject,
              html: params.html,
              text: params.text,
            }),
          });

          if (res.ok) {
            const body = (await res.json().catch(() => ({}))) as { id?: string };
            return { ok: true, id: body.id };
          }

          const errText = await res.text().catch(() => `HTTP ${res.status}`);
          if (res.status < 500 && res.status !== 429) {
            return { ok: false, error: errText };
          }
          if (attempt === maxAttempts) {
            return { ok: false, error: errText };
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch (err: any) {
        if (attempt === maxAttempts) {
          return { ok: false, error: err?.message || "Network error" };
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 150 * Math.pow(2, attempt - 1)));
    }

    return { ok: false, error: "Exhausted retries" };
  }

  async sendTemplatedEmail(params: {
    to: string;
    subject: string;
    template: string;
    html: string;
    text: string;
    rawToken?: string;
    idempotencyKey?: string;
  }): Promise<EmailSendResult> {
    const hasProviderKey = Boolean(env.RESEND_API_KEY || process.env.RESEND_API_KEY);
    const isProd = env.NODE_ENV === "production";

    if (hasProviderKey) {
      const resendResult = await this.dispatchViaResendWithRetry(params);
      if (resendResult.ok) {
        this.recordEmail({
          to: params.to,
          subject: params.subject,
          template: params.template,
          rawToken: isProd ? undefined : params.rawToken,
          delivered: true,
          provider: "resend",
          providerMessageId: resendResult.id,
          sentAt: new Date(),
        });
        emitStructuredLog("INFO", "email.delivered", {
          template: params.template,
          provider: "resend",
          messageId: resendResult.id,
        });
        return { delivered: true, provider: "resend", providerMessageId: resendResult.id };
      }

      emitStructuredLog("ERROR", "email.delivery_failed", {
        template: params.template,
        provider: "resend",
        error: resendResult.error,
      });
      this.recordEmail({
        to: params.to,
        subject: params.subject,
        template: params.template,
        rawToken: isProd ? undefined : params.rawToken,
        delivered: false,
        provider: "resend",
        sentAt: new Date(),
      });
      return { delivered: false, provider: "resend", error: resendResult.error };
    }

    // Never log sensitive tokens or URLs to stdout in production
    if (isProd) {
      emitStructuredLog("WARN", "email.provider_unconfigured", {
        template: params.template,
        reason: "RESEND_API_KEY not set; email not delivered",
      });
      this.recordEmail({
        to: params.to,
        subject: params.subject,
        template: params.template,
        rawToken: params.rawToken,
        delivered: false,
        provider: "unconfigured",
        sentAt: new Date(),
      });
      return {
        delivered: false,
        provider: "unconfigured",
        error: "RESEND_API_KEY not configured",
      };
    }

    // Development / Test mode preview (non-production only)
    this.recordEmail({
      to: params.to,
      subject: params.subject,
      template: params.template,
      rawToken: params.rawToken,
      delivered: false,
      provider: "dev_console",
      sentAt: new Date(),
    });

    if (params.rawToken) {
      console.log(
        `\n[DEV EMAIL PREVIEW] template=${params.template} to=${params.to} subject="${params.subject}" token=${params.rawToken}\n`
      );
    } else {
      console.log(`[DEV EMAIL PREVIEW] template=${params.template} to=${params.to} subject="${params.subject}"`);
    }

    return { delivered: false, provider: "dev_console", error: "Development console preview only" };
  }

  async sendVerificationEmail(to: string, rawToken: string): Promise<boolean> {
    const appUrl = env.APP_URL || `http://localhost:${env.PORT}`;
    const verificationUrl = `${appUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;
    const subject = "Verify your CampusRideshare Institutional Email";

    const res = await this.sendTemplatedEmail({
      to,
      subject,
      template: "email_verification",
      rawToken,
      idempotencyKey: `verify:${hashToken(rawToken).slice(0, 24)}`,
      html: `
        <h2>Welcome to CampusRideshare!</h2>
        <p>Please verify your institutional campus email address:</p>
        <p style="margin:24px 0;">
          <a href="${escapeHtml(verificationUrl)}" style="background:#2563eb;color:#fff;padding:12px 24px;text-decoration:none;border-radius:6px;font-weight:bold;">
            Verify Campus Email
          </a>
        </p>
        <p>Verification code: <code>${escapeHtml(rawToken)}</code></p>
        <p><small>Expires in 30 minutes.</small></p>
      `,
      text: `Verify your CampusRideshare email: ${verificationUrl}\nCode: ${rawToken}\nExpires in 30 minutes.`,
    });

    // Preserve return boolean contract for existing callers while keeping honest delivery status in EmailSendResult
    return res.delivered || env.NODE_ENV !== "production";
  }

  async sendPasswordResetEmail(to: string, rawToken: string): Promise<EmailSendResult> {
    const appUrl = env.APP_URL || `http://localhost:${env.PORT}`;
    const resetUrl = `${appUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
    return this.sendTemplatedEmail({
      to,
      subject: "Reset your CampusRideshare Password",
      template: "password_reset",
      rawToken,
      idempotencyKey: `reset:${hashToken(rawToken).slice(0, 24)}`,
      html: `
        <h2>Password Reset Request</h2>
        <p>Click below to set a new password (valid for 15 minutes, single-use):</p>
        <p><a href="${escapeHtml(resetUrl)}">Reset Password</a></p>
        <p>If you did not request this, you can safely ignore this message.</p>
      `,
      text: `Reset your CampusRideshare password (expires in 15 minutes): ${resetUrl}`,
    });
  }

  async sendNotificationEmail(
    to: string,
    template: "ride_notification" | "booking_notification" | "safety_notification" | "account_notification",
    subject: string,
    bodyText: string,
    idempotencyKey?: string
  ): Promise<EmailSendResult> {
    return this.sendTemplatedEmail({
      to,
      subject,
      template,
      idempotencyKey,
      html: `<p>${escapeHtml(bodyText)}</p>`,
      text: bodyText,
    });
  }

  getRecentSentEmail(to: string): SentEmail | undefined {
    return this.sentEmails.filter((e) => e.to.toLowerCase() === to.toLowerCase()).pop();
  }

  clearEmails(): void {
    this.sentEmails = [];
  }
}

export const emailService = new EmailService();

export function generateVerificationToken(ttlMinutes = 30): {
  rawToken: string;
  tokenHash: string;
  expiresAt: Date;
} {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);
  return { rawToken, tokenHash, expiresAt };
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}
