// DesktopHost: the NoteHost implementation for the Tauri v2 desktop app (S6).
// It is invoke-based and only moves bytes between the editor and the Rust backend; the format
// still runs in WASM inside the webview and native history runs in carpinote-history behind the
// history_* commands. Binary payloads cross as Uint8Array/ArrayBuffer, never base64 or JSON.
//
// The host exposes the editor's nested NoteHost contract (`bytes`, `system`, `history`,
// `features`) and keeps the flat helpers used by the desktop glue and its tests.

import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { InvokeArgs, InvokeOptions } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";
import type { Event as TauriEvent } from "@tauri-apps/api/event";
import { createPreferences, t, translateError, translateMessage } from "carpinote-editor";
import type {
  AppIcon,
  CheckpointRequest,
  DraftAsset,
  HistoryStatus,
  Language,
  NoteExportRequest,
  NoteHost,
  NoteHostAction,
  NoteHostBytes,
  NoteHostClipboard,
  NoteHostDrafts,
  NoteHostFeatures,
  NoteHostHistory,
  NoteHostPreferences,
  NoteHostSystem,
  NoteFile,
  PickedFile,
  SaveRequest,
  SaveResult,
  Translate,
} from "carpinote-editor";
import type {
  AppInfo,
  CodecSupport,
  CodecTable,
  CommandName,
  Commands,
  FileVersion,
  InstalledUpdate,
  JumpedDocument,
  Platform,
  StagedAssetRef,
  StagedFile,
  UpdateInfo,
  WindowState,
} from "@/commands.ts";

export type DesktopInvoke = (
  cmd: string,
  args?: InvokeArgs,
  options?: InvokeOptions,
) => Promise<unknown>;

export interface DesktopEventPayloads {
  "open-file": string;
  "menu-action": string;
  "close-requested": null;
  "window-state": unknown;
}

export type DesktopListen = <Name extends keyof DesktopEventPayloads>(
  event: Name,
  handler: (event: TauriEvent<DesktopEventPayloads[Name]>) => void,
) => Promise<() => void>;

export interface DesktopHostOptions {
  invoke?: DesktopInvoke;
  listen?: DesktopListen;
  translate?: Translate;
  platform?: Platform;
  lang?: Language;
}

export interface DesktopHostFeatures extends NoteHostFeatures {
  history: true;
  clipboardImage: true;
  clipboardImageWrite: true;
  drafts: true;
  codecTable: true;
}

export interface DesktopHostSupports {
  history: boolean;
  clipboardImage: boolean;
  pickFile: boolean;
}

export type DesktopHostClipboard = Required<Pick<NoteHostClipboard, "writeImage" | "readText" | "readImage">>;

export interface DesktopHostSystem extends NoteHostSystem {
  clipboard: DesktopHostClipboard;
  t: Translate;
  readonly lang: Language;
  openUrl(url: string): Promise<void>;
  listFonts(): Promise<string[]>;
  copyAsExport(request: NoteExportRequest): Promise<{ folder: string }>;
  clearExports(): Promise<number>;
}

export interface DesktopOpenedFile extends NoteFile {
  path: string;
  name: string;
  sizeBytes: number;
  version: FileVersion;
  bytes: Uint8Array;
  historyError: string | null;
}

export interface DesktopPickedFile {
  path: string;
  name: string;
}

export interface DesktopPickOptions {
  mode?: "open" | "save";
  suggestedName?: string | null;
}

export interface DesktopSaveOptions extends SaveRequest {
  expectedVersion?: FileVersion | null;
}

export interface DesktopHostDraft {
  save(text: string | null, assets?: DraftAsset[]): Promise<void>;
  load(): Promise<string | null>;
  restoreAsset(descriptor?: { key?: string; name?: string }): Promise<StagedFile | null>;
}

export interface DesktopHostHistory extends Omit<NoteHostHistory, "checkpoint"> {
  checkpoint(
    files: Partial<CheckpointRequest>,
    message?: string,
    clockMs?: number,
  ): Promise<HistoryStatus>;
}

export interface DesktopHostWindow {
  drag(): Promise<void>;
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  state(): Promise<WindowState>;
  onState(handler: (state: WindowState) => void): () => void;
}

