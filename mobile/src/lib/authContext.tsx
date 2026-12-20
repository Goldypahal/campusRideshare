import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  apiRequest,
  clearSessionTokens,
  refreshMobileSession,
  REFRESH_TOKEN_KEY,
  saveSessionTokens,
} from "./api";
import { loadApiUrl } from "./config";
import { secureGet } from "./secureStorage";
import { wsClient } from "./wsClient";
import type { User } from "../types";

interface RegisterInput {
  email: string;
  password: string;
  fullName: string;
  academicYear: string;
  gender: string;
  major: string;
  dateOfBirth?: string;
}

interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (data: RegisterInput) => Promise<User>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    const me = await apiRequest<User>("GET", "/api/users/me");
    setUser(me);
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        await loadApiUrl();
        const storedRefresh = await secureGet(REFRESH_TOKEN_KEY);
        if (storedRefresh) {
          const token = await refreshMobileSession();
          if (token && mounted) {
            const me = await apiRequest<User>("GET", "/api/users/me");
            if (mounted) {
              setUser(me);
              void wsClient.connect();
            }
          }
        }
      } catch {
        await clearSessionTokens();
        if (mounted) setUser(null);
      } finally {
        if (mounted) setIsLoading(false);
      }
    })();
    return () => {
      mounted = false;
      wsClient.disconnect();
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await apiRequest<{ user: User; token: string; refreshToken?: string }>(
      "POST",
      "/api/auth/login",
      { email, password },
      { skipAuth: true }
    );
    await saveSessionTokens(res.token, res.refreshToken);
    setUser(res.user);
    void wsClient.connect();
    return res.user;
  }, []);

  const register = useCallback(async (input: RegisterInput) => {
    const res = await apiRequest<{ user: User; token: string; refreshToken?: string }>(
      "POST",
      "/api/auth/register",
      input,
      { skipAuth: true }
    );
    await saveSessionTokens(res.token, res.refreshToken);
    setUser(res.user);
    void wsClient.connect();
    return res.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      const storedRefresh = await secureGet(REFRESH_TOKEN_KEY);
      await apiRequest("POST", "/api/auth/logout", { refreshToken: storedRefresh });
    } catch {
      // Always clear local credentials
    } finally {
      wsClient.disconnect();
      await clearSessionTokens();
      setUser(null);
    }
  }, []);

  return (
    <AuthContext.Provider value={{ user, isLoading, login, register, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
