import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = import.meta.dirname;

function sources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(svelte|css|js|ts)$/.test(name) && !name.includes(".test.") && !name.startsWith("memoryHost.") ? [path] : [];
  });
}

describe("design and host boundaries", () => {
  it("keeps color literals in theme.css and uses --cn-* tokens in components", () => {
    const offenders = sources(SRC)
      .filter((file) => relative(SRC, file) !== "theme.css")
      .filter((file) => /\.(svelte|css)$/.test(file))
      .flatMap((file) =>
        readFileSync(file, "utf8")
          .split("\n")
          .map((line, index) => [line, index + 1])
          .filter(([line]) => /#[0-9a-fA-F]{3,8}\b/.test(line) || /\brgba?\(/.test(line))
          .map(([line, number]) => `${relative(SRC, file)}:${number}: ${line.trim()}`),
      );
    expect(offenders).toEqual([]);
  });

  it("paints every select with the shared style, not the native one", () => {
    const selects = sources(SRC)
      .filter((file) => file.endsWith(".svelte"))
      .flatMap((file) => readFileSync(file, "utf8").match(/<select\b[^>]*/g) ?? []);
    expect(selects.length).toBeGreaterThan(0);
    expect(selects.filter((tag) => !tag.includes('class="cn-select"'))).toEqual([]);
  });

  it("never imports Tauri, capy, node fs or fetches the network from package sources", () => {
    const forbidden = /\b(?:fetch\(|XMLHttpRequest|WebSocket|localStorage|@tauri-apps\/|node:fs|from\s+["']capy(?:\/|["']))/;
    const offenders = sources(SRC)
      .filter((file) => !/\.test\.[jt]s$/.test(file))
      .flatMap((file) =>
        readFileSync(file, "utf8")
          .split("\n")
          .map((line, index) => [line, index + 1])
          .filter(([line]) => forbidden.test(line) && !line.trim().startsWith("//"))
          .map(([line, number]) => `${relative(SRC, file)}:${number}: ${line.trim()}`),
      );
    expect(offenders).toEqual([]);
  });
});