export interface DesktopHost extends NoteHost {
  name: "desktop";
  platform: Platform;
  readonly lang: Language;
  setLocale(next?: Language, accelerators?: Record<string, string | null> | null): Promise<Language>;
  setAppIcon(icon: AppIcon): Promise<void>;
  modKey: string;
  features: DesktopHostFeatures;
  preferences: NoteHostPreferences;
  supports: DesktopHostSupports;
  actions: NoteHostAction[];
  t: Translate;
  notice(message: string): void;
  appInfo(): Promise<AppInfo>;
  pickFile(options?: DesktopPickOptions): Promise<DesktopPickedFile | null>;
  pickMedia(options?: Record<string, unknown>): Promise<PickedFile[] | PickedFile | null>;
  openFile(path?: string): Promise<DesktopOpenedFile | null>;
  newFile(): Promise<void>;
  closeFile(): Promise<void>;
  saveFile(options?: DesktopSaveOptions): Promise<SaveResult>;
  stageAsset(name: string, bytes: Uint8Array): Promise<StagedFile>;
  readAsset(stagedName: string): Promise<Uint8Array>;
  discardAssets(names: string[]): Promise<void>;
  trashFile(path: string): Promise<void>;
  takePendingOpen(): Promise<string[]>;
  draft: DesktopHostDraft;
  drafts: NoteHostDrafts;
  history: DesktopHostHistory;
  clipboard: DesktopHostClipboard;
  bytes: NoteHostBytes;
  system: DesktopHostSystem;
  codecTable(): Promise<CodecTable>;
  codecNotice(name: string): Promise<string | null>;
  onOpenFile(handler: (path: string) => void): () => void;
  onMenuAction(handler: (action: string) => void): () => void;
  onCloseRequested(handler: () => void): () => void;
  closeWindow(): Promise<void>;
  window: DesktopHostWindow;
  openUrl(url: string): Promise<void>;
  checkUpdate(): Promise<UpdateInfo>;
  installUpdate(): Promise<InstalledUpdate>;
  restartApp(): Promise<void>;
}

interface DesktopSession {
  token: string | null;
  path: string | null;
  version: FileVersion | null;
  draftToken: string | null;
  draftPersisted: Set<string>;
}

function detectPlatform(nav: Pick<Navigator, "platform" | "userAgent"> | null = globalThis.navigator): Platform {
  const text = `${nav?.platform ?? ""} ${nav?.userAgent ?? ""}`;
  if (/mac/i.test(text)) return "macos";
  if (/win/i.test(text)) return "windows";
  if (/linux/i.test(text)) return "linux";
  return "unknown";
}

function toBytes(value: unknown, errorText: string = t("se esperaban bytes del host")): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new Error(errorText);
}

/** Bytes of a `Uint8Array`, `ArrayBuffer`, `Blob` or a promise of one. */
async function bytesOf(value: unknown): Promise<Uint8Array> {
  const data = await value;
  return toBody(data instanceof Blob ? await data.arrayBuffer() : data);
}

function toBody(value: unknown): Uint8Array {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new Error(t("los binarios deben enviarse como Uint8Array o ArrayBuffer"));
}

const RGBA_HEADER_BYTES = 8;

