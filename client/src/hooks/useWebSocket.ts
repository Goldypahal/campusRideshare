import { useCallback, useEffect, useRef, useState } from "react";
import { ensureAccessToken, isAuthenticated } from "@/lib/auth";

type EventHandler = (data: any) => void;

export function useWebSocket(onEvent: EventHandler) {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectEpochRef = useRef(0);
  const onEventRef = useRef<EventHandler>(onEvent);
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  const sendJson = useCallback((payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    let pingInterval: ReturnType<typeof setInterval> | null = null;
    let isMounted = true;

    async function connect() {
      const myEpoch = ++connectEpochRef.current;
      const token = await ensureAccessToken();
      if (!token || !isMounted || myEpoch !== connectEpochRef.current) {
        if (!token) setIsConnected(false);
        return;
      }

      const apiBase = ((import.meta.env.VITE_API_URL as string) || "/api").replace(/\/$/, "");
      const ticketUrl = apiBase === "/api" ? "/api/auth/ws-ticket" : `${apiBase}/auth/ws-ticket`;
      let ticket: string | null = null;
      try {
        const ticketRes = await fetch(ticketUrl, {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
        });
        if (ticketRes.ok) {
          const data = await ticketRes.json();
          ticket = data.ticket;
        } else if (ticketRes.status === 401 || ticketRes.status === 403) {
          setIsConnected(false);
          return;
        }
      } catch {
        if (isMounted && myEpoch === connectEpochRef.current) {
          reconnectTimeoutRef.current = setTimeout(connect, 3000);
        }
        return;
      }

      if (!isMounted || !ticket || myEpoch !== connectEpochRef.current) return;

      const wsBase = (import.meta.env.VITE_WS_URL as string | undefined)?.replace(/\/$/, "");
      const scheme = window.location.protocol === "https:" ? "wss" : "ws";
      const host = window.location.host;
      const url = wsBase
        ? `${wsBase}/ws?ticket=${encodeURIComponent(ticket)}`
        : `${scheme}://${host}/ws?ticket=${encodeURIComponent(ticket)}`;

      try {
        const ws = new WebSocket(url);
        wsRef.current = ws;

        ws.onopen = () => {
          if (!isMounted || myEpoch !== connectEpochRef.current) {
            ws.close();
            return;
          }
          setIsConnected(true);
          onEventRef.current?.({ type: "ws_connected" });
          pingInterval = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "ping" }));
            }
          }, 25000);
        };

        ws.onmessage = (ev) => {
          try {
            const data = JSON.parse(ev.data);
            if (data.type === "pong") return;
            onEventRef.current?.(data);
          } catch {
            // Ignore malformed JSON frames
          }
        };

        ws.onclose = (event) => {
          if (myEpoch === connectEpochRef.current) {
            setIsConnected(false);
          }
          if (pingInterval) clearInterval(pingInterval);
          if (event.code === 4401) {
            return;
          }
          if (isMounted && myEpoch === connectEpochRef.current && isAuthenticated()) {
            reconnectTimeoutRef.current = setTimeout(connect, 3000);
          }
        };

        ws.onerror = () => {};
      } catch {}
    }

    connect();

    const handleAuthChange = () => {
      connectEpochRef.current++;
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {}
        wsRef.current = null;
      }
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      if (isAuthenticated()) {
        connect();
      } else {
        setIsConnected(false);
      }
    };

    window.addEventListener("auth-change", handleAuthChange);

    return () => {
      isMounted = false;
      connectEpochRef.current++;
      setIsConnected(false);
      window.removeEventListener("auth-change", handleAuthChange);
      if (pingInterval) clearInterval(pingInterval);
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {}
      }
    };
  }, []);

  return { isConnected, sendJson };
}
