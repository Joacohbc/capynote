// WebHost: NoteHost implementation for the static web app. It moves bytes and blobs only; the
// format always runs in WASM and the web build never has git history.
import { createFontLister } from "@/lib/fonts.ts";
import { checkArchiveSize, limits as wasmLimits } from "carpinote-core-wasm";
import type { MemoryCeilings } from "carpinote-core-wasm";
import { getLang, t } from "carpinote-editor";
import type {
  ClipboardImage,
  ConfirmRequest,
  NoteHost,
  NoteHostPreferences,
  PickedFile,
  SaveRequest,
  TranslateParams,
} from "carpinote-editor";
import { detectCapabilities, selectFileIoMode } from "@/lib/capabilities.ts";
import type { Capabilities, FileIoMode } from "@/lib/capabilities.ts";
import type { WebEnv, WebFileHandle } from "@/lib/env.ts";
import {
  download,
  openWithFsa,
  openWithInput,
  pickMediaWithInput,
  saveWithDownload,
  saveWithFsa,
} from "@/lib/fsAccess.ts";
import type { OpenedFile } from "@/lib/fsAccess.ts";
import { extensionFromMime, stagedNameFor } from "@/lib/names.ts";
import { openWebStorage } from "@/lib/storage.ts";
import type { WebStorage } from "@/lib/storage.ts";

interface StagedRecord {
  name: string;
  sizeBytes: number;
  blob: Blob;
}

export interface CurrentFile {
  path: string | null | undefined;
  hasHandle: boolean;
}

export interface WebHostOptions {
  env?: WebEnv;
  initialFile?: OpenedFile | null;
  onNotice?: (message: string) => void;
  onFileChange?: (file: CurrentFile) => void;
  getLimits?: () => MemoryCeilings;
  checkSize?: (byteLength: number, limits: MemoryCeilings) => void;
  storage?: WebStorage | null;
  preferences?: NoteHostPreferences | null;
}

export interface WebHost extends NoteHost {
  capabilities: Capabilities;
  ioMode: FileIoMode;
  getCurrentFile(): CurrentFile;
  dispose(): Promise<void>;
}

type ClipboardWriteEnv = Required<Pick<WebEnv, "navigator" | "ClipboardItem">> & {
  navigator: { clipboard: { write(data: ClipboardItem[]): Promise<void> } };
};

