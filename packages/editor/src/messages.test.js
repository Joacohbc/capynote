// Every text of the Rust code and of the hosts must have an English version (P0/N10, AC8).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import en from "@/locales/en.ts";
import { setLang, translateMessage } from "@/i18n.ts";

const ROOT = join(import.meta.dirname, "../../..");
const SPANISH = /[áéíóúñ¿¡]|\b(el|la|los|las|un|una|de|del|que|se|con|sin|falta|ya|es)\b/i;
// Rust texts that are never shown: git data, HTTP headers, serde expectations and system errors.
const NOT_SHOWN = new Set([
  "a JSON field", "a JSON object key", "a JSON value", "too small", "too large", "# v2 git bundle",
  "tree ", "parent ", "author ", "committer ", "capy notes <notes@capy.local>", "Untitled Note",
  "not available in the requested format", "Accept: application/vnd.github+json", "carpinote: {error}", "{}: {error}",
  "{HISTORY_IDENTITY} {seconds} +0000", "{what}: {e}", "{what}: {}",
  "{main_hex} HEAD\\n{main_hex} refs/heads/main\\n{tip_hex} refs/capy/tip\\n\\n",
]);

function files(dir, pattern) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    if (["node_modules", "dist", "target", "pkg"].includes(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path, pattern);
    return pattern.test(name) && !/tests?\.(rs|js)$/.test(name) ? [path] : [];
  });
}

function rustTexts() {
  const sources = [...files(join(ROOT, "crates"), /\.rs$/), ...files(join(ROOT, "apps/desktop/src-tauri/src"), /\.rs$/)]
    .filter((path) => !/[\\/](tests|examples|benches)[\\/]/.test(path) && !path.endsWith("locale.rs"));
  const found = new Map();
  for (const path of sources) {
    const code = readFileSync(path, "utf8").replaceAll("\r\n", "\n").split("#[cfg(test)]\nmod tests")[0].replace(/^\s*\/\/.*$/gm, "");
    for (const [, text] of code.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)) {
      if (!text.includes(" ") || !/\p{L}{3}/u.test(text) || NOT_SHOWN.has(text)) continue;
      found.set(text, relative(ROOT, path));
    }
  }
  return found;
}

const filled = (text) => {
  let n = 0;
  return text.replace(/\{[^{}]*\}/g, () => `x${++n}`);
};

describe("messages in English", () => {
  afterEach(() => setLang("es"));

  it("translates every text that Rust returns", () => {
    setLang("en");
    const texts = rustTexts();
    expect(texts.size).toBeGreaterThan(200);
    const wrong = [...texts].flatMap(([text, file]) => {
      const message = filled(text);
      const out = translateMessage(message);
      const values = message.match(/x\d+/g) ?? [];
      const isTranslated = out !== message && !SPANISH.test(out) && values.every((value) => out.includes(value));
      return isTranslated ? [] : [`${file}: ${text} → ${out}`];
    });
    expect(wrong).toEqual([]);
  });

  it("translates every text of the web and desktop hosts", () => {
    const wrong = [];
    for (const path of [...files(join(ROOT, "apps/web/src"), /\.(js|ts|svelte)$/), ...files(join(ROOT, "apps/desktop/src"), /\.(js|ts)$/)]) {
      const code = readFileSync(path, "utf8").replace(/^\s*\/\/.*$/gm, "");
      for (const [, text] of code.matchAll(/\b(?:t|tr|translate)\(\s*"((?:[^"\\]|\\.)*)"/g)) {
        if (!(text in en)) wrong.push(`${relative(ROOT, path)}: ${text}`);
      }
      for (const [, quote, text] of code.matchAll(/new Error\(\s*(["`])((?:(?!\1)[^\\]|\\.)*)\1/g)) {
        wrong.push(`${relative(ROOT, path)}: error without t(): ${quote}${text}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("translates the cause inside a message and keeps names and system errors", () => {
    setLang("en");
    const out = translateMessage("no se puede leer la nota: el adjunto está vacío.png: Permission denied (os error 13)");
    expect(out).toContain("el adjunto está vacío.png: Permission denied (os error 13)");
    expect(SPANISH.test(translateMessage("historial inválido: falta note.md"))).toBe(false);
    expect(translateMessage("no se puede leer la nota: historial inválido: falta note.md")).not.toMatch(/falta|inválido/);
    expect(translateMessage("Permission denied (os error 13)")).toBe("Permission denied (os error 13)");
    expect(translateMessage("la nota .*+?^${}()|[] no existe")).toBe("la nota .*+?^${}()|[] no existe");
  });

  it("returns the Spanish text unchanged in Spanish", () => {
    expect(translateMessage("la nota está vacía")).toBe("la nota está vacía");
  });
});
