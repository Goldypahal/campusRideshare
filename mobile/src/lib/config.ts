import { Platform } from "react-native";
import { secureGet, secureSet } from "./secureStorage";

const API_URL_STORAGE_KEY = "campusride_api_url_override";

const DEFAULT_API_URL =
  process.env.EXPO_PUBLIC_API_URL ||
  (Platform.OS === "android" ? "http://10.0.2.2:5000" : "http://localhost:5000");

let cachedApiUrl: string = DEFAULT_API_URL;

export async function loadApiUrl(): Promise<string> {
  const saved = await secureGet(API_URL_STORAGE_KEY);
  if (saved && saved.startsWith("http")) {
    cachedApiUrl = saved.replace(/\/+$/, "");
  } else {
    cachedApiUrl = DEFAULT_API_URL.replace(/\/+$/, "");
  }
  return cachedApiUrl;
}

export function getApiUrl(): string {
  return cachedApiUrl;
}

export async function setApiUrlOverride(url: string): Promise<string> {
  const cleaned = url.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/.+/.test(cleaned)) {
    throw new Error("API URL must start with http:// or https://");
  }
  await secureSet(API_URL_STORAGE_KEY, cleaned);
  cachedApiUrl = cleaned;
  return cleaned;
}

export function getWsBaseUrl(): string {
  const envWs = process.env.EXPO_PUBLIC_WS_URL;
  if (envWs && !cachedApiUrl.includes("override")) {
    if (cachedApiUrl === DEFAULT_API_URL.replace(/\/+$/, "")) {
      return envWs.replace(/\/+$/, "");
    }
  }
  return cachedApiUrl.replace(/^http/, "ws");
}
