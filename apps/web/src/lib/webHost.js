// WebHost: NoteHost implementation for the static web app. It moves bytes and blobs only; the
// format always runs in WASM and the web build never has git history.
import { createFontLister } from "@/lib/fonts.js";
import { checkArchiveSize, limits as wasmLimits } from "capynote-core-wasm";
import { getLang, t } from "capynote-editor";
import { detectCapabilities, selectFileIoMode } from "@/lib/capabilities.js";
import {
  openWithFsa,
  openWithInput,
  pickMediaWithInput,
  saveWithDownload,
  saveWithFsa,
} from "@/lib/fsAccess.js";
import { extensionFromMime, stagedNameFor } from "@/lib/names.js";
import { openWebStorage } from "@/lib/storage.js";

function isAllowedUrl(url) {
  try {
    const parsed = new URL(String(url));
    return ["http:", "https:", "mailto:"].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function isBlob(value) {
  return Boolean(value)
    && typeof value === "object"
    && typeof value.slice === "function"
    && typeof value.arrayBuffer === "function"
    && typeof value.size === "number";
}

function toBlob(env, { bytes, blob }) {
  if (isBlob(blob)) return blob;
  const BlobCtor = env.Blob ?? Blob;
  return new BlobCtor([bytes ?? new Uint8Array()]);
}

export async function chooseNoteFile({ env = globalThis } = {}) {
  const capabilities = detectCapabilities(env);
  if (selectFileIoMode(capabilities) === "fsa") return openWithFsa(env);
  return openWithInput(env);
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
} = {}) {
  const capabilities = detectCapabilities(env);
  const ioMode = selectFileIoMode(capabilities);
  const urlApi = env.URL ?? URL;
  const storagePromise = storage ? Promise.resolve(storage) : openWebStorage(env, capabilities);
  const stagedRecords = new Map();
  const urls = new Map();
  let stagedKeys = [];
  let seq = 0;
  let fileHandle = initialFile?.handle ?? null;
  let sourceFile = initialFile?.file ?? null;
  let currentPath = initialFile?.path ?? null;

  function notice(message) {
    onNotice(String(message));
  }

  function getCurrentFile() {
    return { path: currentPath, hasHandle: Boolean(fileHandle) };
  }

  function notifyFileChange() {
    onFileChange(getCurrentFile());
  }

  function systemConfirm(request) {
    return Promise.resolve(Boolean(env.confirm?.(request?.message ?? "")));
  }

  async function clipboardReadImage() {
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
  function clipboardWriteImage(image) {
    if (!capabilities.clipboardImageWrite) return Promise.reject(new Error(t("no se pueden copiar imágenes al portapapeles")));
    const data = image instanceof Uint8Array ? new Blob([image], { type: "image/png" }) : image;
    return env.navigator.clipboard.write([new env.ClipboardItem({ "image/png": data })]);
  }

  async function readClipboardText() {
    const clipboard = env.navigator?.clipboard;
    if (!clipboard?.readText) throw new Error(t("no se puede leer el texto del portapapeles"));
    return clipboard.readText();
  }

  async function writeClipboardText(text) {
    const clipboard = env.navigator?.clipboard;
    if (!clipboard?.writeText) return;
    try {
      await clipboard.writeText(String(text));
    } catch {
      // Clipboard permissions may be denied; copying is best-effort.
    }
  }

  const host = {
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
        const path = initialFile?.path || file.name || "nota.capynote";
        currentPath = path;
        notifyFileChange();
        return { path, bytes };
      },
      async saveFile({ path, bytes, suggestedName }) {
        if (ioMode === "fsa") {
          const target = await saveWithFsa(env, fileHandle, { path, bytes, suggestedName });
          if (!target || target.cancelled) return { cancelled: true };
          fileHandle = target;
          const savedPath = target.name || path || suggestedName;
          currentPath = savedPath;
          notifyFileChange();
          return { path: savedPath };
        }
        const saved = saveWithDownload(env, { path: path ?? suggestedName, bytes });
        if (saved?.path) currentPath = saved.path;
        notifyFileChange();
        return saved;
      },
      async stageAsset({ name, bytes, blob }) {
        const data = toBlob(env, { bytes, blob });
        seq += 1;
        const stagedName = stagedNameFor(seq, name);
        const storageAdapter = await storagePromise;
        await storageAdapter.put(stagedName, data);
        stagedKeys.push(stagedName);
        stagedRecords.set(stagedName, { name, sizeBytes: data.size, blob: data });
        return { stagedName, sizeBytes: data.size };
      },
      async readAsset(stagedName) {
        const record = stagedRecords.get(stagedName);
        let blob = record?.blob ?? null;
        if (!blob) {
          const storageAdapter = await storagePromise;
          blob = await storageAdapter.get(stagedName);
        }
        if (!blob) throw new Error(t("no se encontró {name}", { name: stagedName }));
        return new Uint8Array(await blob.arrayBuffer());
      },
      async headOf(stagedName, maxBytes = 65536) {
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
      async urlFor(stagedName) {
        if (urls.has(stagedName)) return urls.get(stagedName);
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
      async pickFile(options = {}) {
        return pickMediaWithInput(env, options);
      },
    },
    system: {
      clipboard: {
        readText: readClipboardText,
        writeText: writeClipboardText,
        readImage: clipboardReadImage,
        writeImage: clipboardWriteImage,
      },
      t: (text, params) => t(text, params),
      get lang() {
        return getLang();
      },
      notice,
      confirm: systemConfirm,
      listFonts: createFontLister(env),
      openUrl(url) {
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
    t: (text, params) => t(text, params),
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
