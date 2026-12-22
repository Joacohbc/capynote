import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { excalidrawOffline } from "capynote-editor/vite";

const fromRoot = (path) => fileURLToPath(new URL(path, import.meta.url));
const appSrc = fromRoot("./src/");
const editorSrc = fromRoot("../../packages/editor/src/");

function packageAlias() {
  return {
    name: "capynote-package-alias",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!source.startsWith("@/")) return null;
      const normalizedImporter = importer?.replaceAll("\\", "/");
      const base = normalizedImporter?.includes("/packages/editor/") ? editorSrc : appSrc;
      return this.resolve(join(base, source.slice(2)), importer, { ...options, skipSelf: true });
    },
  };
}

function pwaPlugin(mode) {
  const single = mode === "single";
  const siteCsp = [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self'",
    "img-src 'self' blob: data:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

  return {
    name: "capynote-pwa",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        if (single) return html;
        if (html.includes('http-equiv="Content-Security-Policy"')) return html;
        const meta = `    <meta http-equiv="Content-Security-Policy" content="${siteCsp}" />`;
        if (/<meta charset="UTF-8"\s*\/?>/i.test(html)) {
          return html.replace(/(<meta charset="UTF-8"\s*\/?>)/i, `$1\n${meta}`);
        }
        return html.replace(/<head>/i, `<head>\n${meta}`);
      },
    },
    generateBundle(_options, bundle) {
      if (single) return;
      const shell = [
        "./index.html",
        "./icon.svg",
        "./manifest.webmanifest",
        ...Object.keys(bundle).filter((name) => !name.endsWith(".map") && name !== "sw.js" && !name.includes("Xiaolai")),
      ]
        .map((name) => (name.startsWith("./") ? name : `./${name}`))
        .filter((name, index, list) => list.indexOf(name) === index)
        .sort();
      const version = createHash("sha256").update(shell.join("\n")).digest("hex").slice(0, 12);
      const source = `// Generated app-shell service worker. No external origins.
const CACHE = "capynote-${version}";
const SHELL = ${JSON.stringify(shell, null, 2)};

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok && response.type === "basic") {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      }).catch(() => {
        if (request.mode === "navigate") return caches.match("./index.html");
        return Response.error();
      });
    }),
  );
});
`;
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

export default defineConfig(({ mode }) => {
  const single = mode === "single";
  return {
    base: "./",
    plugins: [packageAlias(), excalidrawOffline({ inlineFonts: single }), svelte(), pwaPlugin(mode)],
    resolve: {
      conditions: ["browser"],
    },
    build: single
      ? {
          target: "es2022",
          outDir: "dist/.single",
          emptyOutDir: true,
          // One file cannot fetch chunks, so code loaded on demand elsewhere is inlined here.
          rolldownOptions: { input: fromRoot("./index.html"), output: { codeSplitting: false } },
        }
      : {
          target: "es2022",
          outDir: "dist",
          emptyOutDir: true,
          rollupOptions: { input: fromRoot("./index.html") },
        },
    server: {
      host: "127.0.0.1",
    },
    preview: {
      host: "127.0.0.1",
    },
    test: {
      environment: "node",
    },
  };
});
