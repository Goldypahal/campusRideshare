import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const memoryFallback = new Map<string, string>();

export async function secureGet(key: string): Promise<string | null> {
  if (Platform.OS === "web") {
    return memoryFallback.get(key) ?? null;
  }
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return memoryFallback.get(key) ?? null;
  }
}

export async function secureSet(key: string, value: string): Promise<void> {
  memoryFallback.set(key, value);
  if (Platform.OS === "web") return;
  try {
    await SecureStore.setItemAsync(key, value);
  } catch {
    // Keep memory fallback on restricted environments
  }
}

export async function secureDelete(key: string): Promise<void> {
  memoryFallback.delete(key);
  if (Platform.OS === "web") return;
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    // Ignore deletion errors
  }
}
