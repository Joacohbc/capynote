import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";
import en from "@/locales/en.ts";

const REPO = join(import.meta.dirname, "../../..");
const ROOTS = ["packages/editor/src", "apps/web/src", "apps/desktop/src"].map((root) => join(REPO, root));
const SKIPPED = /^(?:node_modules|locales|testing)$|\.test\.[jt]s$/;

function sources(dir) {
  return readdirSync(dir).filter((name) => !SKIPPED.test(name)).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(svelte|js|ts)$/.test(name) ? [[relative(REPO, path), readFileSync(path, "utf8")]] : [];
  });
}

const files = ROOTS.flatMap(sources);

it("has the English text of every translated literal", () => {
  const missing = files.flatMap(([path, text]) => [...text.matchAll(/\b(?:t|tr|translate)\(\s*"((?:[^"\\]|\\.)*)"/g)]
    .map(([, literal]) => JSON.parse(`"${literal}"`))
    .filter((literal) => !Object.hasOwn(en, literal))
    .map((literal) => `${path}: ${literal}`));
  expect(missing).toEqual([]);
});

it("keeps no translation that nothing uses", () => {
  const all = files.map(([, text]) => text).join("\n");
  // The desktop host completes these with the kind of media.
  const isBuilt = (key) => /^Este (?:video|audio) /.test(key);
  expect(Object.keys(en).filter((key) => !isBuilt(key) && !all.includes(JSON.stringify(key)))).toEqual([]);
});
