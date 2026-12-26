// Single source of truth for keyboard shortcuts: defaults, conflicts, labels and
// preference overrides. No DOM access here so hosts and tests can share it.
import { ANNOTATE_TOOLS } from "@/annotate/tools.ts";
import type { NoteHostPreferences } from "@/host.ts";

const SIGN_KEYS = new Set(["\\", "[", "]", ";", "'", ",", ".", "/", "-", "=", "`"]);
const RESERVED = new Set(["Mod+C", "Mod+X", "Mod+V", "Mod+A"]);
const CODE_KEYS = new Map([
  ["Backslash", "\\"],
  ["BracketLeft", "["],
  ["BracketRight", "]"],
  ["Semicolon", ";"],
  ["Quote", "'"],
  ["Comma", ","],
  ["Period", "."],
  ["Slash", "/"],
  ["Minus", "-"],
  ["Equal", "="],
  ["Backquote", "`"],
]);
const ACCELERATOR_KEYS: Record<string, string> = {
  "\\": "Backslash",
  "[": "BracketLeft",
  "]": "BracketRight",
  ";": "Semicolon",
  "'": "Quote",
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
  "-": "Minus",
  "=": "Equal",
  "`": "Backquote",
};

export type ShortcutScope = "note" | "annotator";
export type ShortcutId = string;
export type ShortcutOverrides = Record<string, string>;

export type ShortcutCheck =
  | { ok: true }
  | { ok: false; reason: "unknown" | "parse" | "reserved" | "single" | "modifier" | "taken"; by?: string };

interface Shortcut {
  id: ShortcutId;
  group: string;
  scope: ShortcutScope;
  keys: string[];
}

export const SHORTCUTS: Shortcut[] = [
  { id: "save", group: "app", scope: "note", keys: ["Mod+S"] },
  { id: "saveAs", group: "app", scope: "note", keys: ["Mod+Shift+S"] },
  { id: "open", group: "app", scope: "note", keys: ["Mod+O"] },
  { id: "new", group: "app", scope: "note", keys: ["Mod+N"] },
  { id: "preferences", group: "app", scope: "note", keys: [] },
  { id: "undo", group: "note", scope: "note", keys: ["Mod+Z"] },
  { id: "redo", group: "note", scope: "note", keys: ["Mod+Y", "Mod+Shift+Z"] },
  { id: "pastePlain", group: "note", scope: "note", keys: ["Mod+Shift+V"] },
  { id: "copyExport", group: "note", scope: "note", keys: ["Mod+Shift+C"] },
  { id: "exportPdf", group: "note", scope: "note", keys: [] },
  { id: "exportZip", group: "note", scope: "note", keys: [] },
  { id: "link", group: "note", scope: "note", keys: ["Mod+K"] },
  { id: "attachments", group: "note", scope: "note", keys: [] },
  { id: "history", group: "note", scope: "note", keys: [] },
  { id: "bold", group: "format", scope: "note", keys: ["Mod+B"] },
  { id: "italic", group: "format", scope: "note", keys: ["Mod+I"] },
  { id: "underline", group: "format", scope: "note", keys: ["Mod+U"] },
  { id: "strike", group: "format", scope: "note", keys: ["Alt+Shift+5"] },
  { id: "code", group: "format", scope: "note", keys: ["Mod+E"] },
  { id: "clearFormatting", group: "format", scope: "note", keys: ["Mod+\\"] },
  { id: "paragraph", group: "blocks", scope: "note", keys: ["Mod+Alt+0"] },
  { id: "heading1", group: "blocks", scope: "note", keys: ["Mod+Alt+1"] },
  { id: "heading2", group: "blocks", scope: "note", keys: ["Mod+Alt+2"] },
  { id: "heading3", group: "blocks", scope: "note", keys: ["Mod+Alt+3"] },
  { id: "heading4", group: "blocks", scope: "note", keys: ["Mod+Alt+4"] },
  { id: "heading5", group: "blocks", scope: "note", keys: ["Mod+Alt+5"] },
  { id: "heading6", group: "blocks", scope: "note", keys: ["Mod+Alt+6"] },
  { id: "bullet", group: "blocks", scope: "note", keys: ["Mod+Shift+8"] },
  { id: "numbered", group: "blocks", scope: "note", keys: ["Mod+Shift+7"] },
  { id: "check", group: "blocks", scope: "note", keys: ["Mod+Shift+9"] },
  { id: "indent", group: "blocks", scope: "note", keys: ["Mod+]"] },
  { id: "outdent", group: "blocks", scope: "note", keys: ["Mod+["] },
  ...ANNOTATE_TOOLS.map((tool): Shortcut => ({
    id: `tool.${tool.id}`,
    group: "annotator",
    scope: "annotator",
    keys: [tool.key.toUpperCase()],
  })),
];

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isFunctionKey(key: string): boolean {
  return /^F([1-9]|1[0-2])$/.test(key);
}

