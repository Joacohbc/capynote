import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

const appDir = resolve(import.meta.dirname, "..");
const distDir = join(appDir, "dist");
const singlePath = join(distDir, "carpinote.html");

function sha256(text) {
  return `sha256-${createHash("sha256").update(text, "utf8").digest("base64")}`;
}

function allFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? allFiles(path) : [path];
  });
}

describe("static web build output", () => {
  it("ships a self-contained carpinote.html with hashed CSP and inline WASM", () => {
    expect(existsSync(singlePath), "run pnpm --filter carpinote-web build before tests").toBe(true);
    const html = readFileSync(singlePath, "utf8");
    const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html);
    expect(meta).not.toBeNull();
    const csp = meta[1];
    expect(csp).toContain("'wasm-unsafe-eval'");
    expect(csp).toContain("worker-src blob:");
    expect(csp).toContain("font-src data:");
    expect(csp).toContain("connect-src data:");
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

    const template = /<template id="carpinote-wasm"[^>]*>([A-Za-z0-9+/=]+)<\/template>/.exec(html);
    expect(template).not.toBeNull();
    expect(template[1].length).toBeGreaterThan(100_000);

    // Excalidraw keeps embeddable templates as script string literals, never live HTML attributes.
    expect(markup).not.toMatch(/\b(?:src|href|action)\s*=\s*["'](?:https?:)?\/\//i);
    expect(html).not.toMatch(/url\(\s*["']?(?:https?:)?\/\//i);
    expect(html).not.toMatch(/@import\s+(?:url\()?\s*["']?(?:https?:)?\/\//i);
    expect(markup).not.toMatch(/<script\b[^>]*\bsrc=/i);
    expect(markup).not.toMatch(/<link\b[^>]*>/i);
    expect(html).not.toMatch(/\b(?:XMLHttpRequest|WebSocket|EventSource|importScripts|sendBeacon)\b/);
    expect(html).not.toMatch(/fetch\(\s*["'](?:https?:)?\/\//i);
    // Remaining http(s) strings are diagnostics, namespaces or the default link scheme, never requests.
    // These are the exact hosts left by Excalidraw and its React runtime; keep the list explicit.
    const diagnosticHosts = new Set([
      "app.excalidraw.com",
      "discord.gg",
      "docs.excalidraw.com",
      "embed.reddit.com",
      "example.com",
      "excalidraw-room-persistence.firebaseio.com",
      "giphy.com",
      "gist.github.com",
      "github.com",
      "json.excalidraw.com",
      "libraries.excalidraw.com",
      "mermaid.js.org",
      "oss-ai.excalidraw.com",
      "oss-collab.excalidraw.com",
      "platform.twitter.com",
      "player.vimeo.com",
      "plus.excalidraw.com",
      "react.dev",
      "reddit.com",
      "rolldown.rs",
      "svelte.dev",
      "twitter.com",
      "us-central1-excalidraw-room-persistence.cloudfunctions.net",
      "www.figma.com",
      "www.w3.org",
      "www.youtube.com",
      "x.com",
      "youtube.com",
    ]);
    const exactLiterals = new Set(["https://", "https://…"]);
    const literals = [...html.matchAll(/https?:\/\/[^\s"'<>`)]*/gi)].map((match) => match[0]);
    const hostOf = (url) => {
      try { return new URL(url).host; } catch { return null; }
    };
    expect(literals.filter((url) => !exactLiterals.has(url) && !diagnosticHosts.has(hostOf(url)))).toEqual([]);
  });

  it("ships no esm.sh fallback and does not load the Excalidraw chunk from index.html", () => {
    expect(existsSync(distDir), "run pnpm --filter carpinote-web build before tests").toBe(true);
    const esmFiles = allFiles(distDir).filter((file) => readFileSync(file).includes(Buffer.from("esm.sh")));
    expect(esmFiles).toEqual([]);
    const assetsDir = join(distDir, "assets");
    const excalidrawChunks = readdirSync(assetsDir).filter((name) => /^excalidraw-.*\.js$/.test(name));
    expect(excalidrawChunks.length).toBeGreaterThan(0);
    const index = readFileSync(join(distDir, "index.html"), "utf8");
    expect(index).not.toContain("excalidraw-");
    for (const chunk of excalidrawChunks) expect(index).not.toContain(chunk);
    const fontData = allFiles(assetsDir)
      .filter((file) => /\.(?:js|css)$/.test(file))
      .filter((file) => /data:font\/woff2;base64,[A-Za-z0-9+/=]{8,}/.test(readFileSync(file, "utf8")));
    expect(fontData).toEqual([]);
  });

  it("cannot show the HTML that an iframe element of a drawing carries", () => {
    const scripts = [singlePath, ...allFiles(join(distDir, "assets")).filter((file) => file.endsWith(".js"))];
    for (const file of scripts) expect(readFileSync(file, "utf8").includes("Excalidraw Embedded Content"), file).toBe(false);
  });

  it("leaves out Liberation Sans, whose bundled version is not under a permissive license", () => {
    const names = allFiles(distDir).filter((file) => /liberation/i.test(file));
    expect(names).toEqual([]);
    const font = readFileSync(createRequire(join(appDir, "../../packages/editor/package.json"))
      .resolve("@excalidraw/excalidraw").replace(/index\.js$/, "fonts/Liberation/LiberationSans-Regular.woff2"));
    expect(readFileSync(singlePath, "utf8").includes(font.toString("base64").slice(0, 400))).toBe(false);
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
    expect(sw).toContain("cache.addAll(SHELL.map(");
    expect(sw).toContain("./index.html");
    expect(sw).toContain("./manifest.webmanifest");
    expect(sw).toContain(".wasm");
    expect(sw).not.toMatch(/https?:\/\//i);
    const shell = JSON.parse(/const SHELL = (\[[\s\S]*?\]);/.exec(sw)?.[1] ?? "null");
    expect(Array.isArray(shell)).toBe(true);
    // Chinese, Japanese and Korean text uses the font of the system.
    expect(readdirSync(join(distDir, "assets")).filter((name) => name.toLowerCase().includes("xiaolai"))).toEqual([]);
  });

  it("reports the sizes of the built artifacts", () => {
    const html = readFileSync(singlePath);
    const wasmPath = join(appDir, "../../packages/core-wasm/pkg/carpinote_core_wasm_bg.wasm");
    const wasm = readFileSync(wasmPath);
    expect(statSync(singlePath).size).toBeGreaterThan(wasm.byteLength);
    console.log(
      `build sizes: carpinote.html ${(html.byteLength / 1024).toFixed(1)} KiB raw / ${(gzipSync(html).length / 1024).toFixed(1)} KiB gzip; `
      + `wasm ${(wasm.byteLength / 1024).toFixed(1)} KiB raw / ${(gzipSync(wasm).length / 1024).toFixed(1)} KiB gzip`,
    );
  });
});
