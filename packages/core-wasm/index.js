// ES module wrapper over the wasm-bindgen web build in ./pkg/ (generated, git-ignored).
// The archive, assets and history bundle always cross as Uint8Array; pack text fields cross as
// separate strings and only small metadata or threshold snapshots are JSON-stringified for Rust.
import initWasm, {
  assetBytes as wasmAssetBytes,
  bundleBytes as wasmBundleBytes,
  inspect as wasmInspect,
  limits as wasmLimits,
  open as wasmOpen,
  pack as wasmPack,
  sourceVersion as wasmSourceVersion,
  thresholdWarnings as wasmThresholdWarnings,
} from "./pkg/capynote_core_wasm.js";
import { checkArchiveSize, checkPackInputs } from "./budget.js";

export { checkArchiveSize, checkPackInputs, MEMORY_BUDGET_ERROR, MAX_BUFFER_ERROR } from "./budget.js";

export async function init(moduleOrPath) {
  if (typeof moduleOrPath === "undefined") return initWasm();
  return initWasm({ module_or_path: moduleOrPath });
}

export function open(bytes) {
  checkArchiveSize(bytes?.byteLength ?? 0, wasmLimits());
  return wasmOpen(bytes);
}

export function assetBytes(bytes, index) {
  checkArchiveSize(bytes?.byteLength ?? 0, wasmLimits());
  return wasmAssetBytes(bytes, index);
}

export function bundleBytes(bytes, index) {
  checkArchiveSize(bytes?.byteLength ?? 0, wasmLimits());
  return wasmBundleBytes(bytes, index);
}

export function inspect(bytes) {
  checkArchiveSize(bytes?.byteLength ?? 0, wasmLimits());
  return wasmInspect(bytes);
}

export function sourceVersion(bytes) {
  checkArchiveSize(bytes?.byteLength ?? 0, wasmLimits());
  return wasmSourceVersion(bytes);
}

export function limits() {
  return wasmLimits();
}

export function thresholdWarnings(before, after) {
  return wasmThresholdWarnings(JSON.stringify(before), JSON.stringify(after));
}

export function pack(input, assets = [], bundle) {
  if (input === null || typeof input !== "object") {
    throw new Error("datos de pack inválidos: se esperaba un objeto");
  }
  const { markdown, docJson, meta = "{}", ...metadata } = input;
  if (typeof markdown !== "string" || typeof docJson !== "string" || typeof meta !== "string") {
    throw new Error("datos de pack inválidos: markdown, docJson y meta deben ser texto");
  }
  const metadataJson = JSON.stringify(metadata);
  checkPackInputs(
    { markdown, docJson, meta, metadataJson, assets, bundle },
    wasmLimits(),
  );
  return wasmPack(markdown, docJson, meta, metadataJson, assets, bundle);
}
