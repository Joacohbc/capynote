// @vitest-environment happy-dom
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import en from "@/locales/en.ts";
import { LANGUAGES, createTranslator, getLang, resolveLang, setLang, t, tn } from "@/i18n.ts";

const SRC = import.meta.dirname;

function sources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(svelte|js|ts)$/.test(name) && !name.includes(".test.") ? [path] : [];
  });
}

function usedKeys() {
  const keys = new Map();
  const literal = /"((?:[^"\\]|\\.)*)"/y;
  for (const file of sources(SRC)) {
    const text = readFileSync(file, "utf8");
    for (const call of text.matchAll(/\btn?\(/g)) {
      let at = call.index + call[0].length;
      const isPlural = call[0].startsWith("tn");
      if (isPlural) at = text.indexOf(",", at) + 1;
      for (let n = 0; n < (isPlural ? 2 : 1); n++) {
        while (text[at] === " ") at++;
        literal.lastIndex = at;
        const m = literal.exec(text);
        if (!m) break;
        keys.set(JSON.parse(`"${m[1]}"`), file.slice(SRC.length + 1));
        at = literal.lastIndex;
        while (text[at] === " " || text[at] === ",") at++;
      }
    }
  }
  return keys;
}

describe("i18n", () => {
  afterEach(() => setLang("es"));

  it("has an English text for every Spanish string the UI translates", () => {
    const missing = [...usedKeys()].filter(([key]) => !(key in en)).map(([key, file]) => `${file}: ${key}`);
    expect(missing).toEqual([]);
  });

  it("keeps the same placeholders in both languages", () => {
    const names = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
    const wrong = Object.entries(en).filter(([es, text]) => names(es) !== names(text)).map(([es]) => es);
    expect(wrong).toEqual([]);
  });

  it("follows the system language unless one is chosen", () => {
    expect(resolveLang(null, "es-UY")).toBe("es");
    expect(resolveLang(null, "en-US")).toBe("en");
    expect(resolveLang(null, "de-DE")).toBe("en");
    expect(resolveLang("es", "en-US")).toBe("es");
    expect(resolveLang("fr", "es-AR")).toBe("es");
  });

  it("lists the languages with their own names", () => {
    expect(LANGUAGES).toEqual([{ id: "es", name: "Español" }, { id: "en", name: "English" }]);
  });

  it("translates and fills placeholders", () => {
    expect(t("Adjuntos")).toBe("Adjuntos");
    setLang("en");
    expect(getLang()).toBe("en");
    expect(t("Adjuntos")).toBe("Attachments");
    expect(t("Cargando…")).toBe("Loading…");
    expect(t("Adjuntos: {n} (umbral {limit})", { n: 3, limit: 20 })).toBe("Attachments: 3 (threshold 20)");
    expect(tn(1, "{n} línea", "{n} líneas")).toBe("1 line");
    expect(tn(3, "{n} línea", "{n} líneas")).toBe("3 lines");
    expect(t("texto sin traducir")).toBe("texto sin traducir");
    setLang("es");
    expect(tn(1, "{n} línea", "{n} líneas")).toBe("1 línea");
    expect(tn(3, "{n} línea", "{n} líneas")).toBe("3 líneas");
  });

  it("calls tn() with the count first, never a literal", () => {
    const misuse = sources(SRC).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/\btn\(\s*["'`]/g)].map(() => file.slice(SRC.length + 1)),
    );
    expect(misuse).toEqual([]);
  });

  it("lets a host provide its own translator", () => {
    const custom = createTranslator({ t: (text) => `xx:${text}` });
    expect(custom("Guardar")).toBe("xx:Guardar");
    expect(createTranslator({})("Guardar")).toBe("Guardar");
  });
});
