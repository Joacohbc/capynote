// Pure naming helpers for downloads and staged blobs.
import { fileNameOf, hasNoteExtension } from "carpinote-editor";

export const DEFAULT_NOTE_NAME = "sin-titulo.carpi";

export function downloadName(path?: string | null, fallback = DEFAULT_NOTE_NAME): string {
  const raw = fileNameOf(path);
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  if (!cleaned) return fallback;
  return hasNoteExtension(cleaned) ? cleaned : `${cleaned}.carpi`;
}

export function stagedNameFor(seq: number, name?: string | null): string {
  const base = (String(name ?? "adjunto")
    .split(/[\\/]/).pop() as string)
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "adjunto";
  return `stage-${seq}-${base}`;
}

export function extensionFromMime(type?: string | null): string {
  const lower = String(type ?? "").toLowerCase();
  if (lower === "image/jpeg") return "jpg";
  if (lower === "image/svg+xml") return "svg";
  if (lower === "image/gif") return "gif";
  if (lower === "image/webp") return "webp";
  if (lower === "image/bmp") return "bmp";
  if (lower.startsWith("image/")) return lower.slice("image/".length) || "png";
  return "png";
}
