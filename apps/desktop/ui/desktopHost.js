// DesktopHost: the NoteHost implementation for the Tauri v2 desktop app (S6).
// It is invoke-based and only moves bytes between the editor and the Rust backend; the format
// still runs in WASM inside the webview and native history runs in capynote-history behind the
// history_* commands. Binary payloads cross as Uint8Array/ArrayBuffer, never base64 or JSON.
//
// The host exposes the editor's nested NoteHost contract (`bytes`, `system`, `history`,
// `features`) and keeps the flat helpers used by the desktop glue and its tests.

import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";
import { createPreferences, t, translateError, translateMessage } from "capynote-editor";

const STRINGS = {
  "video": "video",
  "audio": "audio",
  "Este video no se puede reproducir en {webview}.": "This video cannot be played in {webview}.",
  "Este audio no se puede reproducir en {webview}.": "This audio cannot be played in {webview}.",
  "Este video puede fallar en {webview} porque faltan códecs en el sistema.":
    "This video may fail in {webview} because system codecs are missing.",
  "Este audio puede fallar en {webview} porque faltan códecs en el sistema.":
    "This audio may fail in {webview} because system codecs are missing.",
  "Nueva versión {version} disponible": "New version {version} available",
  "Actualizar": "Update",
  "Instalando actualización…": "Installing update…",
  "Versión {version} instalada": "Version {version} installed",
  "Reiniciar": "Restart",
  "Descargar": "Download",
  "Cerrar aviso": "Dismiss notice",
};

function interpolate(text, params) {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, key) => (key in params ? String(params[key]) : match));
}

/** Default `t` used when the editor does not provide its own translator. */
export function defaultTranslate(text, params) {
  return interpolate(STRINGS[text] ?? text, params);
}

function detectPlatform(nav = globalThis.navigator) {
  const text = `${nav?.platform ?? ""} ${nav?.userAgent ?? ""}`;
  if (/mac/i.test(text)) return "macos";
  if (/win/i.test(text)) return "windows";
  if (/linux/i.test(text)) return "linux";
  return "unknown";
}

function toBytes(value, errorText = t("se esperaban bytes del host")) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new Error(errorText);
}

/** Bytes of a `Uint8Array`, `ArrayBuffer`, `Blob` or a promise of one. */
async function bytesOf(value) {
  const data = await value;
  return toBody(data instanceof Blob ? await data.arrayBuffer() : data);
}

function toBody(value) {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new Error(t("los binarios deben enviarse como Uint8Array o ArrayBuffer"));
}

const RGBA_HEADER_BYTES = 8;

/** Encodes the `clipboard_read_image` body: width and height (u32 little endian) and RGBA pixels. */
export async function rgbaToPng(body, doc = globalThis.document) {
  const header = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const valid = body.byteLength > RGBA_HEADER_BYTES;
  const width = valid ? header.getUint32(0, true) : 0;
  const height = valid ? header.getUint32(4, true) : 0;
  if (!width || !height || width * height * 4 !== body.byteLength - RGBA_HEADER_BYTES) {
    throw new Error(t("la imagen del portapapeles no es válida"));
  }
  const canvas = doc.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  const pixels = context.createImageData(width, height);
  pixels.data.set(body.subarray(RGBA_HEADER_BYTES));
  context.putImageData(pixels, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error(t("no se pudo convertir la imagen del portapapeles"));
  return blob;
}

function baseName(path) {
  return String(path ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";
}

function safeStageName(name) {
  const base = baseName(String(name ?? ""));
  let cleaned = base
    .replace(/[^A-Za-z0-9._-]/gu, "_")
    .replace(/^\.+/, "")
    .replace(/[. ]+$/g, "");
  const stem = (cleaned.split(".")[0] ?? "").toUpperCase();
  if (/^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9]|LPT[1-9])$/.test(stem)) {
    cleaned = `asset-${cleaned}`;
  }
  return cleaned || "asset";
}

