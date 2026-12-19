import { queryClient } from "./queryClient";

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  academicYear: string;
  gender: string;
  major: string;
  isVerified: boolean;
  verificationTier?: string;
  rating: number;
  totalRides: number;
  completedRidesCount?: number;
  cancellationCount?: number;
  trustScore?: number;
  role?: string;
  homeAirport?: string | null;
  housingZone?: string | null;
  phoneNumber?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  isAdult?: boolean;
}

export interface AuthResponse {
  user: AuthUser;
  token: string;
  expiresInSeconds?: number;
}

// Short-lived access token kept strictly in JS memory (never persisted in localStorage)
let memoryAccessToken: string | null = null;
let pendingRefreshPromise: Promise<string | null> | null = null;

// Proactively scrub any legacy token left in localStorage from older builds
if (typeof window !== "undefined") {
  try {
    if (window.localStorage.getItem("token") !== null) {
      window.localStorage.removeItem("token");
    }
  } catch {
    // Ignore storage access errors in restricted frames
  }
}

function getCookieValue(name: string): string | null {
  if (typeof document === "undefined") return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|;\\s*)${escaped}=([^;]*)`).exec(document.cookie);
  return match ? decodeURIComponent(match[1]) : null;
}

function isTokenExpired(token: string, skewMs = 10_000): boolean {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return true;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const payload = JSON.parse(atob(padded));
    if (typeof payload.exp === "number" && payload.exp * 1000 <= Date.now() + skewMs) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

export const setAuthToken = (token: string) => {
  if (!token || token === "undefined" || token === "null") {
    return;
  }
  memoryAccessToken = token;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("auth-change"));
  }
};

export const getAuthToken = (): string | null => {
  if (!memoryAccessToken || memoryAccessToken === "undefined" || memoryAccessToken === "null") {
    return null;
  }
  if (isTokenExpired(memoryAccessToken)) {
    memoryAccessToken = null;
    return null;
  }
  return memoryAccessToken;
};

export const refreshAccessToken = async (): Promise<string | null> => {
  if (pendingRefreshPromise) return pendingRefreshPromise;

  pendingRefreshPromise = (async () => {
    try {
      const csrfToken = getCookieValue("campusride_csrf") || "";
      const res = await fetch("/api/auth/refresh", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "CampusRideSPA",
          ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
        },
      });
      if (!res.ok) {
        memoryAccessToken = null;
        return null;
      }
      const data = await res.json();
      if (data?.token && typeof data.token === "string") {
        memoryAccessToken = data.token;
        return data.token as string;
      }
      return null;
    } catch {
      return null;
    } finally {
      pendingRefreshPromise = null;
    }
  })();

  return pendingRefreshPromise;
};

export const ensureAccessToken = async (): Promise<string | null> => {
  const existing = getAuthToken();
  if (existing) return existing;
  if (getCookieValue("campusride_csrf")) {
    return refreshAccessToken();
  }
  return null;
};

export const removeAuthToken = () => {
  memoryAccessToken = null;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem("token");
    } catch {}
    queryClient.clear();
    window.dispatchEvent(new Event("auth-change"));
  }
};

export const logoutSession = async () => {
  try {
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
      headers: { "X-Requested-With": "CampusRideSPA" },
    });
  } catch {
    // Best-effort server revocation
  }
  removeAuthToken();
};

export const isAuthenticated = () => {
  return Boolean(getAuthToken() || getCookieValue("campusride_csrf"));
};

export const getAuthHeaders = (): Record<string, string> => {
  const token = getAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
};

export const getAuthHeadersAsync = async (): Promise<Record<string, string>> => {
  const token = await ensureAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
};