function isAllowedUrl(url: string) {
  try {
    const parsed = new URL(String(url));
    return ["http:", "https:", "mailto:"].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function isBlob(value: unknown): value is Blob {
  return Boolean(value)
    && typeof value === "object"
    && typeof (value as Partial<Blob>).slice === "function"
    && typeof (value as Partial<Blob>).arrayBuffer === "function"
    && typeof (value as Partial<Blob>).size === "number";
}

function toBlob(env: WebEnv, { bytes, blob }: { bytes?: Uint8Array; blob?: Blob }): Blob {
  if (isBlob(blob)) return blob;
  const BlobCtor = env.Blob ?? Blob;
  return new BlobCtor([bytes as BlobPart ?? new Uint8Array()]);
}

export async function chooseNoteFile({ env = globalThis }: { env?: WebEnv } = {}): Promise<OpenedFile | null> {
  const capabilities = detectCapabilities(env);
  if (selectFileIoMode(capabilities) === "fsa") return openWithFsa(env as Required<Pick<WebEnv, "showOpenFilePicker">>);
  return openWithInput(env as Required<Pick<WebEnv, "document">>);
}

export function createWebHost({
  env = globalThis,
  initialFile = null,
  onNotice = () => {},
  onFileChange = () => {},
  getLimits = () => wasmLimits(),
  checkSize = checkArchiveSize,
  storage = null,
  preferences = null,
}: WebHostOptions = {}): WebHost {
  const capabilities = detectCapabilities(env);
  const ioMode = selectFileIoMode(capabilities);
  const urlApi = env.URL ?? URL;
  const storagePromise = storage ? Promise.resolve(storage) : openWebStorage(env, capabilities);
  const stagedRecords = new Map<string, StagedRecord>();
  const urls = new Map<string, string>();
  let stagedKeys: string[] = [];
  let seq = 0;
  let fileHandle: WebFileHandle | null = initialFile?.handle ?? null;
  let sourceFile: File | null = initialFile?.file ?? null;
  let currentPath: string | null | undefined = initialFile?.path ?? null;

  function notice(message: string) {
    onNotice(String(message));
  }

  function getCurrentFile(): CurrentFile {
    return { path: currentPath, hasHandle: Boolean(fileHandle) };
  }

  function notifyFileChange() {
    onFileChange(getCurrentFile());
  }

  function systemConfirm(request: ConfirmRequest) {
    return Promise.resolve(Boolean(env.confirm?.(request?.message ?? "")));
  }

  async function clipboardReadImage(): Promise<ClipboardImage | null> {
    if (!capabilities.clipboardImage) return null;
    const clipboard = env.navigator?.clipboard;
    if (!clipboard?.read) return null;
    try {
      const items = await clipboard.read();
      for (const item of items ?? []) {
        for (const type of item.types ?? []) {
          if (!String(type).startsWith("image/")) continue;
          const blob = await item.getType(type);
          return {
            blob,
            type,
            name: `clipboard.${extensionFromMime(type)}`,
          };
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  // `write` must be called before any await: browsers tie it to the user's click.
  function clipboardWriteImage(image: Uint8Array | Blob | Promise<Blob>): Promise<void> {
    if (!capabilities.clipboardImageWrite) return Promise.reject(new Error(t("no se pueden copiar imágenes al portapapeles")));
    const data = image instanceof Uint8Array ? new Blob([image as BlobPart], { type: "image/png" }) : image;
    return (env as ClipboardWriteEnv).navigator.clipboard.write([new (env as ClipboardWriteEnv).ClipboardItem({ "image/png": data })]);
  }

  async function readClipboardText(): Promise<string> {
    const clipboard = env.navigator?.clipboard;
    if (!clipboard?.readText) throw new Error(t("no se puede leer el texto del portapapeles"));
    return clipboard.readText();
  }

  async function writeClipboardText(text: string) {
    const clipboard = env.navigator?.clipboard;
    if (!clipboard?.writeText) return;
    try {
      await clipboard.writeText(String(text));
    } catch {
      // Clipboard permissions may be denied; copying is best-effort.
    }
  }

  const host: WebHost = {
    capabilities,
    ioMode,
    getCurrentFile,
    bytes: {
      async openFile() {
        if (!sourceFile) return null;
        const file = sourceFile;
        if (typeof file.size === "number") checkSize(file.size, getLimits());
        const bytes = new Uint8Array(await file.arrayBuffer());
        checkSize(bytes.byteLength, getLimits());
        const path = initialFile?.path || file.name || "nota.carpi";
        currentPath = path;
        notifyFileChange();
        return { path, bytes };
      },
      async saveFile({ path, bytes, suggestedName }: SaveRequest) {
        if (ioMode === "fsa") {
          const target = await saveWithFsa(
            env as Required<Pick<WebEnv, "showSaveFilePicker">>,
            fileHandle,
            { path, bytes, suggestedName },
          );
          if (!target || target.cancelled) return { cancelled: true };
          fileHandle = target;
          const savedPath = target.name || path || suggestedName;
          currentPath = savedPath;
          notifyFileChange();
          return { path: savedPath };
        }
        const saved = saveWithDownload(
          env as WebEnv & Required<Pick<WebEnv, "document" | "Blob">>,
          { path: path ?? suggestedName, bytes },
        );
        if (saved?.path) currentPath = saved.path;
        notifyFileChange();
        return saved;
      },
      async stageAsset({ name, bytes, blob }: PickedFile) {
        const data = toBlob(env, { bytes, blob });
        seq += 1;
        const stagedName = stagedNameFor(seq, name);
        const storageAdapter = await storagePromise;
        await storageAdapter.put(stagedName, data);
        stagedKeys.push(stagedName);
        stagedRecords.set(stagedName, { name, sizeBytes: data.size, blob: data });
        return { stagedName, sizeBytes: data.size };
      },
      async readAsset(stagedName: string) {
        const record = stagedRecords.get(stagedName);
        let blob = record?.blob ?? null;
        if (!blob) {
          const storageAdapter = await storagePromise;
          blob = await storageAdapter.get(stagedName);
        }
        if (!blob) throw new Error(t("no se encontró {name}", { name: stagedName }));
        return new Uint8Array(await blob.arrayBuffer());
      },
      async headOf(stagedName: string, maxBytes = 65536) {
        const record = stagedRecords.get(stagedName);
        let blob = record?.blob ?? null;
        if (!blob) {
          const storageAdapter = await storagePromise;
          blob = await storageAdapter.get(stagedName);
        }
        if (!blob) throw new Error(t("no se encontró {name}", { name: stagedName }));
        const head = blob.slice(0, Math.max(0, Number(maxBytes) || 0));
        return new Uint8Array(await head.arrayBuffer());
      },
      async urlFor(stagedName: string) {
        if (urls.has(stagedName)) return urls.get(stagedName) as string;
        const record = stagedRecords.get(stagedName);
        let blob = record?.blob ?? null;
        if (!blob) {
          const storageAdapter = await storagePromise;
          blob = await storageAdapter.get(stagedName);
        }
        if (!blob) throw new Error(t("no se encontró {name}", { name: stagedName }));
        const url = urlApi.createObjectURL(blob);
        urls.set(stagedName, url);
        return url;
      },
      async pickFile(options: Record<string, unknown> = {}) {
        return pickMediaWithInput(env as Required<Pick<WebEnv, "document">>, options);
      },
    },
    system: {
      clipboard: {
        readText: readClipboardText,
        writeText: writeClipboardText,
        readImage: clipboardReadImage,
        writeImage: clipboardWriteImage,
      },
      t: (text: string, params?: TranslateParams) => t(text, params),
      get lang() {
        return getLang();
      },
      notice,
      confirm: systemConfirm,
      listFonts: createFontLister(env),
      hasIconChoice: true,
      async saveExport(file) {
        download(env as WebEnv & Required<Pick<WebEnv, "document" | "Blob">>, file);
        return { path: file.name };
      },
      print: () => env.print?.(),
      openUrl(url: string) {
        if (!isAllowedUrl(url)) return;
        const open = env.open ?? env.window?.open ?? globalThis.open;
        if (typeof open !== "function") return;
        const view = open.call(env.window ?? env, url, "_blank", "noopener");
        if (view) {
          try { view.opener = null; } catch {}
        }
      },
    },
    get lang() {
      return getLang();
    },
    ...(preferences ? { preferences } : {}),
    // NoteEditor also accepts top-level aliases for hosts that expose the contract at the root.
    t: (text: string, params?: TranslateParams) => t(text, params),
    notice,
    confirm: systemConfirm,
    features: {
      history: false,
      clipboardImage: capabilities.clipboardImage,
      clipboardImageWrite: capabilities.clipboardImageWrite,
      nativeConfirm: false,
    },
    async dispose() {
      for (const url of urls.values()) {
        try { urlApi.revokeObjectURL(url); } catch {}
      }
      urls.clear();
      stagedRecords.clear();
      const keys = stagedKeys;
      stagedKeys = [];
      try {
        const storageAdapter = await storagePromise;
        for (const key of keys) await storageAdapter.delete(key);
      } catch {}
    },
  };

  return host;
}
