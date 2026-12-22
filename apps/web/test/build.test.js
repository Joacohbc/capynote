import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

const appDir = resolve(import.meta.dirname, "..");
const distDir = join(appDir, "dist");
const singlePath = join(distDir, "capynote.html");

function sha256(text) {
  return `sha256-${createHash("sha256").update(text, "utf8").digest("base64")}`;
}

describe("static web build output", () => {
  it("ships a self-contained capynote.html with hashed CSP and inline WASM", () => {
    expect(existsSync(singlePath), "run pnpm --filter capynote-web build before tests").toBe(true);
    const html = readFileSync(singlePath, "utf8");
    const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html);
    expect(meta).not.toBeNull();
    const csp = meta[1];
    expect(csp).toContain("'wasm-unsafe-eval'");
    expect(csp).toContain("worker-src blob:");
    expect(csp).not.toMatch(/https?:|\*/);

    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    // Bundled code may contain "<style>" inside its strings, so tags are checked without the scripts.
    const markup = scripts.reduce((rest, [script]) => rest.replace(script, () => ""), html);
    const styles = [...markup.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)];
    expect(scripts.length).toBeGreaterThan(0);
    expect(styles.length).toBeGreaterThan(0);
    for (const [, attrs, body] of scripts) {
      expect(attrs).not.toMatch(/\bsrc=/i);
      expect(csp).toContain(`'${sha256(body)}'`);
    }
    for (const [, body] of styles) {
      expect(csp).toContain(`'${sha256(body)}'`);
    }

    const template = /<template id="capynote-wasm"[^>]*>([A-Za-z0-9+/=]+)<\/template>/.exec(html);
    expect(template).not.toBeNull();
    expect(template[1].length).toBeGreaterThan(100_000);

    expect(html).not.toMatch(/\b(?:src|href|action)\s*=\s*["'](?:https?:)?\/\//i);
    expect(html).not.toMatch(/url\(\s*["']?(?:https?:)?\/\//i);
    expect(html).not.toMatch(/@import\s+(?:url\()?\s*["']?(?:https?:)?\/\//i);
    expect(html).not.toMatch(/<script\b[^>]*\bsrc=/i);
    expect(markup).not.toMatch(/<link\b[^>]*>/i);
    expect(html).not.toMatch(/\b(?:XMLHttpRequest|WebSocket|EventSource|importScripts|sendBeacon)\b/);
    expect(html).not.toMatch(/fetch\(\s*["'](?:https?:)?\/\//i);
    // Remaining http(s) strings are diagnostics (Mermaid explains links with example.com)/namespaces/default link scheme, never requests.
    const allowed = /^(?:https:\/\/svelte\.dev\/e\/[\w]+|https:\/\/github\.com\/sveltejs\/svelte,$|https?:\/\/www\.w3\.org\/|https:\/\/(?:example\.com|…)$|https:\/\/$)/;
    const literals = [...html.matchAll(/https?:\/\/[^\s"'<>`)]*/gi)].map((match) => match[0]);
    expect(literals.filter((url) => !allowed.test(url))).toEqual([]);
  });

  it("ships the PWA manifest, service worker and index with a no-external-origin CSP", () => {
    const indexPath = join(distDir, "index.html");
    expect(existsSync(indexPath), "missing dist/index.html").toBe(true);
    const index = readFileSync(indexPath, "utf8");
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(index)?.[1] ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("'wasm-unsafe-eval'");
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).not.toMatch(/https?:|\*/);

    const manifest = JSON.parse(readFileSync(join(distDir, "manifest.webmanifest"), "utf8"));
    expect(manifest.start_url).toBe("./");
    expect(JSON.stringify(manifest)).not.toMatch(/https?:/i);

    const sw = readFileSync(join(distDir, "sw.js"), "utf8");
    expect(sw).toContain("caches.open(CACHE)");
    expect(sw).toContain("cache.addAll(SHELL)");
    expect(sw).toContain("./index.html");
    expect(sw).toContain("./manifest.webmanifest");
    expect(sw).toContain(".wasm");
    expect(sw).not.toMatch(/https?:\/\//i);
  });

  it("reports the sizes of the built artifacts", () => {
    const html = readFileSync(singlePath);
    const wasmPath = join(appDir, "../../packages/core-wasm/pkg/capynote_core_wasm_bg.wasm");
    const wasm = readFileSync(wasmPath);
    expect(statSync(singlePath).size).toBeGreaterThan(wasm.byteLength);
    console.log(
      `build sizes: capynote.html ${(html.byteLength / 1024).toFixed(1)} KiB raw / ${(gzipSync(html).length / 1024).toFixed(1)} KiB gzip; `
      + `wasm ${(wasm.byteLength / 1024).toFixed(1)} KiB raw / ${(gzipSync(wasm).length / 1024).toFixed(1)} KiB gzip`,
    );
  });
});
