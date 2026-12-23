// Measures WASM save (pack) and open for a note with 20 attachments totaling 250 MiB.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { THRESHOLDS, reportMetric } from "./thresholds.mjs";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const wasmPath = join(rootDir, "packages/core-wasm/pkg/carpinote_core_wasm_bg.wasm");
if (!existsSync(wasmPath)) {
  console.error("missing packages/core-wasm/pkg/carpinote_core_wasm_bg.wasm; run pnpm --filter carpinote-core-wasm build first");
  process.exit(1);
}

const core = await import("../packages/core-wasm/index.ts");
await core.init(readFileSync(wasmPath));

const ATTACHMENT_COUNT = 20;
const TOTAL_BYTES = 250 * 1024 * 1024;
const attachmentBytes = TOTAL_BYTES / ATTACHMENT_COUNT;

function makeAttachment(seed) {
  const bytes = new Uint8Array(attachmentBytes);
  const chunk = new Uint8Array(64 * 1024);
  for (let index = 0; index < chunk.length; index += 1) {
    chunk[index] = (index * 31 + seed * 17 + (index >> 8)) & 0xff;
  }
  for (let offset = 0; offset < bytes.length; offset += chunk.length) {
    bytes.set(chunk.subarray(0, Math.min(chunk.length, bytes.length - offset)), offset);
  }
  return bytes;
}

const assets = [];
const assetMetadata = [];
const chipBlocks = [];
const markdownLines = [];
for (let index = 1; index <= ATTACHMENT_COUNT; index += 1) {
  const number = String(index).padStart(2, "0");
  const exportName = `${number}-attachment-${number}.png`;
  const bytes = makeAttachment(index);
  assets.push(bytes);
  assetMetadata.push({ exportName });
  const id = `c${index}`;
  chipBlocks.push({
    id: `b${index}`,
    type: "paragraph",
    children: [{
      type: "chip",
      id,
      archivePath: `assets/${exportName}`,
      assetName: exportName,
      caption: `Attachment ${number}`,
      width: 100,
      height: 100,
      sizeBytes: bytes.byteLength,
    }],
  });
  markdownLines.push(`![Attachment ${number}](assets/${exportName})`);
}

const title = "Bench 20 attachments";
const docJson = JSON.stringify({ version: 3, title, blocks: chipBlocks });
const meta = JSON.stringify({ version: 3, title });
const markdown = `${markdownLines.join("\n\n")}\n`;
const input = {
  markdown,
  docJson,
  meta,
  title,
  sourceVersion: 3,
  clockMs: 1700000000000,
  assets: assetMetadata,
};

console.log(`fixture: ${ATTACHMENT_COUNT} attachments, ${(TOTAL_BYTES / (1024 * 1024)).toFixed(0)} MiB`);

const packStarted = performance.now();
const packed = core.pack(input, assets);
const packMs = performance.now() - packStarted;
if (packed.byteLength <= TOTAL_BYTES) throw new Error("packed archive did not include the attachments");

const openStarted = performance.now();
const opened = core.open(packed);
const openMs = performance.now() - openStarted;
if (opened.sourceVersion !== 3) throw new Error("opened archive has the wrong sourceVersion");
if (opened.assets.length !== ATTACHMENT_COUNT) {
  throw new Error(`expected ${ATTACHMENT_COUNT} assets, got ${opened.assets.length}`);
}

reportMetric("save 20 attachments / 250 MiB", packMs, THRESHOLDS.save250MiBMs);
reportMetric("open 20 attachments / 250 MiB", openMs, THRESHOLDS.open250MiBMs);
console.log(`archive size: ${(packed.byteLength / (1024 * 1024)).toFixed(1)} MiB (informational)`);

// Drop references before exit so the large fixture does not linger during teardown.
assets.length = 0;
