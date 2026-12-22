// UI language for the editor package. Spanish text is the source and the lookup key, so a
// translation call reads like the UI it renders; English lives in locales/en.ts.
import { createSubscriber } from "svelte/reactivity";
import en from "@/locales/en.ts";
import messagesEn from "@/locales/messages.en.ts";
import type { Language, NoteHost, Translate, TranslateParams } from "@/host.ts";

interface MessageTemplate {
  regex: RegExp;
  target: string;
  literalLength: number;
}

interface MessageTable {
  exact: Map<string, string>;
  templates: MessageTemplate[];
}

const DICTS: Partial<Record<Language, Record<string, string>>> = { en };
const MESSAGE_DICTS: Partial<Record<Language, Record<string, string>>> = { en: messagesEn };
export const LANGUAGES: { id: Language; name: string }[] = [{ id: "es", name: "Español" }, { id: "en", name: "English" }];
const IDS: Set<unknown> = new Set(LANGUAGES.map((language) => language.id));
const MESSAGE_TABLES = new Map<Language, MessageTable>();
const PLACEHOLDER = /\{[^{}]*\}/g;
const MAX_MESSAGE_DEPTH = 16;

let lang: Language = "es";
const updates = new Set<() => void>();
const subscribe = createSubscriber((update) => {
  updates.add(update);
  return () => updates.delete(update);
});

function notify() {
  for (const update of [...updates]) update();
}

/** `ui.language` ("es" | "en" | null = follow the system) → the language to use. */
export function resolveLang(setting: unknown, systemLang: unknown = globalThis.navigator?.language ?? ""): Language {
  if (IDS.has(setting)) return setting as Language;
  const base = String(systemLang ?? "").trim().toLowerCase().split(/[-_]/)[0];
  return IDS.has(base) ? base as Language : "en";
}

export function setLang(next: unknown): void {
  const value: Language = IDS.has(next) ? next as Language : "es";
  const changed = value !== lang;
  lang = value;
  if (globalThis.document) document.documentElement.lang = lang;
  if (changed) notify();
}

export function getLang(): Language {
  subscribe();
  return lang;
}

/** Translates Spanish source text; `{name}` placeholders take values from `params`. */
export function t(text: string, params: TranslateParams = null): string {
  const current = getLang();
  const out = current === "es" ? text : (DICTS[current]?.[text] ?? text);
  if (!params) return out;
  return String(out).replace(/\{(\w+)\}/g, (match: string, key: string) => (key in params ? String(params[key]) : match));
}

/** Picks the singular or plural source text by `n`, then translates it with `n` available as {n}. */
export const tn = (n: number, one: string, many: string, params: TranslateParams = {}): string => t(n === 1 ? one : many, { n, ...params });

/** Translates the message of a caught error, which keeps being the same string or Error. */
export function translateError(error: unknown): unknown {
  if (typeof error === "string") return translateMessage(error);
  if (error instanceof Error) error.message = translateMessage(error.message);
  return error;
}

/** Hosts may supply their own `t`; components call it with the same (text, params) signature. */
export function createTranslator(host: Pick<NoteHost, "t"> | null | undefined): Translate {
  return (text: string, params: TranslateParams = null) => (typeof host?.t === "function" ? host.t(text, params) : t(text, params));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compileMessageTable(dict: Record<string, string>): MessageTable {
  const exact = new Map<string, string>();
  const templates: MessageTemplate[] = [];
  for (const [source, target] of Object.entries(dict)) {
    const matches = [...source.matchAll(PLACEHOLDER)];
    if (!matches.length) {
      exact.set(source, target);
      continue;
    }
    let pattern = "^";
    let last = 0;
    let literalLength = 0;
    for (const match of matches) {
      const literal = source.slice(last, match.index);
      pattern += escapeRegExp(literal);
      literalLength += literal.length;
      pattern += "([\\s\\S]*?)";
      last = match.index + match[0].length;
    }
    const tail = source.slice(last);
    pattern += `${escapeRegExp(tail)}$`;
    literalLength += tail.length;
    templates.push({ regex: new RegExp(pattern), target, literalLength });
  }
  templates.sort((a, b) => b.literalLength - a.literalLength);
  return { exact, templates };
}

function translateKnownMessage(table: MessageTable, text: string, depth: number): string {
  if (depth > MAX_MESSAGE_DEPTH) return text;
  const direct = table.exact.get(text);
  if (direct !== undefined) return direct;
  for (const template of table.templates) {
    const match = template.regex.exec(text);
    if (!match) continue;
    return template.target.replace(/\{(\d+)\}/g, (placeholder: string, index: string) => {
      const value = match[Number(index)];
      return value === undefined ? placeholder : translateKnownMessage(table, value, depth + 1);
    });
  }
  return text;
}

/** Translates a Rust message of the current language, keeping names and system errors intact. */
export function translateMessage(text: string): string;
export function translateMessage(text: unknown): unknown;
export function translateMessage(text: unknown): unknown {
  if (typeof text !== "string" || lang === "es") return text;
  const dict = MESSAGE_DICTS[lang];
  if (!dict) return text;
  let table = MESSAGE_TABLES.get(lang);
  if (!table) {
    table = compileMessageTable(dict);
    MESSAGE_TABLES.set(lang, table);
  }
  return translateKnownMessage(table, text, 0);
}
