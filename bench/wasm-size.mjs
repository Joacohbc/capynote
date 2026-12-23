// Enforces the 300 KiB gzip budget for the generated carpinote-core WASM artifact.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { THRESHOLDS, reportMetric } from "./thresholds.mjs";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const wasmPath = join(rootDir, "packages/core-wasm/pkg/carpinote_core_wasm_bg.wasm");

if (!existsSync(wasmPath)) {
  console.error("missing packages/core-wasm/pkg/carpinote_core_wasm_bg.wasm; run pnpm --filter carpinote-core-wasm build first");
  process.exit(1);
}

const bytes = readFileSync(wasmPath);
const gzip = gzipSync(bytes).length;
console.log(`wasm size: ${statSync(wasmPath).size} bytes raw, ${gzip} bytes gzip`);
reportMetric("wasm gzip size", gzip, THRESHOLDS.wasmGzipBytes, "bytes");
