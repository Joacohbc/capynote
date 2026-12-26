// File System Access API, hidden <input type=file> and Blob download adapters. Browser APIs are
// injected through `env` so the selection logic is testable without a real DOM.
import { NOTE_EXTENSIONS, t } from "carpinote-editor";
import type { PickedFile } from "carpinote-editor";
import type { FilePickerAcceptType, WebEnv, WebFileHandle } from "@/lib/env.ts";
import { downloadName } from "@/lib/names.ts";

export interface OpenedFile {
  path: string;
  file: File;
  handle: WebFileHandle | null;
}

interface ErrorShape {
  name?: unknown;
  code?: unknown;
}

function noteExtensionPatterns(): string[] {
  return NOTE_EXTENSIONS.map((ext) => `.${ext}`);
}

export function notePickerTypes(): FilePickerAcceptType[] {
  return [{
    description: t("Nota carpinote"),
    accept: { "application/zip": noteExtensionPatterns() },
  }];
}

function isAbort(error: unknown): boolean {
  return (error as ErrorShape | null | undefined)?.name === "AbortError"
    || (error as ErrorShape | null | undefined)?.code === 20;
}

export async function openWithFsa(env: Required<Pick<WebEnv, "showOpenFilePicker">>): Promise<OpenedFile | null> {
  try {
    const handles = await env.showOpenFilePicker({
      multiple: false,
      types: notePickerTypes(),
    });
    const handle = Array.isArray(handles) ? handles[0] : handles;
    if (!handle) return null;
    const file = await handle.getFile();
    return { path: handle.name || file.name || "nota.carpi", file, handle };
  } catch (error) {
    if (isAbort(error)) return null;
    throw error;
  }
}

export async function saveWithFsa(
  env: Required<Pick<WebEnv, "showSaveFilePicker">>,
  handle: WebFileHandle | null,
  { path, bytes, suggestedName }: { path?: string; bytes?: Uint8Array; suggestedName?: string } = {},
): Promise<(WebFileHandle & { cancelled?: undefined }) | { cancelled: true }> {
  const explicitAsNew = typeof suggestedName === "string" && suggestedName.trim().length > 0;
  let target = explicitAsNew ? null : handle;
  if (!target) {
    try {
      target = await env.showSaveFilePicker({
        suggestedName: downloadName(explicitAsNew ? suggestedName : path),
        types: notePickerTypes(),
      });
    } catch (error) {
      if (isAbort(error)) return { cancelled: true };
      throw error;
    }
  }
  if (!target) return { cancelled: true };
  if (typeof target.queryPermission === "function") {
    const current = await target.queryPermission({ mode: "readwrite" });
    if (current !== "granted") {
      const requested = await target.requestPermission?.({ mode: "readwrite" });
      if (requested !== "granted") return { cancelled: true };
    }
  }
  const writable = await target.createWritable();
  try {
    await writable.write(bytes as BlobPart);
    await writable.close();
  } catch (error) {
    await Promise.resolve(writable.abort?.()).catch(() => {});
    throw error;
  }
  return target;
}

export function saveWithDownload(
  env: WebEnv & Required<Pick<WebEnv, "document" | "Blob">>,
  { path, bytes }: { path?: string | null; bytes: Uint8Array },
) {
  const name = downloadName(path);
  download(env, { name, type: "application/zip", bytes });
  return { path: name };
}

export function download(
  env: WebEnv & Required<Pick<WebEnv, "document" | "Blob">>,
  { name, type, bytes }: { name: string; type: string; bytes: Uint8Array },
): void {
  const doc = env.document;
  const urlApi = env.URL ?? URL;
  const blob = new env.Blob([bytes as BlobPart], { type });
  const url = urlApi.createObjectURL(blob);
  const anchor = doc.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  doc.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  (env.setTimeout ?? setTimeout)(() => urlApi.revokeObjectURL(url), 0);
}

function waitForInput(input: HTMLInputElement, env: WebEnv): Promise<File[] | null> {
  return new Promise<File[] | null>((resolve) => {
    let settled = false;
    const finish = (files: File[] | null) => {
      if (settled) return;
      settled = true;
      input.removeEventListener("change", onChange);
      input.removeEventListener("cancel", onCancel);
      input.remove();
      resolve(files ?? null);
    };
    const onChange = () => finish([...(input.files ?? [])]);
    const onCancel = () => finish(null);
    input.addEventListener("change", onChange);
    input.addEventListener("cancel", onCancel);
    input.click();
    (env.setTimeout ?? setTimeout)(() => {
      if (!settled && input.isConnected === false) finish(null);
    }, 60_000);
  });
}

export function openWithInput(env: Required<Pick<WebEnv, "document">>): Promise<OpenedFile | null> {
  const doc = env.document;
  const input = doc.createElement("input");
  input.type = "file";
  input.accept = [...noteExtensionPatterns(), "application/zip"].join(",");
  input.style.display = "none";
  doc.body.appendChild(input);
  return waitForInput(input, env).then((files) => {
    const file = files?.[0];
    if (!file) return null;
    return { path: file.name || "nota.carpi", file, handle: null };
  });
}

interface MediaFilter {
  extensions?: string[];
}

export function pickMediaWithInput(
  env: Required<Pick<WebEnv, "document">>,
  options: Record<string, unknown> = {},
): Promise<PickedFile[]> {
  const doc = env.document;
  const input = doc.createElement("input");
  input.type = "file";
  input.multiple = options.multiple !== false;
  const extensions = ((options.filters as MediaFilter[] | undefined) ?? []).flatMap((filter) => filter.extensions ?? []);
  const unique = [...new Set(extensions)];
  if (unique.length) input.accept = unique.map((ext) => (ext.startsWith(".") ? ext : `.${ext}`)).join(",");
  input.style.display = "none";
  doc.body.appendChild(input);
  return waitForInput(input, env).then((files) => (files ?? []).map((file) => ({
    name: file.name || "adjunto",
    blob: file,
  })));
}