function isKey(key: string): boolean {
  return /^[A-Z]$/.test(key) || /^[0-9]$/.test(key) || isFunctionKey(key) || SIGN_KEYS.has(key);
}

interface ParsedBinding {
  mod: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

function parseBinding(text: unknown): ParsedBinding | null {
  if (typeof text !== "string" || text === "") return null;
  const parts = text.split("+");
  const key = parts.pop() as string;
  if (!isKey(key)) return null;
  let mod = false;
  let alt = false;
  let shift = false;
  for (const part of parts) {
    if (part === "Mod") {
      if (mod) return null;
      mod = true;
    } else if (part === "Alt") {
      if (alt) return null;
      alt = true;
    } else if (part === "Shift") {
      if (shift) return null;
      shift = true;
    } else {
      return null;
    }
  }
  return { mod, alt, shift, key };
}

function formatBinding({ mod, alt, shift, key }: ParsedBinding): string {
  let out = "";
  if (mod) out += "Mod+";
  if (alt) out += "Alt+";
  if (shift) out += "Shift+";
  return out + key;
}

function codeKey(code: string): string | null {
  if (!code) return null;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (isFunctionKey(code)) return code;
  return CODE_KEYS.get(code) ?? null;
}

function validForScope(scope: ShortcutScope, parsed: ParsedBinding): boolean {
  if (scope === "annotator") return !parsed.mod && !parsed.alt && !parsed.shift;
  return parsed.mod || parsed.alt || isFunctionKey(parsed.key);
}

export function bindingOf(event: KeyboardEvent): string | null {
  if (!event || typeof event !== "object" || event.isComposing) return null;
  if (typeof event.getModifierState === "function" && event.getModifierState("AltGraph")) return null;
  const key = typeof event.key === "string" ? event.key : "";
  const code = typeof event.code === "string" ? event.code : "";
  let name: string | null = null;
  if (/^[A-Za-z]$/.test(key)) name = key.toUpperCase();
  else name = codeKey(code);
  if (!name && isKey(key)) name = key;
  if (!name) return null;
  let out = "";
  if (event.ctrlKey || event.metaKey) out += "Mod+";
  if (event.altKey) out += "Alt+";
  if (event.shiftKey) out += "Shift+";
  return out + name;
}

export function resolveShortcuts(overrides: unknown) {
  const current = new Map<string, string[]>();
  for (const shortcut of SHORTCUTS) current.set(shortcut.id, [...shortcut.keys]);
  const applied = new Map<string, string[]>();
  if (isPlainObject(overrides)) {
    for (const shortcut of SHORTCUTS) {
      if (!Object.prototype.hasOwnProperty.call(overrides, shortcut.id)) continue;
      const raw = overrides[shortcut.id];
      if (typeof raw !== "string") continue;
      let keys: string[];
      if (raw === "") {
        keys = [];
      } else {
        const parsed = parseBinding(raw);
        if (!parsed) continue;
        const canonical = formatBinding(parsed);
        if (RESERVED.has(canonical) || !validForScope(shortcut.scope, parsed)) continue;
        keys = [canonical];
      }
      applied.set(shortcut.id, keys);
      current.set(shortcut.id, keys);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const shortcut of SHORTCUTS) {
      if (!applied.has(shortcut.id)) continue;
      const keys = current.get(shortcut.id) as string[];
      if (!keys.length) continue;
      const clash = SHORTCUTS.some((other) => {
        if (other.id === shortcut.id || other.scope !== shortcut.scope) return false;
        const otherKeys = current.get(other.id) as string[];
        return keys.some((key) => otherKeys.includes(key));
      });
      if (!clash) continue;
      applied.delete(shortcut.id);
      current.set(shortcut.id, [...shortcut.keys]);
      changed = true;
    }
  }
  const lookup: Record<ShortcutScope, Map<string, ShortcutId>> = {
    note: new Map<string, ShortcutId>(),
    annotator: new Map<string, ShortcutId>(),
  };
  for (const shortcut of SHORTCUTS) {
    const table = lookup[shortcut.scope];
    for (const key of current.get(shortcut.id) as string[]) table.set(key, shortcut.id);
  }
  return {
    keysOf(id: ShortcutId): string[] {
      return [...(current.get(id) ?? [])];
    },
    actionFor(event: KeyboardEvent, scope: ShortcutScope = "note"): ShortcutId | null {
      const binding = bindingOf(event);
      if (!binding) return null;
      return lookup[scope]?.get(binding) ?? null;
    },
  };
}

export function checkBinding(id: ShortcutId, binding: string, overrides: unknown = {}): ShortcutCheck {
  const shortcut = SHORTCUTS.find((entry) => entry.id === id);
  if (!shortcut) return { ok: false, reason: "unknown" };
  if (binding === "") return { ok: true };
  const parsed = parseBinding(binding);
  if (!parsed) return { ok: false, reason: "parse" };
  const canonical = formatBinding(parsed);
  if (RESERVED.has(canonical)) return { ok: false, reason: "reserved" };
  if (!validForScope(shortcut.scope, parsed)) {
    return { ok: false, reason: shortcut.scope === "annotator" ? "single" : "modifier" };
  }
  const current = resolveShortcuts(overrides);
  for (const other of SHORTCUTS) {
    if (other.id === id || other.scope !== shortcut.scope) continue;
    if (current.keysOf(other.id).includes(canonical)) return { ok: false, reason: "taken", by: other.id };
  }
  return { ok: true };
}

export function shortcutLabel(binding: unknown, { isMac = false }: { isMac?: boolean } = {}): string {
  const parsed = parseBinding(binding);
  if (!parsed) return typeof binding === "string" ? binding : "";
  const { mod, alt, shift, key } = parsed;
  if (isMac) {
    let out = "";
    if (alt) out += "⌥";
    if (shift) out += "⇧";
    if (mod) out += "⌘";
    return out + key;
  }
  const parts: string[] = [];
  if (mod) parts.push("Ctrl");
  if (alt) parts.push("Alt");
  if (shift) parts.push("Shift");
  parts.push(key);
  return parts.join("+");
}

function menuKey(binding: unknown): string | null {
  const parsed = parseBinding(binding);
  if (!parsed) return null;
  const parts: string[] = [];
  if (parsed.mod) parts.push("CmdOrCtrl");
  if (parsed.alt) parts.push("Alt");
  if (parsed.shift) parts.push("Shift");
  parts.push(ACCELERATOR_KEYS[parsed.key] ?? parsed.key);
  return parts.join("+");
}

export function menuAccelerators(overrides: unknown) {
  const resolved = resolveShortcuts(overrides);
  const entries = [["new", "new"], ["open", "open"], ["save", "save"], ["save-as", "saveAs"]];
  const out: Record<string, string | null> = {};
  for (const [name, id] of entries) {
    const keys = resolved.keysOf(id);
    out[name] = keys.length ? menuKey(keys[0]) : null;
  }
  return out;
}

export function isMacPlatform(): boolean {
  const nav = globalThis.navigator;
  const text = `${nav?.platform ?? ""} ${nav?.userAgent ?? ""}`;
  return /mac/i.test(text);
}

export function createShortcuts(preferences: Pick<NoteHostPreferences, "get"> | null = null) {
  const isMac = isMacPlatform();
  let initialized = false;
  let lastSource: unknown = null;
  let resolved = resolveShortcuts(null);
  function refresh() {
    const source = preferences && typeof preferences.get === "function"
      ? preferences.get("shortcuts")
      : null;
    if (initialized && source === lastSource) return resolved;
    initialized = true;
    lastSource = source;
    resolved = resolveShortcuts(source);
    return resolved;
  }
  function label(id: ShortcutId): string {
    const [first] = refresh().keysOf(id);
    return first ? shortcutLabel(first, { isMac }) : "";
  }
  return {
    actionFor(event: KeyboardEvent, scope: ShortcutScope = "note"): ShortcutId | null {
      return refresh().actionFor(event, scope);
    },
    label,
    title(text: string, id: ShortcutId): string {
      const keys = label(id);
      return keys ? `${text} (${keys})` : text;
    },
  };
}

export type Shortcuts = ReturnType<typeof createShortcuts>;

export interface FileShortcutHandlers {
  new?: () => void;
  open?: () => void;
  save?: () => void;
  saveAs?: () => void;
}

export function runFileShortcut(
  event: KeyboardEvent,
  shortcuts: Pick<Shortcuts, "actionFor">,
  handlers: FileShortcutHandlers,
): boolean {
  if (event.defaultPrevented) return false;
  const action = shortcuts.actionFor(event);
  if (action !== "new" && action !== "open" && action !== "save" && action !== "saveAs") return false;
  const handler = handlers[action];
  if (typeof handler !== "function") return false;
  event.preventDefault();
  handler();
  return true;
}
