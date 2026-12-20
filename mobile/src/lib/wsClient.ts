import { getWsBaseUrl } from "./config";
import { apiRequest } from "./api";

export type WsEventHandler = (event: any) => void;

export class CampusWsClient {
  private ws: WebSocket | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private handlers = new Set<WsEventHandler>();

  public subscribe(handler: WsEventHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  private emit(event: any) {
    for (const h of this.handlers) {
      try {
        h(event);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  public async connect(): Promise<void> {
    if (this.active) return;
    this.active = true;
    await this.openSocket();
  }

  private async openSocket() {
    if (!this.active) return;
    try {
      const ticketRes = await apiRequest<{ ticket: string }>("POST", "/api/auth/ws-ticket");
      if (!ticketRes?.ticket || !this.active) return;

      const url = `${getWsBaseUrl()}/ws?ticket=${encodeURIComponent(ticketRes.ticket)}`;
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.emit({ type: "ws_connected" });
        if (this.pingTimer) clearInterval(this.pingTimer);
        this.pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, 25000);
      };

      ws.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(String(evt.data));
          this.emit(parsed);
        } catch {
          // Ignore non-JSON frame
        }
      };

      ws.onclose = () => {
        this.cleanupTimers();
        this.emit({ type: "ws_disconnected" });
        if (this.active) {
          this.reconnectTimer = setTimeout(() => {
            void this.openSocket();
          }, 4000);
        }
      };

      ws.onerror = () => {
        // Handled by onclose retry
      };
    } catch {
      if (this.active) {
        this.reconnectTimer = setTimeout(() => {
          void this.openSocket();
        }, 5000);
      }
    }
  }

  public send(payload: Record<string, unknown>): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  private cleanupTimers() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  public disconnect() {
    this.active = false;
    this.cleanupTimers();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
  }
}

export const wsClient = new CampusWsClient();
