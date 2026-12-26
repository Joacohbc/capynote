// Extension lists and thresholds of the format. They come from the core through `limits()`; nothing is copied here.
import { limits as coreLimits, thresholdWarnings as coreThresholdWarnings } from "@/core.ts";
import type { Name } from "@/document/model.ts";
import type { Limits, ThresholdSnapshot } from "carpinote-core-wasm";

interface FormatInfo {
  limits: Limits;
  images: Set<string>;
  videos: Set<string>;
  audios: Set<string>;
  all: Set<string>;
}

let cachedLimitSource: Limits | null = null;
let formatInfo: FormatInfo | null = null;

function coreFormat(): FormatInfo {
  const current = coreLimits();
  if (current !== cachedLimitSource || !formatInfo) {
    cachedLimitSource = current;
    const images = new Set(current.imageExts);
    const videos = new Set(current.videoExts);
    const audios = new Set(current.audioExts);
    formatInfo = {
      limits: current,
      images,
      videos,
      audios,
      all: new Set([...images, ...videos, ...audios]),
    };
  }
  return formatInfo;
}

/** Extension lists owned by the core, exposed for pickers and validation in the UI. */
export function mediaExtensions() {
  const info = coreFormat();
  return {
    image: [...info.images],
    video: [...info.videos],
    audio: [...info.audios],
    all: [...info.all],
  };
}

export function isAllowedMediaExt(ext: Name) {
  return coreFormat().all.has(String(ext ?? "").toLowerCase());
}

/** Lowercase text after the last dot, or the whole name without one. */
function lastExtension(name: Name) {
  const text = String(name ?? "");
  return text.slice(text.lastIndexOf(".") + 1).toLowerCase();
}

/** "image", "video" or "audio" by file extension. */
export function mediaOf(name: Name) {
  const info = coreFormat();
  const ext = lastExtension(name);
  if (info.videos.has(ext)) return "video";
  if (info.audios.has(ext)) return "audio";
  return "image";
}

export function mediaLimitBytes(name: Name) {
  const info = coreFormat();
  const ext = lastExtension(name);
  if (info.videos.has(ext)) return info.limits.maxAssetBytes;
  if (info.audios.has(ext)) return info.limits.maxAudioBytes;
  if (info.images.has(ext)) return info.limits.maxImageBytes;
  return info.limits.maxAssetBytes;
}

/** Threshold crossing rules live in the core; this keeps the model API for callers. */
export function thresholdWarnings(before: ThresholdSnapshot | null = {}, after: ThresholdSnapshot | null = {}) {
  return coreThresholdWarnings(before ?? {}, after ?? {});
}

export const MEDIA_WORD: Record<string, string> = { image: "Image", video: "Video", audio: "Audio" };

export function getExtension(path: Name) {
  if (!path || !path.includes(".")) return "";
  return lastExtension(path);
}
