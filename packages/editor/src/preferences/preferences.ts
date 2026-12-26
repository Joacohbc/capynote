// Stored user preferences (P0/N10). This module is host-agnostic: hosts inject how the JSON
// text is read and written, and can be sync, async or fail.
import { createSubscriber } from "svelte/reactivity";
import { APP_ICONS } from "@/preferences/appIcons.ts";
import { LOOKS } from "@/excalidraw/look.ts";
import { fontStack } from "@/preferences/fonts.ts";
import { LANGUAGES, getLang, resolveLang, setLang } from "@/i18n.ts";
import { isPlainObject } from "@/preferences/shortcuts.ts";
import { THEMES } from "@/preferences/themes.ts";
import type { Language, NoteHostPreferences } from "@/host.ts";

const LANGUAGE_IDS: Set<unknown> = new Set(LANGUAGES.map((language) => language.id));

const isFont = (value: unknown): boolean => value === null || fontStack(value, "") !== null;

const DRAWING_THEMES = ["light", "dark"];
const isOneOf = (options: readonly unknown[]) => (value: unknown): boolean => value === null || options.includes(value);

const KNOWN = {
  language: {
    initial: null,
    isValid: (value: unknown): boolean => value === null || LANGUAGE_IDS.has(value),
  },
  bodyFont: { initial: null, isValid: isFont },
  codeFont: { initial: null, isValid: isFont },
  // The last choices made in the drawing editor.
  drawingTheme: { initial: null, isValid: isOneOf(DRAWING_THEMES) },
  // No value is the dark theme; the colors are checked when they are used.
  theme: { initial: null, isValid: isOneOf(THEMES) },
  themeColors: { initial: null, isValid: (value: unknown): boolean => value === null || isPlainObject(value) },
  drawingLook: { initial: null, isValid: isOneOf(LOOKS.map((look) => look.id)) },
  // No value is on.
  typingAnimations: { initial: null, isValid: isOneOf(["off"]) },
  pastedLinkChips: { initial: null, isValid: isOneOf(["off"]) },
  // No value is the first icon.
  appIcon: { initial: null, isValid: isOneOf(APP_ICONS) },
  // No value is off; the desktop app reads it before it creates the window.
  gpuCompositing: { initial: null, isValid: isOneOf(["on"]) },
  shortcuts: { initial: null, isValid: (value: unknown): boolean => value === null || isPlainObject(value) },
};

type PreferenceKey = keyof typeof KNOWN;

interface PreferenceEntry {
  initial: null;
  isValid: (value: unknown) => boolean;
}

function parseObject(text: unknown): Record<string, unknown> {
  if (typeof text !== "string") return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return { ...parsed };
  } catch {
    return {};
  }
}

function isKnown(key: string): key is PreferenceKey {
  return Object.prototype.hasOwnProperty.call(KNOWN, key);
}

function entryFor(key: string): PreferenceEntry {
  if (!isKnown(key)) throw new Error(`preferencia desconocida: ${key}`);
  return KNOWN[key];
}

interface PendingEntry {
  value: unknown;
  revision: number;
}

export function createPreferences({ read, write }: { read?: () => unknown; write?: (text: string) => unknown } = {}) {
  let values: Record<string, unknown> = {};
  const pending = new Map<string, PendingEntry>();
  let revision = 0;
  const listeners = new Set<() => void>();
  const updates = new Set<() => void>();
  const subscribeReactive = createSubscriber((update) => {
    updates.add(update);
    return () => updates.delete(update);
  });
  let queue: Promise<unknown> = Promise.resolve();

  async function readStorage(): Promise<Record<string, unknown>> {
    const text = await read?.();
    return parseObject(text);
  }

  function notify(): void {
    for (const listener of [...listeners]) listener();
    for (const update of [...updates]) update();
  }

  function applyLocal(key: string, value: unknown): void {
    if (value === null) delete values[key];
    else values[key] = value;
  }

  async function persist(): Promise<boolean> {
    const snapshot = new Map([...pending].map(([key, entry]): [string, PendingEntry] => [key, { ...entry }]));
    if (!snapshot.size) return true;
    let base: Record<string, unknown>;
    try {
      base = await readStorage();
    } catch {
      return false;
    }
    const next: Record<string, unknown> = { ...base };
    for (const [key, entry] of snapshot) {
      if (entry.value === null) delete next[key];
      else next[key] = entry.value;
    }
    try {
      await write?.(JSON.stringify(next));
    } catch {
      return false;
    }
    for (const [key, entry] of snapshot) {
      if (pending.get(key)?.revision === entry.revision) pending.delete(key);
    }
    return true;
  }

  function enqueueWrite(): Promise<boolean> {
    const run = () => persist();
    const task = queue.then(run, run);
    queue = task.catch(() => false);
    return task.catch(() => false);
  }

  async function load(): Promise<void> {
    try {
      values = await readStorage();
    } catch {
      values = {};
    }
  }

  function get(key: string): ReturnType<NoteHostPreferences["get"]> {
    subscribeReactive();
    const entry = entryFor(key);
    const value = Object.prototype.hasOwnProperty.call(values, key)
      ? values[key]
      : entry.initial;
    return entry.isValid(value) ? value : entry.initial;
  }

  function set(key: string, value: unknown): Promise<boolean> {
    const entry = entryFor(key);
    if (!entry.isValid(value)) throw new Error(`valor de preferencia inválido: ${key}`);
    applyLocal(key, value);
    revision += 1;
    pending.set(key, { value, revision });
    notify();
    return enqueueWrite();
  }

  function reset(): Promise<boolean> {
    for (const key of Object.keys(KNOWN)) {
      delete values[key];
      revision += 1;
      pending.set(key, { value: null, revision });
    }
    notify();
    return enqueueWrite();
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  return { load, get, set, reset, subscribe };
}

/** Keeps the editor language in sync with the stored preference and the system language. */
export function followLanguage(
  preferences: Pick<NoteHostPreferences, "get" | "subscribe">,
  { systemLang = () => globalThis.navigator?.language ?? "", onLanguage = () => {} }: { systemLang?: () => string; onLanguage?: (lang: Language) => void } = {},
): () => void {
  const apply = (): void => {
    setLang(resolveLang(preferences.get("language"), systemLang()));
    onLanguage(getLang());
  };
  apply();
  return preferences.subscribe(apply);
}
