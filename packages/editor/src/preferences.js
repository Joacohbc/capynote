// Stored user preferences (P0/N10). This module is host-agnostic: hosts inject how the JSON
// text is read and written, and can be sync, async or fail.
import { createSubscriber } from "svelte/reactivity";
import { LOOKS } from "@/excalidraw/look.js";
import { fontStack } from "@/fonts.js";
import { LANGUAGES, getLang, resolveLang, setLang } from "@/i18n.js";
import { isPlainObject } from "@/shortcuts.js";
import { THEMES } from "@/themes.js";

const LANGUAGE_IDS = new Set(LANGUAGES.map((language) => language.id));

const isFont = (value) => value === null || fontStack(value, "") !== null;

const DRAWING_THEMES = ["light", "dark"];
const isOneOf = (options) => (value) => value === null || options.includes(value);

const KNOWN = {
  language: {
    initial: null,
    isValid: (value) => value === null || LANGUAGE_IDS.has(value),
  },
  bodyFont: { initial: null, isValid: isFont },
  codeFont: { initial: null, isValid: isFont },
  // The last choices made in the drawing editor.
  drawingTheme: { initial: null, isValid: isOneOf(DRAWING_THEMES) },
  // No value is the dark theme; the colors are checked when they are used.
  theme: { initial: null, isValid: isOneOf(THEMES) },
  themeColors: { initial: null, isValid: (value) => value === null || isPlainObject(value) },
  drawingLook: { initial: null, isValid: isOneOf(LOOKS.map((look) => look.id)) },
  shortcuts: { initial: null, isValid: (value) => value === null || isPlainObject(value) },
};

function parseObject(text) {
  if (typeof text !== "string") return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return { ...parsed };
  } catch {
    return {};
  }
}

function isKnown(key) {
  return Object.prototype.hasOwnProperty.call(KNOWN, key);
}

function entryFor(key) {
  if (!isKnown(key)) throw new Error(`preferencia desconocida: ${key}`);
  return KNOWN[key];
}

export function createPreferences({ read, write } = {}) {
  let values = {};
  const pending = new Map();
  let revision = 0;
  const listeners = new Set();
  const updates = new Set();
  const subscribeReactive = createSubscriber((update) => {
    updates.add(update);
    return () => updates.delete(update);
  });
  let queue = Promise.resolve();

  async function readStorage() {
    const text = await read?.();
    return parseObject(text);
  }

  function notify() {
    for (const listener of [...listeners]) listener();
    for (const update of [...updates]) update();
  }

  function applyLocal(key, value) {
    if (value === null) delete values[key];
    else values[key] = value;
  }

  async function persist() {
    const snapshot = new Map([...pending].map(([key, entry]) => [key, { ...entry }]));
    if (!snapshot.size) return true;
    let base;
    try {
      base = await readStorage();
    } catch {
      return false;
    }
    const next = { ...base };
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

  function enqueueWrite() {
    const run = () => persist();
    const task = queue.then(run, run);
    queue = task.catch(() => false);
    return task.catch(() => false);
  }

  async function load() {
    try {
      values = await readStorage();
    } catch {
      values = {};
    }
  }

  function get(key) {
    subscribeReactive();
    const entry = entryFor(key);
    const value = Object.prototype.hasOwnProperty.call(values, key)
      ? values[key]
      : entry.initial;
    return entry.isValid(value) ? value : entry.initial;
  }

  function set(key, value) {
    const entry = entryFor(key);
    if (!entry.isValid(value)) throw new Error(`valor de preferencia inválido: ${key}`);
    applyLocal(key, value);
    revision += 1;
    pending.set(key, { value, revision });
    notify();
    return enqueueWrite();
  }

  function reset() {
    for (const key of Object.keys(KNOWN)) {
      delete values[key];
      revision += 1;
      pending.set(key, { value: null, revision });
    }
    notify();
    return enqueueWrite();
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  return { load, get, set, reset, subscribe };
}

/** Keeps the editor language in sync with the stored preference and the system language. */
export function followLanguage(preferences, { systemLang = () => globalThis.navigator?.language ?? "", onLanguage = () => {} } = {}) {
  const apply = () => {
    setLang(resolveLang(preferences.get("language"), systemLang()));
    onLanguage(getLang());
  };
  apply();
  return preferences.subscribe(apply);
}
