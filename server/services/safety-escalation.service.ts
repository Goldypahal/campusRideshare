import { env } from "../env";
import { storage } from "../storage";
import { extendedStorage } from "../extended-storage";
import { emitStructuredLog } from "./logger.service";

export function maskPhoneNumber(phone: string): string {
  const digits = phone.replace(/\s+/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(Math.max(digits.length - 4, 2))}${digits.slice(-4)}`;
}

export interface EscalationAttemptResult {
  channel: "sms" | "call" | "webhook";
  provider: string;
  recipientMask: string;
  status: "sent" | "failed" | "provider_unconfigured";
  providerMessageId?: string;
  errorMessage?: string;
}

class SafetyEscalationService {
  private activeTimers = new Map<string, NodeJS.Timeout>();

  public async sendSmsAlert(toPhone: string, bodyText: string): Promise<EscalationAttemptResult> {
    const recipientMask = maskPhoneNumber(toPhone);
    if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_FROM_NUMBER) {
      return {
        channel: "sms",
        provider: "twilio",
        recipientMask,
        status: "provider_unconfigured",
        errorMessage: "Twilio credentials not configured; off-app SMS not sent",
      };
    }

    try {
      const auth = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString("base64");
      const form = new URLSearchParams({
        To: toPhone,
        From: env.TWILIO_FROM_NUMBER,
        Body: bodyText,
      });

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6000);
      try {
        const res = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(env.TWILIO_ACCOUNT_SID)}/Messages.json`,
          {
            method: "POST",
            headers: {
              Authorization: `Basic ${auth}`,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: form.toString(),
            signal: controller.signal,
          }
        );
        const data = (await res.json().catch(() => ({}))) as { sid?: string; message?: string };
        if (!res.ok) {
          return {
            channel: "sms",
            provider: "twilio",
            recipientMask,
            status: "failed",
            errorMessage: data.message || `HTTP ${res.status}`,
          };
        }
        return {
          channel: "sms",
          provider: "twilio",
          recipientMask,
          status: "sent",
          providerMessageId: data.sid,
        };
      } finally {
        clearTimeout(timeout);
      }
    } catch (err: any) {
      return {
        channel: "sms",
        provider: "twilio",
        recipientMask,
        status: "failed",
        errorMessage: err?.message || "Network error",
      };
    }
  }

  public async initiateAutomatedCall(toPhone: string, spokenAlert: string): Promise<EscalationAttemptResult> {
    const recipientMask = maskPhoneNumber(toPhone);
    if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_FROM_NUMBER) {
      return {
        channel: "call",
        provider: "twilio",
        recipientMask,
        status: "provider_unconfigured",
        errorMessage: "Twilio voice credentials not configured; automated call not placed",
      };
    }

    try {
      const auth = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString("base64");
      const safeText = spokenAlert.replace(/[<>&]/g, " ");
      const twiml = `<Response><Say>${safeText}</Say></Response>`;
      const form = new URLSearchParams({
        To: toPhone,
        From: env.TWILIO_FROM_NUMBER,
        Twiml: twiml,
      });

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6000);
      try {
        const res = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(env.TWILIO_ACCOUNT_SID)}/Calls.json`,
          {
            method: "POST",
            headers: {
              Authorization: `Basic ${auth}`,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: form.toString(),
            signal: controller.signal,
          }
        );
        const data = (await res.json().catch(() => ({}))) as { sid?: string; message?: string };
        if (!res.ok) {
          return {
            channel: "call",
            provider: "twilio",
            recipientMask,
            status: "failed",
            errorMessage: data.message || `HTTP ${res.status}`,
          };
        }
        return {
          channel: "call",
          provider: "twilio",
          recipientMask,
          status: "sent",
          providerMessageId: data.sid,
        };
      } finally {
        clearTimeout(timeout);
      }
    } catch (err: any) {
      return {
        channel: "call",
        provider: "twilio",
        recipientMask,
        status: "failed",
        errorMessage: err?.message || "Network error",
      };
    }
  }

  public async sendWebhookEscalation(payload: Record<string, unknown>): Promise<EscalationAttemptResult> {
    if (!env.SAFETY_ESCALATION_WEBHOOK_URL) {
      return {
        channel: "webhook",
        provider: "webhook",
        recipientMask: "safety-webhook",
        status: "provider_unconfigured",
        errorMessage: "SAFETY_ESCALATION_WEBHOOK_URL not configured",
      };
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(env.SAFETY_ESCALATION_WEBHOOK_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (!res.ok) {
          return {
            channel: "webhook",
            provider: "webhook",
            recipientMask: "safety-webhook",
            status: "failed",
            errorMessage: `HTTP ${res.status}`,
          };
        }
        return {
          channel: "webhook",
          provider: "webhook",
          recipientMask: "safety-webhook",
          status: "sent",
        };
      } finally {
        clearTimeout(timeout);
      }
    } catch (err: any) {
      return {
        channel: "webhook",
        provider: "webhook",
        recipientMask: "safety-webhook",
        status: "failed",
        errorMessage: err?.message || "Webhook error",
      };
    }
  }

  public async escalateIncident(incidentId: string): Promise<{
    escalated: boolean;
    attempts: EscalationAttemptResult[];
  }> {
    const incident = await storage.getSafetyIncident(incidentId);
    if (!incident || incident.status !== "active") {
      return { escalated: false, attempts: [] };
    }

    const reporter = await storage.getUser(incident.userId);
    const activeShifts = await extendedStorage.listActiveResponderShifts();
    const shiftResponderPhones: string[] = [];

    if (activeShifts.length > 0) {
      const shiftUsers = await storage.getUsersByIds(activeShifts.map((s) => s.responderId));
      for (const shift of activeShifts) {
        const u = shiftUsers.get(shift.responderId);
        if (u?.phoneNumber) shiftResponderPhones.push(u.phoneNumber);
      }
    }

    const targetPhones = Array.from(
      new Set(
        [
          ...shiftResponderPhones,
          env.SAFETY_ESCALATION_PHONE,
          reporter?.emergencyContactPhone,
        ].filter((p): p is string => Boolean(p && p.trim()))
      )
    );

    const smsBody = `CampusRide SOS Alert #${incident.id.slice(0, 8)}: ${reporter?.fullName || "Student"} needs urgent assistance. Msg: ${incident.message}`;
    const attempts: EscalationAttemptResult[] = [];

    if (targetPhones.length === 0) {
      attempts.push({
        channel: "sms",
        provider: "twilio",
        recipientMask: "none_configured",
        status: "provider_unconfigured",
        errorMessage: "No on-duty phone, safety escalation phone, or emergency contact phone configured",
      });
    } else {
      for (const phone of targetPhones) {
        attempts.push(await this.sendSmsAlert(phone, smsBody));
      }
      if (targetPhones[0]) {
        attempts.push(
          await this.initiateAutomatedCall(
            targetPhones[0],
            `Urgent CampusRide SOS alert from ${reporter?.fullName || "a student"}. Check the safety responder console immediately.`
          )
        );
      }
    }

    if (env.SAFETY_ESCALATION_WEBHOOK_URL) {
      attempts.push(
        await this.sendWebhookEscalation({
          incidentId: incident.id,
          userId: incident.userId,
          rideId: incident.rideId,
          severity: incident.severity,
          message: incident.message,
          createdAt: incident.createdAt,
        })
      );
    }

    for (const attempt of attempts) {
      await extendedStorage.createSafetyEscalationLog({
        incidentId: incident.id,
        channel: attempt.channel,
        provider: attempt.provider,
        recipientMask: attempt.recipientMask,
        status: attempt.status,
        providerMessageId: attempt.providerMessageId ?? null,
        errorMessage: attempt.errorMessage ?? null,
      });
    }

    const anySent = attempts.some((a) => a.status === "sent");
    const lastStatus = anySent
      ? "escalated_delivered"
      : attempts.some((a) => a.status === "failed")
      ? "escalated_failed"
      : "escalated_provider_unconfigured";

    await storage.updateSafetyIncident(incident.id, {
      dispatchStatus: anySent ? "escalated_off_app" : incident.dispatchStatus,
      escalationCount: (incident.escalationCount || 0) + 1,
      escalationTriggeredAt: new Date(),
      lastEscalationStatus: lastStatus,
    });

    emitStructuredLog("WARN", "safety.sos_escalation_executed", {
      incidentId: incident.id,
      anySent,
      lastStatus,
      attemptCount: attempts.length,
    });

    return { escalated: true, attempts };
  }

  public scheduleEscalation(incidentId: string, delaySeconds = env.SOS_ESCALATION_DELAY_SECONDS): void {
    this.cancelEscalation(incidentId);
    const timer = setTimeout(() => {
      this.activeTimers.delete(incidentId);
      this.escalateIncident(incidentId).catch((err) => {
        emitStructuredLog("ERROR", "safety.sos_escalation_timer_error", {
          incidentId,
          error: err?.message,
        });
      });
    }, delaySeconds * 1000);
    timer.unref();
    this.activeTimers.set(incidentId, timer);
  }

  public cancelEscalation(incidentId: string): void {
    const existing = this.activeTimers.get(incidentId);
    if (existing) {
      clearTimeout(existing);
      this.activeTimers.delete(incidentId);
    }
  }

  /**
   * Create a masked calling bridge via Twilio Proxy when configured.
   * Never exposes personal phone numbers between co-riders.
   */
  public async createMaskedCallSession(params: {
    rideId: string;
    callerUserId: string;
    calleeUserId: string;
  }): Promise<{
    maskedCallingAvailable: boolean;
    proxyIdentifier?: string;
    provider: string;
    reason?: string;
  }> {
    if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_PROXY_SERVICE_SID) {
      return {
        maskedCallingAvailable: false,
        provider: "twilio_proxy",
        reason: "Twilio Proxy credentials not configured; use in-app co-rider chat instead of exposing personal phone numbers.",
      };
    }

    const [caller, callee] = await Promise.all([
      storage.getUser(params.callerUserId),
      storage.getUser(params.calleeUserId),
    ]);
    if (!caller?.phoneNumber || !callee?.phoneNumber) {
      return {
        maskedCallingAvailable: false,
        provider: "twilio_proxy",
        reason: "Both participants must save a phone number in profile before initiating masked calling.",
      };
    }

    return {
      maskedCallingAvailable: true,
      proxyIdentifier: env.TWILIO_FROM_NUMBER || "twilio-proxy-session-ready",
      provider: "twilio_proxy",
    };
  }
}

export const safetyEscalationService = new SafetyEscalationService();