/** Local date and time for a folder name, such as `20261222-154210`. */
function localStamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** Encodes the `clipboard_read_image` body: width and height (u32 little endian) and RGBA pixels. */
export async function rgbaToPng(body: Uint8Array, doc: Document = globalThis.document): Promise<Blob> {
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
  const context = canvas.getContext("2d") as CanvasRenderingContext2D;
  const pixels = context.createImageData(width, height);
  pixels.data.set(body.subarray(RGBA_HEADER_BYTES));
  context.putImageData(pixels, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error(t("no se pudo convertir la imagen del portapapeles"));
  return blob;
}

function baseName(path: string | null | undefined): string {
  return String(path ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";
}

function parseWindowState(value: unknown): WindowState {
  const source = value && typeof value === "object"
    ? value as { maximized?: unknown; fullscreen?: unknown }
    : null;
  return {
    maximized: source?.maximized === true,
    fullscreen: source?.fullscreen === true,
  };
}

function safeStageName(name: string | null | undefined): string {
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

function isAbsolutePath(path: unknown): boolean {
  return typeof path === "string" && (/^([A-Za-z]:[\\/]|[\\/])/.test(path));
}

function isAllowedUrl(url: string): boolean {
  try {
    const parsed = new URL(String(url));
    return ["http:", "https:", "mailto:"].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function extensionOf(name: string): string {
  const base = String(name ?? "").split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

/** Stable draft file token per note path; valid `[A-Za-z0-9_-]` characters and never a pid. */
export function draftTokenFor(path: string | null | undefined): string {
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

function untitledDraftToken(sequence: number, sessionToken: string | null): string {
  const suffix = String(sessionToken ?? "session").replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 80);
  return `draft-u-${sequence}-${suffix}`;
}

/** Support level for a media file name from a `codec_table` response, or null for other files. */
export function mediaSupport(name: string, table: CodecTable | null | undefined): CodecSupport | null {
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
export function mediaNotice(name: string, table: CodecTable, translate: Translate = t): string | null {
  const ext = extensionOf(name);
  const support = mediaSupport(name, table);
  if (!support || support === "supported") return null;
  const kind = table.video && ext in table.video ? "video" : "audio";
  const webview = table.webview || "WebView";
  if (support === "unsupported") {
    return translate(`Este ${kind} no se puede reproducir en {webview}.`, { webview });
  }
  return translate(`Este ${kind} puede fallar en {webview} porque faltan códecs en el sistema.`, { webview });
}

/**
 * Creates a DesktopHost for the editor.
 *
 * @param [options.invoke] `invoke(cmd, args, options?)`; defaults to Tauri's invoke.
 * @param [options.listen] `listen(event, handler)`; defaults to Tauri's listen.
 * @param [options.translate] i18n function; defaults to the `t` of the editor.
 * @param [options.platform] override platform detection (tests).
 */
export function createDesktopHost({
  invoke: invokeCommand = tauriInvoke,
  listen = tauriListen,
  translate = t,
  platform = detectPlatform(),
  lang = "es",
}: DesktopHostOptions = {}): DesktopHost {
  let session: DesktopSession = { token: null, path: null, version: null, draftToken: null, draftPersisted: new Set<string>() };
  let currentLang: Language = lang;
  let cachedCodecs: CodecTable | null = null;
  let untitledSequence = 0;
  const invoke = async <Name extends CommandName>(
    ...args: [cmd: Name, args?: InvokeArgs, options?: InvokeOptions]
  ): Promise<Commands[Name]> => {
    try {
      return await invokeCommand(...args) as Commands[Name];
    } catch (error) {
      throw translateError(error);
    }
  };
  const preferences = createPreferences({
    read: () => invoke("preferences_read"),
    write: (text) => invoke("preferences_write", { text }),
  });

  function newSession({ token, path = null, version = null }: { token: string; path?: string | null; version?: FileVersion | null }) {
    const draftToken = path
      ? draftTokenFor(path)
      : untitledDraftToken((untitledSequence += 1), token);
    return { token, path, version, draftToken, draftPersisted: new Set<string>() };
  }

  async function ensureToken(): Promise<string> {
    if (session.token) return session.token;
    const created = await invoke("document_new");
    session = newSession({ token: created.token });
    return session.token as string;
  }

  async function pickFile({ mode = "open", suggestedName }: DesktopPickOptions = {}): Promise<DesktopPickedFile | null> {
    const path =
      mode === "save"
        ? await invoke("file_pick_save", { suggestedName: suggestedName ?? null, locale: currentLang })
        : await invoke("file_pick_open", { locale: currentLang });
    if (!path) return null;
    return { path, name: baseName(path) };
  }

  async function setLocale(next: Language = currentLang, accelerators: Record<string, string | null> | null = null): Promise<Language> {
    if (next != null && String(next).trim() !== "") currentLang = String(next) as Language;
    const args = platform === "macos"
      ? { locale: currentLang, accelerators: accelerators ?? null }
      : { locale: currentLang };
    await invoke("set_locale", args);
    return currentLang;
  }

  async function openFile(path?: string): Promise<DesktopOpenedFile | null> {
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
      historyError: translateMessage(opened.historyError ?? null) as string | null,
    };
  }

  async function newFile(): Promise<void> {
    const previousToken = session.token;
    const created = await invoke("document_new");
    session = newSession({ token: created.token });
    if (previousToken && previousToken !== created.token) {
      invoke("document_close", { token: previousToken }).catch(() => {});
    }
  }

  async function closeFile(): Promise<void> {
    const token = session.token;
    if (!token) return;
    session = { token: null, path: null, version: null, draftToken: null, draftPersisted: new Set<string>() };
    await invoke("document_close", { token });
  }

  async function saveFile(options: Partial<DesktopSaveOptions> = {}): Promise<SaveResult> {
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
      draftPersisted: new Set<string>(),
    };
    return { path: saved.path, version: saved.version };
  }

  async function stageAsset(name: string, bytes: Uint8Array): Promise<StagedFile> {
    const token = await ensureToken();
    const body = toBody(bytes);
    return invoke("stage_asset", body, { headers: { token, name: encodeURIComponent(name) } });
  }

  async function readAsset(stagedName: string): Promise<Uint8Array> {
    const token = await ensureToken();
    return toBytes(await invoke("read_staged_asset", { token, name: stagedName }));
  }

  async function discardAssets(names: string[]): Promise<void> {
    const token = await ensureToken();
    await invoke("discard_staged", { token, names });
  }

  async function trashFile(path: string): Promise<void> {
    await invoke("trash_file", { path });
  }

  async function pickMedia(options: Record<string, unknown> = {}): Promise<PickedFile[] | PickedFile | null> {
    const multiple = options.multiple !== false;
    const paths = await invoke("file_pick_media", { multiple, locale: currentLang });
    const files: PickedFile[] = [];
    for (const path of paths ?? []) {
      const bytes = toBytes(await invoke("read_picked_file", { path }));
      files.push({ name: baseName(path), bytes });
    }
    return multiple ? files : (files[0] ?? null);
  }

  async function codecTable(): Promise<CodecTable> {
    if (!cachedCodecs) cachedCodecs = await invoke("codec_table");
    return cachedCodecs;
  }

  async function codecNotice(name: string): Promise<string | null> {
    return mediaNotice(name, await codecTable(), translate);
  }

  async function takePendingOpen(): Promise<string[]> {
    const paths = await invoke("take_pending_open");
    return paths ?? [];
  }

  function onOpenFile(handler: (path: string) => void): () => void {
    let disposed = false;
    let unlisten: (() => void) | null = null;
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

  function onMenuAction(handler: (action: string) => void): () => void {
    let disposed = false;
    let unlisten: (() => void) | null = null;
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

  function onCloseRequested(handler: () => void): () => void {
    let disposed = false;
    let unlisten: (() => void) | null = null;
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

  function onWindowState(handler: (state: WindowState) => void): () => void {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    Promise.resolve(listen("window-state", (event) => handler(parseWindowState(event.payload))))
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

  async function closeWindow(): Promise<void> {
    await invoke("window_close");
  }

  const windowHost: DesktopHostWindow = {
    async drag() {
      await invoke("window_drag");
    },
    async minimize() {
      await invoke("window_minimize");
    },
    async toggleMaximize() {
      await invoke("window_toggle_maximize");
    },
    async state() {
      return parseWindowState(await invoke("window_state"));
    },
    onState: onWindowState,
  };

  async function checkUpdate(): Promise<UpdateInfo> {
    return invoke("update_check");
  }

  async function installUpdate(): Promise<InstalledUpdate> {
    return invoke("update_install");
  }

  async function restartApp(): Promise<void> {
    await invoke("app_restart");
  }

  async function currentDraftToken(): Promise<string> {
    await ensureToken();
    if (!session.draftToken) {
      session.draftToken = session.path ? draftTokenFor(session.path) : untitledDraftToken((untitledSequence += 1), session.token);
    }
    return session.draftToken;
  }

  const draft: DesktopHostDraft = {
    async save(text: string | null, assets: DraftAsset[] = []) {
      const token = await currentDraftToken();
      if (text == null) {
        await invoke("draft_save", { token, draft: null });
        session.draftPersisted = new Set<string>();
        return;
      }
      const persisted = session.draftPersisted ?? (session.draftPersisted = new Set<string>());
      for (const asset of Array.isArray(assets) ? assets : []) {
        const key = asset?.key;
        if (!key || persisted.has(key)) continue;
        let bytes: Uint8Array;
        if (asset.bytes instanceof Uint8Array || ArrayBuffer.isView(asset.bytes) || (asset.bytes as unknown) instanceof ArrayBuffer) {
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
    async restoreAsset({ key, name }: { key?: string; name?: string } = {}) {
      if (!key) return null;
      const draftToken = await currentDraftToken();
      const bytes = toBytes(await invoke("draft_asset_read", { token: draftToken, name: key }));
      const staged = await stageAsset(safeStageName(name ?? key), bytes);
      return { stagedName: staged.stagedName, sizeBytes: staged.sizeBytes ?? bytes.byteLength };
    },
  };
  const drafts: NoteHostDrafts = {
    write: (snapshot, assets = []) => draft.save(snapshot, assets),
    read: () => draft.load(),
    restoreAsset: (descriptor) => draft.restoreAsset(descriptor),
  };

  const history: DesktopHostHistory = {
    async status() {
      const token = await ensureToken();
      return invoke("history_status", { token });
    },
    async checkpoint(files: Partial<CheckpointRequest>, message?: string, clockMs = Date.now()) {
      const request: Partial<CheckpointRequest> = message === undefined && files && typeof files === "object" && "markdown" in files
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
      const assets: { name: string; stagedName: string }[] = [];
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
    async readDoc(id: string) {
      return invoke("history_read_doc", { token: await ensureToken(), id });
    },
    async stageAssets(id: string, names: string[]) {
      return invoke("history_stage_assets", { token: await ensureToken(), id, names });
    },
    async jump(id: string) {
      const token = await ensureToken();
      const jumped: JumpedDocument = await invoke("history_jump", { token, id });
      const assets: (StagedAssetRef & { bytes: Uint8Array })[] = [];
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

  const clipboard: DesktopHostClipboard = {
    async writeImage(image: Uint8Array | Blob | Promise<Blob>) {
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

  const bytes: NoteHostBytes = {
    openFile: () => openFile(),
    saveFile: (options) => saveFile(options),
    stageAsset: async ({ name, bytes: data, blob }) => stageAsset(name, await bytesOf(blob ?? data)),
    readAsset: (stagedName) => readAsset(stagedName),
    discardAssets: (names) => discardAssets(names),
    pickFile: (options) => pickMedia(options),
    openCancelled: () => closeFile(),
  };

  const system: DesktopHostSystem = {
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
    async openUrl(url: string) {
      if (!isAllowedUrl(url)) return;
      await invoke("open_url", { url });
    },
    listFonts: () => invoke("system_fonts"),
    // Only WebKitGTK paints without the GPU by default.
    hasGpuChoice: platform === "linux",
    // Tauri cannot change the icon of the macOS dock.
    hasIconChoice: platform === "linux" || platform === "windows",
    async saveExport({ name, bytes }) {
      const path = await invoke("note_save_export", toBody(bytes), { headers: { name: encodeURIComponent(name), locale: currentLang } });
      return path ? { path } : { cancelled: true };
    },
    async print() {
      await invoke("note_print");
    },
    clearExports: () => invoke("exports_clear"),
    async copyAsExport({ title, markdown, assetPrefix, assets }: NoteExportRequest) {
      const name = `${title.slice(0, 50)} ${localStamp(new Date())}`;
      return invoke("note_copy_export", { token: await ensureToken(), request: { name, markdown, assetPrefix, assets } });
    },
  };

  const host: DesktopHost = {
    name: "desktop",
    platform,
    get lang() {
      return currentLang;
    },
    setLocale,
    async setAppIcon(icon) {
      if (system.hasIconChoice) await invoke("app_icon_set", { icon });
    },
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
    window: windowHost,
    openUrl: (url: string) => system.openUrl(url),
    checkUpdate,
    installUpdate,
    restartApp,
  };
  return host;
}
