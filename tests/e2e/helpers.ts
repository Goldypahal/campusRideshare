import { execFileSync } from "node:child_process";
import fs from "node:fs";
import pg from "pg";

const DEFAULT_DB_URL = "postgresql://campusride:campusride_secure_pass@127.0.0.1:5433/campusride_db";

export async function getVerificationTokenForEmail(email: string, timeoutMs = 12_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  const escapedEmail = email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const logPattern = new RegExp(`to=${escapedEmail}[\\s\\S]*?token=([a-f0-9]{64})|To:\\s*${escapedEmail}[\\s\\S]*?Verification Token:\\s*([a-f0-9]{64})`, "g");

  while (Date.now() < deadline) {
    // 1. Check host E2E_EMAIL_SINK_FILE if configured
    if (process.env.E2E_EMAIL_SINK_FILE && fs.existsSync(process.env.E2E_EMAIL_SINK_FILE)) {
      const lines = fs.readFileSync(process.env.E2E_EMAIL_SINK_FILE, "utf-8").split("\n").filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          const parsed = JSON.parse(lines[i]);
          if (parsed.to?.toLowerCase() === email.toLowerCase() && parsed.rawToken) {
            return parsed.rawToken;
          }
        } catch {}
      }
    }

    // 2. Check Docker container E2E sink file when running against Docker Compose
    try {
      const sinkContent = execFileSync(
        "docker",
        ["exec", "campusride-api", "cat", "/app/var/private_uploads/e2e-emails.jsonl"],
        { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }
      );
      const lines = sinkContent.split("\n").filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          const parsed = JSON.parse(lines[i]);
          if (parsed.to?.toLowerCase() === email.toLowerCase() && parsed.rawToken) {
            return parsed.rawToken;
          }
        } catch {}
      }
    } catch {
      // Container or sink file may not be present in host-run mode
    }

    // 3. Fallback to E2E_LOG_FILE or docker logs (development mode preview)
    let logs = "";
    if (process.env.E2E_LOG_FILE && fs.existsSync(process.env.E2E_LOG_FILE)) {
      logs = fs.readFileSync(process.env.E2E_LOG_FILE, "utf-8");
    } else {
      try {
        logs = execFileSync("docker", ["logs", "--tail", "300", "campusride-api"], {
          encoding: "utf-8",
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch {}
    }

    const matches = Array.from(logs.matchAll(logPattern));
    if (matches.length > 0) {
      const last = matches[matches.length - 1];
      return last[1] || last[2];
    }

    await new Promise((r) => setTimeout(r, 300));
  }

  throw new Error(`Timed out waiting for verification token for ${email}`);
}

export async function promoteUserRoleInDb(
  email: string,
  role: "student" | "driver" | "moderator" | "responder" | "admin" | "super_admin"
): Promise<void> {
  const connectionString = process.env.DATABASE_URL || DEFAULT_DB_URL;
  const pool = new pg.Pool({ connectionString });
  try {
    const res = await pool.query("UPDATE users SET role = $1 WHERE email = $2 RETURNING id", [role, email]);
    if (res.rowCount !== 1) {
      throw new Error(`Failed to promote user ${email} to ${role}: rowCount=${res.rowCount}`);
    }
  } finally {
    await pool.end();
  }
}
