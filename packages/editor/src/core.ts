// Format operations always go through packages/core-wasm. This adapter initializes the WASM once,
// caches `limits()` (the single owner of every threshold and extension list) and exposes the
// injectable API used by NoteEditor so tests can observe `pack` inputs without mocking modules.
import {
  assetBytes as wasmAssetBytes,
  bundleBytes as wasmBundleBytes,
  checkArchiveSize as wasmCheckArchiveSize,
  exportZip as wasmExportZip,
  init as wasmInit,
  inspect as wasmInspect,
  limits as wasmLimits,
  open as wasmOpen,
  pack as wasmPack,
  thresholdWarnings as wasmThresholdWarnings,
} from "carpinote-core-wasm";
import type { Limits, MemoryCeilings, PackInput, ThresholdSnapshot } from "carpinote-core-wasm";
import { translateError } from "@/i18n.ts";

let initPromise: ReturnType<typeof wasmInit> | null = null;
let cachedLimits: Limits | null = null;

function callCore<Args extends unknown[], Result>(fn: (...args: Args) => Result, ...args: Args): Result {
  try {
    return fn(...args);
  } catch (error) {
    throw translateError(error);
  }
}

/** Loads the WASM module once. Hosts call this before mounting the editor or let it load on first open. */
export async function initCore(source?: Parameters<typeof wasmInit>[0]): Promise<Limits> {
  if (cachedLimits) return cachedLimits;
  try {
    initPromise ??= source === undefined ? wasmInit() : wasmInit(source);
    await initPromise;
  } catch (error) {
    initPromise = null;
    throw translateError(error);
  }
  cachedLimits = callCore(wasmLimits);
  return cachedLimits;
}

export const isCoreReady = () => cachedLimits !== null;

/** Core thresholds and extension lists, available after `initCore`. */
export function limits(): Limits {
  if (!cachedLimits) throw new Error("el núcleo no está inicializado");
  return cachedLimits;
}

export function open(bytes: Uint8Array) {
  return callCore(wasmOpen, bytes);
}

export function inspect(bytes: Uint8Array) {
  return callCore(wasmInspect, bytes);
}

export function pack(input: PackInput, assets: Uint8Array[] = [], bundle?: Uint8Array | null) {
  return callCore(wasmPack, input, assets, bundle);
}

export function exportZip(markdown: string, names: string[], assets: Uint8Array[]) {
  return callCore(wasmExportZip, markdown, names, assets);
}

export function assetBytes(bytes: Uint8Array, index: number) {
  return callCore(wasmAssetBytes, bytes, index);
}

export function bundleBytes(bytes: Uint8Array, index: number) {
  return callCore(wasmBundleBytes, bytes, index);
}

export function thresholdWarnings(before: ThresholdSnapshot, after: ThresholdSnapshot) {
  return callCore(wasmThresholdWarnings, before, after);
}

export function checkArchiveSize(byteLength: number, limits: MemoryCeilings) {
  return callCore(wasmCheckArchiveSize, byteLength, limits);
}

/** Default note-format API; NoteEditor accepts a replacement with this shape (used by tests). */
export const defaultCore = Object.freeze({
  init: initCore,
  limits,
  open,
  inspect,
  pack,
  exportZip,
  assetBytes,
  bundleBytes,
  thresholdWarnings,
  checkArchiveSize,
});

/** Note-format API that NoteEditor uses and tests can replace. */
export type Core = Omit<typeof defaultCore, "init" | "checkArchiveSize">
  & Partial<Pick<typeof defaultCore, "init" | "checkArchiveSize">>;
