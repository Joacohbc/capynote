// Media helpers for chips: extension, MIME type, labels and sized descriptions.
import type { AssociatedFile, Fields } from "@/document/model.ts";
import type { Translate } from "@/host.ts";

export const MIME: Record<string, string> = {
  md: "text/markdown",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
  pdf: "application/pdf",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  ogv: "video/ogg",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  flac: "audio/flac",
  aac: "audio/aac",
};

export function extensionOf(path: unknown): string {
  const name = String(path ?? "").split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function mimeFor(name: unknown): string {
  return MIME[extensionOf(name)] ?? "application/octet-stream";
}

export function formatBytes(bytes: unknown): string {
  const value = Number(bytes) || 0;
  if (value >= 1048576) return `${(value / 1048576).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(value / 1024))} KB`;
}

export function mediaLabel(media: string, translate: Translate): string {
  if (media === "video") return translate("Video");
  if (media === "audio") return translate("Audio");
  return translate("Imagen");
}

export interface ChipInfo {
  el: HTMLElement | null | undefined;
  id: string;
  n: number;
  media: string;
  name: string;
  caption: string;
  size: number;
  staged: string;
  imageWidth: number;
  imageHeight: number;
  files: AssociatedFile[];
  extra: Fields;
}

/** Chip data extracted from a `.nchip` element for subbars, attachments and previews. */
export function chipInfo(el: HTMLElement | null | undefined, index = 0): ChipInfo {
  const files = parseFiles(el?.dataset?.files);
  return {
    el,
    id: el?.dataset?.nodeId || "",
    n: index + 1,
    media: el?.dataset?.media || "image",
    name: el?.dataset?.asset || el?.dataset?.staged || "",
    caption: el?.dataset?.caption || "",
    size: Number(el?.dataset?.size) || 0,
    staged: el?.dataset?.staged || "",
    imageWidth: Number(el?.dataset?.w) || 0,
    imageHeight: Number(el?.dataset?.h) || 0,
    files,
    extra: parseExtra(el?.dataset?.extra),
  };
}

function parseExtra(raw: string | undefined): Fields {
  try { return JSON.parse(raw || "{}") ?? {}; } catch { return {}; }
}

function parseFiles(raw: string | undefined): AssociatedFile[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function chipFiles(el: HTMLElement | null | undefined): AssociatedFile[] {
  return chipInfo(el).files;
}

/** Snapshot used by inputs to decide what to ask the host to stage. */
export function clipboardMediaName(file: { name?: string } | null | undefined): string {
  const name = String(file?.name || "clipboard.png");
  return name;
}
