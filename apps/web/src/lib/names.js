// Pure naming helpers for downloads and staged blobs.
export const DEFAULT_NOTE_NAME = "sin-titulo.capynote";

export function downloadName(path, fallback = DEFAULT_NOTE_NAME) {
  const raw = String(path ?? "").split(/[\\/]/).pop() ?? "";
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  if (!cleaned) return fallback;
  return /\.capynote$/i.test(cleaned) ? cleaned : `${cleaned}.capynote`;
}

export function stagedNameFor(seq, name) {
  const base = String(name ?? "adjunto")
    .split(/[\\/]/).pop()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "adjunto";
  return `stage-${seq}-${base}`;
}

export function extensionFromMime(type) {
  const lower = String(type ?? "").toLowerCase();
  if (lower === "image/jpeg") return "jpg";
  if (lower === "image/svg+xml") return "svg";
  if (lower === "image/gif") return "gif";
  if (lower === "image/webp") return "webp";
  if (lower === "image/bmp") return "bmp";
  if (lower.startsWith("image/")) return lower.slice("image/".length) || "png";
  return "png";
}
