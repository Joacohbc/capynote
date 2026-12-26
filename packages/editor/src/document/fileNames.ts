// Safe names for a note and for the files in its archive.
import { isAllowedMediaExt } from "@/document/formatLimits.ts";
import type { Name } from "@/document/model.ts";

export function slugifyTitle(title: Name) {
  const cleaned = String(title ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || "note";
}

export function sanitizeAssetName(name: Name, fallbackExt = "png") {
  const raw = String(name ?? "").split(/[\\/]/).pop() || "";
  const dot = raw.lastIndexOf(".");
  const rawExt = dot > 0 ? raw.slice(dot + 1).toLowerCase() : fallbackExt;
  const ext = isAllowedMediaExt(rawExt) ? rawExt : fallbackExt;
  const baseRaw = dot > 0 ? raw.slice(0, dot) : raw;
  const base = baseRaw
    .replace(/^\d{2}-/, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "image";
  return `${base}.${ext}`;
}

/** Associated files may use any extension, unlike media chips. */
export function sanitizeFileName(name: Name, fallbackExt = "bin") {
  const raw = String(name ?? "").split(/[\\/]/).pop() || "";
  const dot = raw.lastIndexOf(".");
  const rawExt = dot > 0 ? raw.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "") : "";
  const ext = rawExt ? rawExt.slice(0, 12) : fallbackExt;
  const baseRaw = dot > 0 ? raw.slice(0, dot) : raw;
  const base = baseRaw
    .replace(/^\d{2}-/, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "file";
  return `${base}.${ext}`;
}

export function uniqueName(name: string, used: Set<string>) {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let n = 2;
  let candidate = `${stem}-${n}${ext}`;
  while (used.has(candidate)) {
    n += 1;
    candidate = `${stem}-${n}${ext}`;
  }
  used.add(candidate);
  return candidate;
}
