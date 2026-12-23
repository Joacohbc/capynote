import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const appDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const configFile = join(appDir, "vite.config.js");
const distDir = join(appDir, "dist");
const singleDir = join(distDir, ".single");

function hashBase64(text) {
  return `sha256-${createHash("sha256").update(text, "utf8").digest("base64")}`;
}

function extractPattern(html, pattern) {
  return [...html.matchAll(pattern)].map((match) => ({ tag: match[0], file: match[1] }));
}

function escapeInline(text, tag) {
  return text.replace(new RegExp(`</${tag}`, "gi"), `<\\/${tag}`);
}

function inlineSingleHtml() {
  const indexPath = join(singleDir, "index.html");
  let html = readFileSync(indexPath, "utf8");
  const scripts = extractPattern(html, /<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/gi);
  const styles = extractPattern(html, /<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/gi);
  const wasmFiles = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.wasm$/.test(entry.name)) wasmFiles.push(path);
    }
  };
  walk(singleDir);
  if (scripts.length === 0) throw new Error("single build did not emit a script");
  if (wasmFiles.length !== 1) throw new Error(`single build expected one wasm file, found ${wasmFiles.length}`);

  const js = scripts.map((script) => escapeInline(
    readFileSync(resolve(singleDir, script.file.replace(/^\.\//, "")), "utf8"),
    "script",
  )).join("\n");
  const css = styles.map((style) => escapeInline(
    readFileSync(resolve(singleDir, style.file.replace(/^\.\//, "")), "utf8"),
    "style",
  )).join("\n");
  const wasmBase64 = readFileSync(wasmFiles[0]).toString("base64");

  html = html.replace(/<link\b[^>]*>/gi, "");
  html = html.replace(/<meta\b[^>]*http-equiv="Content-Security-Policy"[^>]*>\s*/gi, "");
  for (const script of scripts) html = html.replace(script.tag, "");
  for (const style of styles) html = html.replace(style.tag, "");

  const scriptHash = hashBase64(js);
  const styleHash = hashBase64(css);
  const csp = [
    "default-src 'none'",
    `script-src '${scriptHash}' 'wasm-unsafe-eval'`,
    `style-src '${styleHash}'`,
    "img-src blob: data:",
    "media-src blob: data:",
    "font-src data:",
    "connect-src data:",
    "worker-src blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

  html = html.replace(
    "</head>",
    () => `    <meta http-equiv="Content-Security-Policy" content="${csp}" />\n    <style>${css}</style>\n  </head>`,
  );
  html = html.replace(
    "</body>",
    () => `    <template id="carpinote-wasm" data-type="application/wasm">${wasmBase64}</template>\n    <script type="module">${js}</script>\n  </body>`,
  );
  writeFileSync(join(distDir, "carpinote.html"), html, "utf8");
}

function collectFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(path));
    else out.push(path);
  }
  return out;
}

function reportSizes() {
  console.log("\nBuild size report:");
  for (const file of collectFiles(distDir).sort()) {
    const raw = statSync(file).size;
    const gzip = /\.(html|js|css|wasm|webmanifest|svg)$/.test(file)
      ? gzipSync(readFileSync(file)).length
      : null;
    const gzipText = gzip === null ? "" : ` (${(gzip / 1024).toFixed(1)} KiB gzip)`;
    const rawText = raw >= 1024 ? `${(raw / 1024).toFixed(1)} KiB` : `${raw} B`;
    console.log(`  ${relative(appDir, file).padEnd(42)} ${rawText}${gzipText}`);
  }
}

mkdirSync(distDir, { recursive: true });
rmSync(singleDir, { recursive: true, force: true });

await build({ configFile, mode: "production" });
await build({ configFile, mode: "single" });
inlineSingleHtml();
rmSync(singleDir, { recursive: true, force: true });
reportSizes();