function isAbsolutePath(path) {
  return typeof path === "string" && (/^([A-Za-z]:[\\/]|[\\/])/.test(path));
}

function isAllowedUrl(url) {
  try {
    const parsed = new URL(String(url));
    return ["http:", "https:", "mailto:"].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function extensionOf(name) {
  const base = String(name ?? "").split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

/** Stable draft file token per note path; valid `[A-Za-z0-9_-]` characters and never a pid. */
export function draftTokenFor(path) {
  const key = path ? String(path) : "untitled";
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < key.length; i += 1) {
    const code = key.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ code, 0x85ebca6b) >>> 0;
  }
  return `draft-${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

function untitledDraftToken(sequence, sessionToken) {
  const suffix = String(sessionToken ?? "session").replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 80);
  return `draft-u-${sequence}-${suffix}`;
}

/** Support level for a media file name from a `codec_table` response, or null for other files. */
export function mediaSupport(name, table) {
  const ext = extensionOf(name);
  if (!ext || !table) return null;
  if (table.video && ext in table.video) return table.video[ext];
  if (table.audio && ext in table.audio) return table.audio[ext];
  return null;
}

/**
 * Returns the Spanish notice key rendered through `translate` when a media attachment is not
 * expected to play on the current webview, or null when it is fine or not media.
 */
export function mediaNotice(name, table, translate = defaultTranslate) {
  const ext = extensionOf(name);
  const support = mediaSupport(name, table);
  if (!support || support === "supported") return null;
  const kind = table.video && ext in table.video ? "video" : "audio";
  const webview = table.webview || "WebView";
  const translatedKind = translate(kind);
  if (support === "unsupported") {
    return translate(`Este ${kind} no se puede reproducir en {webview}.`, { webview, kind: translatedKind });
  }
  return translate(`Este ${kind} puede fallar en {webview} porque faltan códecs en el sistema.`, {
    webview,
    kind: translatedKind,
  });
}

/**
 * Creates a DesktopHost for the editor.
 *
 * @param {object} [options]
 * @param {Function} [options.invoke] `invoke(cmd, args, options?)`; defaults to Tauri's invoke.
 * @param {Function} [options.listen] `listen(event, handler)`; defaults to Tauri's listen.
 * @param {Function} [options.translate] i18n function; defaults to the built-in dictionary.
 * @param {"macos"|"windows"|"linux"|"unknown"} [options.platform] override platform detection (tests).
 */
export function createDesktopHost({
  invoke: invokeCommand = tauriInvoke,
  listen = tauriListen,
  translate = defaultTranslate,
  platform = detectPlatform(),
  lang = "es",
} = {}) {
  let session = { token: null, path: null, version: null, draftToken: null, draftPersisted: new Set() };
  let currentLang = lang;
  let cachedCodecs = null;
  let untitledSequence = 0;
  const invoke = async (...args) => {
    try {
      return await invokeCommand(...args);
    } catch (error) {
      throw translateError(error);
    }
  };
  const preferences = createPreferences({
    read: () => invoke("preferences_read"),
    write: (text) => invoke("preferences_write", { text }),
  });

  function newSession({ token, path = null, version = null }) {
    const draftToken = path
      ? draftTokenFor(path)
      : untitledDraftToken((untitledSequence += 1), token);
    return { token, path, version, draftToken, draftPersisted: new Set() };
  }

  async function ensureToken() {
    if (session.token) return session.token;
    const created = await invoke("document_new");
    session = newSession({ token: created.token });
    return session.token;
  }

  async function pickFile({ mode = "open", suggestedName } = {}) {
    const path =
      mode === "save"
        ? await invoke("file_pick_save", { suggestedName: suggestedName ?? null, locale: currentLang })
        : await invoke("file_pick_open", { locale: currentLang });
    if (!path) return null;
    return { path, name: baseName(path) };
  }

  async function setLocale(next = currentLang, accelerators = null) {
    if (next != null && String(next).trim() !== "") currentLang = String(next);
    const args = platform === "macos"
      ? { locale: currentLang, accelerators: accelerators ?? null }
      : { locale: currentLang };
    await invoke("set_locale", args);
    return currentLang;
  }

  async function openFile(path) {
    let target = path;
    if (!target) {
      const picked = await pickFile({ mode: "open" });
      if (!picked) return null;
      target = picked.path;
    }
    const previousToken = session.token;
    const opened = await invoke("document_open", { path: target });
    session = newSession({ token: opened.token, path: opened.path, version: opened.version });
    const bytes = toBytes(await invoke("document_bytes", { token: opened.token }));
    if (previousToken && previousToken !== opened.token) {
      invoke("document_close", { token: previousToken }).catch(() => {});
    }
    return {
      path: opened.path,
      name: opened.name,
      sizeBytes: opened.sizeBytes,
      version: opened.version,
      bytes,
      historyError: translateMessage(opened.historyError ?? null),
    };
  }

  async function newFile() {
    const previousToken = session.token;
    const created = await invoke("document_new");
    session = newSession({ token: created.token });
    if (previousToken && previousToken !== created.token) {
      invoke("document_close", { token: previousToken }).catch(() => {});
    }
  }

  async function closeFile() {
    const token = session.token;
    if (!token) return;
    session = { token: null, path: null, version: null, draftToken: null, draftPersisted: new Set() };
    await invoke("document_close", { token });
  }

  async function saveFile(options = {}) {
    const { path, bytes, expectedVersion, suggestedName } = options;
    let target = path;
    if (!target || !isAbsolutePath(target)) {
      const suggestion = suggestedName ?? (typeof target === "string" ? target : null);
      const picked = await pickFile({ mode: "save", suggestedName: suggestion });
      if (!picked) return { cancelled: true };
      target = picked.path;
    }
    const token = await ensureToken();
    const version = expectedVersion ?? (session.path === target ? session.version : null);
    await invoke("document_prepare_save", {
      token,
      path: target,
      expectedVersion: version ?? null,
    });
    const body = toBody(bytes);
    const saved = await invoke("document_save_bytes", body, { headers: { token } });
    const previousDraftToken = session.draftToken;
    const nextDraftToken = draftTokenFor(saved.path);
    if (previousDraftToken && previousDraftToken !== nextDraftToken) {
      await invoke("draft_save", { token: previousDraftToken, draft: null }).catch(() => {});
    }
    session = {
      ...session,
      path: saved.path,
      version: saved.version,
      draftToken: nextDraftToken,
      draftPersisted: new Set(),
    };
    return { path: saved.path, version: saved.version };
  }

  async function stageAsset(name, bytes) {
    const token = await ensureToken();
    const body = toBody(bytes);
    return invoke("stage_asset", body, { headers: { token, name: encodeURIComponent(name) } });
  }

  async function readAsset(stagedName) {
    const token = await ensureToken();
    return toBytes(await invoke("read_staged_asset", { token, name: stagedName }));
  }

  async function discardAssets(names) {
    const token = await ensureToken();
    await invoke("discard_staged", { token, names });
  }

  async function trashFile(path) {
    await invoke("trash_file", { path });
  }

  async function pickMedia(options = {}) {
    const multiple = options.multiple !== false;
    const paths = await invoke("file_pick_media", { multiple, locale: currentLang });
    const files = [];
    for (const path of paths ?? []) {
      const bytes = toBytes(await invoke("read_picked_file", { path }));
      files.push({ name: baseName(path), bytes });
    }
    return multiple ? files : (files[0] ?? null);
  }

  async function codecTable() {
    if (!cachedCodecs) cachedCodecs = await invoke("codec_table");
    return cachedCodecs;
  }

  async function codecNotice(name) {
    return mediaNotice(name, await codecTable(), translate);
  }

  async function takePendingOpen() {
    const paths = await invoke("take_pending_open");
    return paths ?? [];
  }

  function onOpenFile(handler) {
    let disposed = false;
    let unlisten = null;
    const listening = Promise.resolve(listen("open-file", (event) => handler(event.payload)))
      .then((stop) => {
        if (disposed) stop?.();
        else unlisten = stop;
      })
      .catch(() => {});
    const pending = invoke("take_pending_open")
      .then((paths) => {
        for (const path of paths ?? []) if (!disposed) handler(path);
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
      void listening;
      void pending;
    };
  }

  function onMenuAction(handler) {
    let disposed = false;
    let unlisten = null;
    Promise.resolve(listen("menu-action", (event) => handler(event.payload)))
      .then((stop) => {
        if (disposed) stop?.();
        else unlisten = stop;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }

  function onCloseRequested(handler) {
    let disposed = false;
    let unlisten = null;
    Promise.resolve(listen("close-requested", () => handler()))
      .then((stop) => {
        if (disposed) stop?.();
        else unlisten = stop;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }

  async function closeWindow() {
    await invoke("window_close");
  }

  async function checkUpdate() {
    return invoke("update_check");
  }

  async function installUpdate() {
    return invoke("update_install");
  }

  async function restartApp() {
    await invoke("app_restart");
  }

  async function currentDraftToken() {
    await ensureToken();
    if (!session.draftToken) {
      session.draftToken = session.path ? draftTokenFor(session.path) : untitledDraftToken((untitledSequence += 1), session.token);
    }
    return session.draftToken;
  }

  const draft = {
    async save(text, assets = []) {
      const token = await currentDraftToken();
      if (text == null) {
        await invoke("draft_save", { token, draft: null });
        session.draftPersisted = new Set();
        return;
      }
      const persisted = session.draftPersisted ?? (session.draftPersisted = new Set());
      for (const asset of Array.isArray(assets) ? assets : []) {
        const key = asset?.key;
        if (!key || persisted.has(key)) continue;
        let bytes;
        if (asset.bytes instanceof Uint8Array || ArrayBuffer.isView(asset.bytes) || asset.bytes instanceof ArrayBuffer) {
          bytes = toBody(asset.bytes);
        } else {
          const sessionToken = await ensureToken();
          bytes = toBytes(await invoke("read_staged_asset", { token: sessionToken, name: asset.stagedName ?? key }));
        }
        await invoke("draft_asset_save", bytes, { headers: { token, name: encodeURIComponent(key) } });
        persisted.add(key);
      }
      await invoke("draft_save", { token, draft: String(text) });
    },
    async load() {
      const token = await currentDraftToken();
      return invoke("draft_read", { token });
    },
    async restoreAsset({ key, name } = {}) {
      if (!key) return null;
      const draftToken = await currentDraftToken();
      const bytes = toBytes(await invoke("draft_asset_read", { token: draftToken, name: key }));
      const staged = await stageAsset(safeStageName(name ?? key), bytes);
      return { stagedName: staged.stagedName, sizeBytes: staged.sizeBytes ?? bytes.byteLength };
    },
  };
  const drafts = {
    write: (snapshot, assets = []) => draft.save(snapshot, assets),
    read: () => draft.load(),
    restoreAsset: (descriptor) => draft.restoreAsset(descriptor),
  };

  const history = {
    async status() {
      const token = await ensureToken();
      return invoke("history_status", { token });
    },
    async checkpoint(files, message, clockMs = Date.now()) {
      const request = message === undefined && files && typeof files === "object" && "markdown" in files
        ? files
        : {
          markdown: files?.markdown ?? "",
          docJson: files?.docJson ?? "",
          title: files?.title ?? "",
          message: message ?? "Editar",
          clockMs,
          assets: files?.assets ?? [],
        };
      const token = await ensureToken();
      const assets = [];
      for (const asset of request.assets ?? []) {
        let stagedName = asset.stagedName;
        if (!stagedName && asset.bytes) {
          const staged = await stageAsset(asset.name, asset.bytes);
          stagedName = staged?.stagedName ?? staged;
        }
        assets.push({ name: asset.name, stagedName: stagedName ?? asset.name });
      }
      return invoke("history_checkpoint", {
        token,
        message: request.message ?? "Editar",
        clockMs: request.clockMs ?? Date.now(),
        markdown: request.markdown ?? "",
        docJson: request.docJson ?? "",
        title: request.title ?? "",
        assets,
        ...(request.trailers?.length ? { trailers: request.trailers } : {}),
      });
    },
    async readDoc(id) {
      return invoke("history_read_doc", { token: await ensureToken(), id });
    },
    async stageAssets(id, names) {
      return invoke("history_stage_assets", { token: await ensureToken(), id, names });
    },
    async jump(id) {
      const token = await ensureToken();
      const jumped = await invoke("history_jump", { token, id });
      const assets = [];
      for (const asset of jumped?.assets ?? []) {
        const name = asset.stagedName ?? asset.name;
        const bytes = toBytes(await invoke("read_staged_asset", { token, name }));
        assets.push({ ...asset, bytes });
      }
      return { ...jumped, assets };
    },
    async export() {
      const token = await ensureToken();
      const bytes = toBytes(await invoke("history_export", { token }));
      return bytes.byteLength === 0 ? null : bytes;
    },
  };

  const clipboard = {
    async writeImage(image) {
      await invoke("clipboard_write_image", await bytesOf(image));
    },
    async readImage() {
      const body = toBytes(await invoke("clipboard_read_image"));
      if (!body.byteLength) return null;
      return { blob: await rgbaToPng(body), type: "image/png", name: "clipboard.png" };
    },
    async readText() {
      const text = await invoke("clipboard_read_text");
      return typeof text === "string" ? text : "";
    },
  };

  const bytes = {
    openFile: () => openFile(),
    saveFile: (options) => saveFile(options),
    stageAsset: async ({ name, bytes: data, blob }) => stageAsset(name, await bytesOf(blob ?? data)),
    readAsset: (stagedName) => readAsset(stagedName),
    discardAssets: (names) => discardAssets(names),
    pickFile: (options) => pickMedia(options),
    openCancelled: () => closeFile(),
  };

  const system = {
    clipboard: {
      writeImage: (imageBytes) => clipboard.writeImage(imageBytes),
      readText: () => clipboard.readText(),
      readImage: () => clipboard.readImage(),
    },
    t: translate,
    get lang() {
      return currentLang;
    },
    notice: () => {},
    async confirm() {
      return true;
    },
    async openUrl(url) {
      if (!isAllowedUrl(url)) return;
      await invoke("open_url", { url });
    },
  };

  const host = {
    name: "desktop",
    platform,
    get lang() {
      return currentLang;
    },
    setLocale,
    modKey: platform === "macos" ? "Meta" : "Control",
    features: { history: true, clipboardImage: true, clipboardImageWrite: true, drafts: true, codecTable: true },
    preferences,
    supports: { history: true, clipboardImage: true, pickFile: true },
    actions: [],
    t: translate,
    notice: () => {},
    appInfo() {
      return invoke("app_info");
    },
    pickFile,
    pickMedia,
    openFile,
    newFile,
    closeFile,
    saveFile,
    stageAsset,
    readAsset,
    discardAssets,
    trashFile,
    takePendingOpen,
    draft,
    drafts,
    history,
    clipboard,
    bytes,
    system,
    codecTable,
    codecNotice,
    onOpenFile,
    onMenuAction,
    onCloseRequested,
    closeWindow,
    openUrl: (url) => system.openUrl(url),
    checkUpdate,
    installUpdate,
    restartApp,
  };
  return host;
}
