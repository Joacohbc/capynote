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
import { translateError } from "@/i18n.js";

let initPromise = null;
let cachedLimits = null;

function callCore(fn, ...args) {
  try {
    return fn(...args);
  } catch (error) {
    throw translateError(error);
  }
}

/** Loads the WASM module once. Hosts call this before mounting the editor or let it load on first open. */
export async function initCore(source) {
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
export function limits() {
  if (!cachedLimits) throw new Error("el núcleo no está inicializado");
  return cachedLimits;
}

export function open(bytes) {
  return callCore(wasmOpen, bytes);
}

export function inspect(bytes) {
  return callCore(wasmInspect, bytes);
}

export function pack(input, assets = [], bundle) {
  return callCore(wasmPack, input, assets, bundle);
}

export function assetBytes(bytes, index) {
  return callCore(wasmAssetBytes, bytes, index);
}

export function bundleBytes(bytes, index) {
  return callCore(wasmBundleBytes, bytes, index);
}

export function thresholdWarnings(before, after) {
  return callCore(wasmThresholdWarnings, before, after);
}

export function checkArchiveSize(byteLength, limits) {
  return callCore(wasmCheckArchiveSize, byteLength, limits);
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
