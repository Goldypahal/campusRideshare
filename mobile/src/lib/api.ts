import { getApiUrl } from "./config";
import { secureDelete, secureGet, secureSet } from "./secureStorage";

export const REFRESH_TOKEN_KEY = "campusride_refresh_token";

let memoryAccessToken: string | null = null;
let refreshPromise: Promise<string | null> | null = null;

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

export function setAccessToken(token: string | null) {
  memoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return memoryAccessToken;
}

export async function saveSessionTokens(accessToken: string, refreshToken?: string | null) {
  memoryAccessToken = accessToken;
  if (refreshToken) {
    await secureSet(REFRESH_TOKEN_KEY, refreshToken);
  }
}

export async function clearSessionTokens() {
  memoryAccessToken = null;
  await secureDelete(REFRESH_TOKEN_KEY);
}

export async function refreshMobileSession(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      const storedRefresh = await secureGet(REFRESH_TOKEN_KEY);
      if (!storedRefresh) return null;

      const res = await fetch(`${getApiUrl()}/api/auth/refresh`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Client-Type": "mobile",
        },
        body: JSON.stringify({ refreshToken: storedRefresh }),
      });

      if (!res.ok) {
        await clearSessionTokens();
        return null;
      }

      const data = await res.json();
      if (data?.token) {
        await saveSessionTokens(data.token, data.refreshToken);
        return data.token as string;
      }
      return null;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export async function ensureValidToken(): Promise<string | null> {
  if (memoryAccessToken) return memoryAccessToken;
  return refreshMobileSession();
}

export async function apiRequest<T = any>(
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
  options?: { skipAuth?: boolean }
): Promise<T> {
  const url = `${getApiUrl()}${path.startsWith("/") ? path : `/${path}`}`;
  let token = options?.skipAuth ? null : await ensureValidToken();

  const doFetch = async (bearer: string | null) =>
    fetch(url, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Client-Type": "mobile",
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

  let res = await doFetch(token);

  if (
    res.status === 401 &&
    !options?.skipAuth &&
    !path.includes("/auth/login") &&
    !path.includes("/auth/refresh") &&
    !path.includes("/auth/register")
  ) {
    const refreshed = await refreshMobileSession();
    if (refreshed) {
      res = await doFetch(refreshed);
    }
  }

  const text = await res.text().catch(() => "");
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }

  if (!res.ok) {
    const message =
      data?.error?.message ||
      data?.detail ||
      data?.message ||
      data?.title ||
      `Request failed (${res.status})`;
    const code = data?.error?.code || data?.code;
    throw new ApiError(message, res.status, code);
  }

  return data as T;
}
