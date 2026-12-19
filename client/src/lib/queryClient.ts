import { QueryClient, QueryFunction } from "@tanstack/react-query";
import { ensureAccessToken, refreshAccessToken, removeAuthToken } from "./auth";

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const rawText = await res.text().catch(() => "");
    let message = res.statusText || `Request failed with status ${res.status}`;
    let code: string | undefined;

    if (rawText) {
      try {
        const parsed = JSON.parse(rawText);
        message = parsed.detail || parsed.message || parsed.title || message;
        code = parsed.code;
      } catch {
        message = rawText;
      }
    }

    if (res.status === 401 && typeof window !== "undefined" && code === "UNAUTHORIZED") {
      removeAuthToken();
    }

    throw new ApiError(message, res.status, code);
  }
}

const API_BASE = (import.meta.env.VITE_API_URL as string) ?? "/api";

function buildUrl(path: string) {
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  if (path.startsWith("/api/") || path === "/api") {
    const base = API_BASE.replace(/\/$/, "");
    if (base === "/api") return path;
    return `${base}${path.slice(4)}`;
  }
  const base = API_BASE.replace(/\/$/, "");
  return path.startsWith("/") ? `${base}${path}` : `${base}/${path}`;
}

export async function apiRequest(method: string, path: string, body?: unknown) {
  const url = buildUrl(path);
  let token = await ensureAccessToken();

  const doFetch = async (bearer: string | null) =>
    fetch(url, {
      method,
      credentials: "include",
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        "X-Requested-With": "CampusRideSPA",
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  let response = await doFetch(token);
  if (response.status === 401 && !path.includes("/auth/login") && !path.includes("/auth/refresh")) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      token = refreshed;
      response = await doFetch(token);
    }
  }

  await throwIfResNotOk(response);
  return response;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn =
  <T>({ on401: unauthorizedBehavior }: { on401: UnauthorizedBehavior }): QueryFunction<T> =>
  async ({ queryKey }) => {
    const url = buildUrl(queryKey.join("/"));
    let token = await ensureAccessToken();

    let res = await fetch(url, {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });

    if (res.status === 401) {
      const refreshed = await refreshAccessToken();
      if (refreshed) {
        res = await fetch(url, {
          credentials: "include",
          headers: { Authorization: `Bearer ${refreshed}` },
        });
      }
    }

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null as T;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: 30_000,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});
