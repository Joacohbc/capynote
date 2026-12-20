// UI language for the editor package. Spanish text is the source and the lookup key, so a
// translation call reads like the UI it renders; English lives in locales/en.js.
import en from "@/locales/en.js";

const DICTS = { en };
export const LANGUAGES = ["es", "en"];

let lang = "es";

/** `ui.language` ("es" | "en" | null = follow the system) → the language to use. */
export function resolveLang(setting, systemLang = globalThis.navigator?.language ?? "") {
  if (LANGUAGES.includes(setting)) return setting;
  return /^es\b/i.test(systemLang) ? "es" : "en";
}

export function setLang(next) {
  lang = LANGUAGES.includes(next) ? next : "es";
  if (globalThis.document) document.documentElement.lang = lang;
}

export const getLang = () => lang;

/** Translates Spanish source text; `{name}` placeholders take values from `params`. */
export function t(text, params = null) {
  const out = lang === "es" ? text : (DICTS[lang]?.[text] ?? text);
  if (!params) return out;
  return String(out).replace(/\{(\w+)\}/g, (match, key) => (key in params ? String(params[key]) : match));
}

/** Picks the singular or plural source text by `n`, then translates it with `n` available as {n}. */
export const tn = (n, one, many, params = {}) => t(n === 1 ? one : many, { n, ...params });

/** Hosts may supply their own `t`; components call it with the same (text, params) signature. */
export function createTranslator(host) {
  return (text, params = null) => (typeof host?.t === "function" ? host.t(text, params) : t(text, params));
}
