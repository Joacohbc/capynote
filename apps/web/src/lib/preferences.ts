// Web preferences: one JSON value in localStorage, or a session-only store when storage is
// missing or blocked.
import { createPreferences, t } from "carpinote-editor";
import type { WebEnv } from "@/lib/env.ts";

const KEY = "carpinote.preferences";
// From when the app was called capynote.
const OLD_KEY = "capynote.preferences";

function localStorageOf(env: WebEnv): Storage | null {
  try {
    return env.localStorage ?? null;
  } catch {
    return null;
  }
}

export function createWebPreferences(env: WebEnv = globalThis) {
  return createPreferences({
    read() {
      const storage = localStorageOf(env);
      if (!storage || typeof storage.getItem !== "function") return null;
      try {
        return storage.getItem(KEY) ?? storage.getItem(OLD_KEY);
      } catch {
        return null;
      }
    },
    write(text) {
      const storage = localStorageOf(env);
      if (!storage || typeof storage.setItem !== "function") throw new Error(t("el almacenamiento no está disponible"));
      storage.setItem(KEY, text);
    },
  });
}
