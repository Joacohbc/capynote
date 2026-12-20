// Format operations always go through packages/core-wasm. This adapter initializes the WASM once,
// caches `limits()` (the single owner of every threshold and extension list) and exposes the
// injectable API used by NoteEditor so tests can observe `pack` inputs without mocking modules.
import {
  assetBytes as wasmAssetBytes,
  bundleBytes as wasmBundleBytes,
  checkArchiveSize as wasmCheckArchiveSize,
  init as wasmInit,
  inspect as wasmInspect,
  limits as wasmLimits,
  open as wasmOpen,
  pack as wasmPack,
  thresholdWarnings as wasmThresholdWarnings,
} from "capynote-core-wasm";

let initPromise = null;
let cachedLimits = null;

/** Loads the WASM module once. Hosts call this before mounting the editor or let it load on first open. */
export async function initCore(source) {
  if (cachedLimits) return cachedLimits;
  initPromise ??= source === undefined ? wasmInit() : wasmInit(source);
  try {
    await initPromise;
  } catch (error) {
    initPromise = null;
    throw error;
  }
  cachedLimits = wasmLimits();
  return cachedLimits;
}

export const isCoreReady = () => cachedLimits !== null;

/** Core thresholds and extension lists, available after `initCore`. */
export function limits() {
  if (!cachedLimits) throw new Error("el núcleo no está inicializado");
  return cachedLimits;
}

export function open(bytes) {
  return wasmOpen(bytes);
}

export function inspect(bytes) {
  return wasmInspect(bytes);
}

export function pack(input, assets = [], bundle) {
  return wasmPack(input, assets, bundle);
}

export function assetBytes(bytes, index) {
  return wasmAssetBytes(bytes, index);
}

export function bundleBytes(bytes, index) {
  return wasmBundleBytes(bytes, index);
}

export function thresholdWarnings(before, after) {
  return wasmThresholdWarnings(before, after);
}

export function checkArchiveSize(byteLength, limits) {
  return wasmCheckArchiveSize(byteLength, limits);
}

/** Default note-format API; NoteEditor accepts a replacement with this shape (used by tests). */
export const defaultCore = Object.freeze({
  init: initCore,
  limits,
  open,
  inspect,
  pack,
  assetBytes,
  bundleBytes,
  thresholdWarnings,
  checkArchiveSize,
});
