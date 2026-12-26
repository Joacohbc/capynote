import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = join(import.meta.dirname, "../../..");
const ROOTS = ["packages/editor/src", "apps/web/src", "apps/web/scripts", "apps/desktop/src"].map((root) => join(REPO, root));
const RELATIVE_IMPORT = /(?:\bfrom\s*|\b(?:import|importActual|mock)\s*\(\s*|\bimport\s+)["']\.{1,2}\//;

function sources(dir) {
  return readdirSync(dir).filter((name) => name !== "node_modules").flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(svelte|js|ts)$/.test(name) ? [path] : [];
  });
}

describe("imports", () => {
  it("use the @/ alias instead of relative paths", () => {
    const relativeImports = ROOTS.flatMap(sources).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .map((line, i) => [line, i + 1])
        .filter(([line]) => RELATIVE_IMPORT.test(line))
        .map(([line, n]) => `${relative(REPO, file)}:${n}: ${line.trim()}`),
    );
    expect(relativeImports).toEqual([]);
  });
});
