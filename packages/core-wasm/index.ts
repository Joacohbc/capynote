// ES module wrapper over the wasm-bindgen web build in ./pkg/ (generated, git-ignored).
// The archive, assets and history bundle always cross as Uint8Array; pack text fields cross as
// separate strings and only small metadata or threshold snapshots are JSON-stringified for Rust.
import initWasm, {
  assetBytes as wasmAssetBytes,
  bundleBytes as wasmBundleBytes,
  exportZip as wasmExportZip,
  inspect as wasmInspect,
  limits as wasmLimits,
  open as wasmOpen,
  pack as wasmPack,
  sourceVersion as wasmSourceVersion,
  thresholdWarnings as wasmThresholdWarnings,
} from "./pkg/carpinote_core_wasm.js";
import { checkArchiveSize, checkPackInputs } from "./budget.ts";
import type { InitInput, InitOutput } from "./pkg/carpinote_core_wasm.js";
import type { Inspection, Limits, OpenedArchive, PackInput, ThresholdSnapshot, ThresholdWarning } from "./types.ts";

export type * from "./types.ts";
export { checkArchiveSize, checkPackInputs, MEMORY_BUDGET_ERROR, MAX_BUFFER_ERROR } from "./budget.ts";

export async function init(moduleOrPath?: InitInput | Promise<InitInput>): Promise<InitOutput> {
  if (typeof moduleOrPath === "undefined") return initWasm();
  return initWasm({ module_or_path: moduleOrPath });
}

export function open(bytes: Uint8Array): OpenedArchive {
  checkArchiveSize(bytes?.byteLength ?? 0, wasmLimits());
  return wasmOpen(bytes);
}

export function assetBytes(bytes: Uint8Array, index: number): Uint8Array {
  checkArchiveSize(bytes?.byteLength ?? 0, wasmLimits());
  return wasmAssetBytes(bytes, index);
}

export function bundleBytes(bytes: Uint8Array, index: number): Uint8Array {
  checkArchiveSize(bytes?.byteLength ?? 0, wasmLimits());
  return wasmBundleBytes(bytes, index);
}

export function inspect(bytes: Uint8Array): Inspection {
  checkArchiveSize(bytes?.byteLength ?? 0, wasmLimits());
  return wasmInspect(bytes);
}

export function sourceVersion(bytes: Uint8Array): number {
  checkArchiveSize(bytes?.byteLength ?? 0, wasmLimits());
  return wasmSourceVersion(bytes);
}

export function limits(): Limits {
  return wasmLimits();
}

export function thresholdWarnings(before: ThresholdSnapshot, after: ThresholdSnapshot): ThresholdWarning[] {
  return wasmThresholdWarnings(JSON.stringify(before), JSON.stringify(after));
}

export function pack(input: PackInput, assets: Uint8Array[] = [], bundle?: Uint8Array | null): Uint8Array {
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

/** Plain zip with `nota.md` and `assets/`; `names` has the file name of each entry of `assets`. */
export function exportZip(markdown: string, names: string[], assets: Uint8Array[]): Uint8Array {
  checkPackInputs({ markdown, docJson: "", meta: "", metadataJson: "", assets }, wasmLimits());
  return wasmExportZip(markdown, names, assets);
}
