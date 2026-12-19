import Redis from "ioredis";
import { randomBytes, randomUUID } from "node:crypto";
import { env } from "../env";
import { emitStructuredLog } from "./logger.service";

export const INSTANCE_ID = randomUUID();

const WS_EVENT_CHANNEL = "campusride:ws:events";
const PRESENCE_RESPONDERS_KEY = "campusride:presence:responders";

class RedisService {
  private commandClient: Redis | null = null;
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;
  private initialized = false;
  private subscribers = new Set<(message: DistributedWsEnvelope) => void>();

  // Bounded in-memory fallbacks strictly used when REDIS_URL is not configured
  private fallbackRateMap = new Map<string, { count: number; resetTime: number }>();
  private fallbackWsTickets = new Map<string, { userId: string; expiresAt: number }>();
  private fallbackResponderCounts = new Map<string, number>();

  constructor() {
    setInterval(() => {
      const now = Date.now();
      for (const [k, v] of Array.from(this.fallbackRateMap.entries())) {
        if (now > v.resetTime) this.fallbackRateMap.delete(k);
      }
      for (const [k, v] of Array.from(this.fallbackWsTickets.entries())) {
        if (now > v.expiresAt) this.fallbackWsTickets.delete(k);
      }
    }, 60_000).unref();
  }

  public isConfigured(): boolean {
    return Boolean(env.REDIS_URL);
  }

  public async init(): Promise<void> {
    if (this.initialized || !env.REDIS_URL) return;
    this.initialized = true;

    const commonOpts = {
      maxRetriesPerRequest: 2,
      connectTimeout: 4000,
      commandTimeout: 3000,
      enableReadyCheck: true,
      lazyConnect: true,
      retryStrategy(times: number) {
        return Math.min(times * 200, 3000);
      },
    };

    try {
      this.commandClient = new Redis(env.REDIS_URL, commonOpts);
      this.pubClient = new Redis(env.REDIS_URL, commonOpts);
      this.subClient = new Redis(env.REDIS_URL, commonOpts);

      for (const [name, client] of [
        ["command", this.commandClient],
        ["pub", this.pubClient],
        ["sub", this.subClient],
      ] as const) {
        client.on("error", (err) => {
          emitStructuredLog("WARN", "redis.client_error", {
            client: name,
            error: err.message,
          });
        });
      }

      await Promise.all([
        this.commandClient.connect(),
        this.pubClient.connect(),
        this.subClient.connect(),
      ]);

      await this.subClient.subscribe(WS_EVENT_CHANNEL);
      this.subClient.on("message", (channel, raw) => {
        if (channel !== WS_EVENT_CHANNEL) return;
        try {
          const parsed = JSON.parse(raw) as DistributedWsEnvelope;
          for (const handler of this.subscribers) {
            handler(parsed);
          }
        } catch (err: any) {
          emitStructuredLog("WARN", "redis.pubsub_parse_error", { error: err.message });
        }
      });

      emitStructuredLog("INFO", "redis.connected", { instanceId: INSTANCE_ID });
    } catch (err: any) {
      emitStructuredLog("WARN", "redis.connect_failed_degrading_gracefully", {
        error: err.message,
      });
      await this.close().catch(() => {});
      this.initialized = false;
    }
  }

  public async checkHealth(): Promise<{ configured: boolean; connected: boolean; mode: string }> {
    if (!env.REDIS_URL) {
      return { configured: false, connected: false, mode: "in-memory-fallback" };
    }
    if (!this.commandClient) {
      await this.init();
    }
    if (!this.commandClient || this.commandClient.status !== "ready") {
      return { configured: true, connected: false, mode: "redis-degraded" };
    }
    try {
      const pong = await this.commandClient.ping();
      return { configured: true, connected: pong === "PONG", mode: "redis" };
    } catch {
      return { configured: true, connected: false, mode: "redis-degraded" };
    }
  }

  public getCommandClient(): Redis | null {
    return this.commandClient && this.commandClient.status === "ready" ? this.commandClient : null;
  }

  /**
   * Atomic sliding-window counter backed by Redis INCR + PEXPIRE.
   */
  public async consumeRateLimit(
    namespace: string,
    key: string,
    maxRequests: number,
    windowMs: number
  ): Promise<{ allowed: boolean; count: number; remaining: number; resetMs: number }> {
    const client = this.getCommandClient();
    const compositeKey = `campusride:rl:${namespace}:${key}`;

    if (client) {
      try {
        const lua = `
          local current = redis.call("INCR", KEYS[1])
          if current == 1 then
            redis.call("PEXPIRE", KEYS[1], ARGV[1])
          end
          local ttl = redis.call("PTTL", KEYS[1])
          return {current, ttl}
        `;
        const [countRaw, ttlRaw] = (await client.eval(lua, 1, compositeKey, String(windowMs))) as [number, number];
        const count = Number(countRaw);
        const ttl = Number(ttlRaw) > 0 ? Number(ttlRaw) : windowMs;
        return {
          allowed: count <= maxRequests,
          count,
          remaining: Math.max(0, maxRequests - count),
          resetMs: ttl,
        };
      } catch (err: any) {
        emitStructuredLog("WARN", "redis.ratelimit_fallback", { error: err.message, namespace });
      }
    }

    const now = Date.now();
    const existing = this.fallbackRateMap.get(compositeKey);
    if (!existing || now > existing.resetTime) {
      this.fallbackRateMap.set(compositeKey, { count: 1, resetTime: now + windowMs });
      return { allowed: true, count: 1, remaining: maxRequests - 1, resetMs: windowMs };
    }

    if (existing.count >= maxRequests) {
      return {
        allowed: false,
        count: existing.count,
        remaining: 0,
        resetMs: Math.max(0, existing.resetTime - now),
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      count: existing.count,
      remaining: Math.max(0, maxRequests - existing.count),
      resetMs: Math.max(0, existing.resetTime - now),
    };
  }

  /**
   * Issue a single-use short-lived WebSocket authentication ticket (30s TTL).
   */
  public async issueWsTicket(userId: string, ttlSeconds = 30): Promise<string> {
    const ticket = randomBytes(24).toString("hex");
    const client = this.getCommandClient();
    const key = `campusride:wsticket:${ticket}`;

    if (client) {
      try {
        await client.set(key, userId, "EX", ttlSeconds);
        return ticket;
      } catch (err: any) {
        emitStructuredLog("WARN", "redis.ws_ticket_fallback", { error: err.message });
      }
    }

    this.fallbackWsTickets.set(ticket, {
      userId,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
    return ticket;
  }

  /**
   * Atomically consume a single-use WebSocket ticket across instances.
   */
  public async consumeWsTicket(ticket: string): Promise<string | null> {
    if (!ticket) return null;
    const client = this.getCommandClient();
    const key = `campusride:wsticket:${ticket}`;

    if (client) {
      try {
        // Atomic get-and-delete Lua script compatible with all Redis >= 5 versions
        const lua = `
          local val = redis.call("GET", KEYS[1])
          if val then
            redis.call("DEL", KEYS[1])
          end
          return val
        `;
        const val = (await client.eval(lua, 1, key)) as string | null;
        return val || null;
      } catch (err: any) {
        emitStructuredLog("WARN", "redis.ws_ticket_consume_fallback", { error: err.message });
      }
    }

    const record = this.fallbackWsTickets.get(ticket);
    if (!record) return null;
    this.fallbackWsTickets.delete(ticket);
    if (Date.now() > record.expiresAt) return null;
    return record.userId;
  }

  public onWsEvent(handler: (envelope: DistributedWsEnvelope) => void): () => void {
    this.subscribers.add(handler);
    return () => {
      this.subscribers.delete(handler);
    };
  }

  public async publishWsEvent(
    envelope: Omit<DistributedWsEnvelope, "originInstanceId">,
    originInstanceId = INSTANCE_ID
  ): Promise<void> {
    const fullEnvelope: DistributedWsEnvelope = {
      ...envelope,
      originInstanceId,
    };
    const client = this.pubClient && this.pubClient.status === "ready" ? this.pubClient : null;
    if (client) {
      try {
        await client.publish(WS_EVENT_CHANNEL, JSON.stringify(fullEnvelope));
        return;
      } catch (err: any) {
        emitStructuredLog("WARN", "redis.pubsub_publish_error", { error: err.message });
      }
    }
    // Local fallback delivery if Redis pub/sub unavailable
    for (const handler of this.subscribers) {
      handler(fullEnvelope);
    }
  }

  public async setInstanceResponderCount(count: number, instanceId = INSTANCE_ID): Promise<void> {
    this.fallbackResponderCounts.set(instanceId, count);
    const client = this.getCommandClient();
    if (client) {
      try {
        await client.hset(PRESENCE_RESPONDERS_KEY, instanceId, String(count));
        await client.expire(PRESENCE_RESPONDERS_KEY, 120);
      } catch {
        // Non-fatal presence update
      }
    }
  }

  public async getDistributedRespondersCount(localCount: number): Promise<number> {
    const client = this.getCommandClient();
    if (client) {
      try {
        const all = await client.hgetall(PRESENCE_RESPONDERS_KEY);
        const total = Object.values(all).reduce((acc, v) => acc + (parseInt(v, 10) || 0), 0);
        return Math.max(total, localCount);
      } catch {
        return localCount;
      }
    }
    return localCount;
  }

  public async close(): Promise<void> {
    const clients = [this.commandClient, this.pubClient, this.subClient].filter(Boolean) as Redis[];
    this.commandClient = null;
    this.pubClient = null;
    this.subClient = null;
    this.initialized = false;
    await Promise.all(
      clients.map(async (c) => {
        try {
          await c.quit();
        } catch {
          c.disconnect();
        }
      })
    );
  }
}

export interface DistributedWsEnvelope {
  originInstanceId: string;
  target: "user" | "ride" | "incidents" | "public";
  targetId?: string;
  event: Record<string, unknown>;
}

export const redisService = new RedisService();
