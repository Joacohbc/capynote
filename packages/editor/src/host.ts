// NoteHost contract between packages/editor and a host environment (web, desktop, capy).
// The editor only moves bytes through this object and never imports Tauri, disk, network or
// browser file APIs directly. Binaries are always Uint8Array/Blob, never base64 or JSON.

export type Language = "es" | "en";
export type TranslateParams = Record<string, unknown> | null;
export type Translate = (text: string, params?: TranslateParams) => string;

type Awaitable<T> = T | Promise<T>;

export interface NoteFile {
  path?: string | null;
  bytes: Uint8Array;
  /** State of the file on disk, when the host can tell that it changed. */
  version?: unknown;
}

export interface SaveRequest {
  path?: string;
  bytes: Uint8Array;
  suggestedName?: string;
}

export interface SaveResult {
  path?: string;
  version?: unknown;
  cancelled?: boolean;
  history?: HistoryStatus;
  /** Older name of `history` still returned by some hosts. */
  historyStatus?: HistoryStatus;
}

export interface PickedFile {
  name: string;
  bytes?: Uint8Array;
  /** File or Blob picked by the host; large attachments stay as blobs until needed. */
  blob?: Blob;
}

export interface StagedAsset {
  /** Opaque identifier the host uses to later read this binary. */
  stagedName: string;
  sizeBytes?: number;
}

export interface ClipboardImage {
  bytes?: Uint8Array;
  blob?: Blob;
  type?: string;
  name?: string;
}

export interface Trailer {
  key: string;
  value: string;
}

export interface HistoryCommit {
  id: string;
  message: string;
  time: number;
  trailers: Trailer[];
}

export interface HistoryStatus {
  commits: HistoryCommit[];
  current: string | null;
  undo: string | null;
  redo: string | null;
  total: number;
}

export interface CheckpointRequest {
  markdown: string;
  docJson: string;
  title: string;
  message: string;
  clockMs: number | null;
  /** Descriptors only; the host reuses staged bytes already in its staging. */
  assets: { name: string; stagedName?: string; bytes?: Uint8Array }[];
  /** `Asset: <chip id>` marks the checkpoint of one attachment. */
  trailers?: Trailer[];
}

export interface JumpedNote {
  markdown: string;
  docJson: string | null;
  meta: string;
  title: string;
  sourceVersion: number;
  /** Why the note must stay read-only, when the host reports it. */
  readOnlyReason?: string | null;
  assets: { name: string; stagedName?: string; bytes: Uint8Array }[];
}

export interface NoteHostHistory {
  /** Current commits, current/undo/redo ids and total. */
  status(): Promise<HistoryStatus>;
  checkpoint(request: CheckpointRequest): Promise<HistoryStatus>;
  /** Moves the note to a commit. */
  jump(id: string): Promise<JumpedNote>;
  /** Bundle to store in the archive; null when there is no history. */
  export?(): Promise<Uint8Array | null>;
  /** `doc.json` of a commit without moving the note. */
  readDoc?(id: string): Promise<string | null>;
  /**
   * Stages assets of a commit under fresh names without moving the note. Per-attachment history
   * needs both this and `readDoc`.
   */
  stageAssets?(id: string, names: string[]): Promise<{ name: string; stagedName: string; sizeBytes: number }[]>;
}

export interface NoteHostActionContext {
  host: NoteHost;
  getDoc(): unknown;
  getMarkdown(): string;
  save(): Promise<SaveResult | null>;
  notice(message: string): void;
}

export interface NoteHostAction {
  id: string;
  label: string | ((t: Translate) => string);
  title?: string;
  run?(context: NoteHostActionContext): Awaitable<void>;
  onClick?(context: NoteHostActionContext): Awaitable<void>;
}

export interface NoteHostBytes {
  /** Returns the note to edit, or null for a new untitled note. */
  openFile(): Promise<NoteFile | null>;
  /** Writes a packed archive; returns `{cancelled: true}` when the user cancels instead of throwing. */
  saveFile(file: SaveRequest): Promise<SaveResult | null>;
  /** Stores a picked/pasted binary (bytes or blob, never both). */
  stageAsset(file: PickedFile): Promise<StagedAsset>;
  /** Reads a previously staged binary. */
  readAsset(stagedName: string): Promise<Uint8Array>;
  /** Drops staged binaries that never reached the note. */
  discardAssets?(names: string[]): Awaitable<void>;
  /** Reads only the leading bytes of a staged blob (large-image dimensions without copying it). */
  headOf?(stagedName: string, maxBytes?: number): Promise<Uint8Array>;
  /** Object URL for a staged blob; the editor revokes it on close. */
  urlFor?(stagedName: string): Promise<string>;
  /** Host file picker for media. */
  pickFile(options?: Record<string, unknown>): Promise<PickedFile[] | PickedFile | null>;
  /** Lets the host discard caches or close a session when the open warnings dialog is cancelled. */
  openCancelled?(): Awaitable<void>;
}

export interface NoteHostClipboard {
  /** Resolves to "" when there is no text and rejects when it cannot be read. */
  readText?(): Promise<string>;
  writeText?(text: string): Promise<void>;
  /** Takes a PNG, possibly pending, must start inside the click and rejects on failure. */
  writeImage?(image: Uint8Array | Blob | Promise<Blob>): Promise<void>;
  readImage?(): Promise<ClipboardImage | null>;
}

export interface ConfirmRequest {
  kind?: string;
  message: string;
  detail?: string;
  action?: string;
  cancel?: string;
  /** Marks destructive confirmations. */
  danger?: boolean;
}

export interface NoteExportRequest {
  title: string;
  /** Each attachment appears as `assetPrefix` followed by its `exportName`. */
  markdown: string;
  /** Unique to the request, so it never matches text of the note. */
  assetPrefix: string;
  assets: { stagedName: string; exportName: string }[];
}

export interface UpdateStatus {
  /** `busy` when an update is already being installed or waits for a restart. */
  state: "current" | "available" | "busy";
  /** Newest version, which is the running one when `state` is `current`. */
  version: string;
  /** Whether `start` installs it; otherwise it opens the download page. */
  canInstall: boolean;
}

export interface NoteHostUpdates {
  /** Looks for a new version now; rejects when it cannot tell. */
  check(): Promise<UpdateStatus>;
  /** Installs or downloads the version found by `check`. */
  start(): Awaitable<void>;
}

export interface NoteHostSystem {
  clipboard?: NoteHostClipboard;
  /** Translates Spanish source strings (hosts may override). */
  t?: Translate;
  /** Shows a short notice. */
  notice(message: string): Awaitable<void>;
  /** Host-native confirmation, used only when `features.nativeConfirm` is true. */
  confirm?(request: ConfirmRequest): Promise<boolean>;
  /**
   * Opens an already-normalized http(s) or mailto URL (new tab with noopener in web, system browser
   * on desktop/capy).
   */
  openUrl?(url: string): Awaitable<void>;
  /**
   * Font families installed on this computer, to suggest them in Preferences; missing when the host
   * cannot list them.
   */
  listFonts?(): Promise<string[]>;
  /** Whether the user can choose to paint with the GPU (`gpuCompositing`), which needs a restart. */
  hasGpuChoice?: boolean;
  /** Whether the host shows the icon chosen by the user (`appIcon`) outside the page. */
  hasIconChoice?: boolean;
  /** Lets the user look for new versions in Preferences; missing when the host does not update itself. */
  updates?: NoteHostUpdates;
  /** Deletes the folders left by `copyAsExport` and returns how many there were. */
  clearExports?(): Promise<number>;
  /** Alias for `bytes.openCancelled`. */
  openCancelled?(): Awaitable<void>;
  /** UI language for host-translated views such as the history panel timestamps. */
  lang?: Language;
  /** Overrides the suggested default `.carpi` filename; falls back to `t("sin-titulo.carpi")`. */
  defaultFilename?: string | ((title: string, translate: Translate) => string);
  /** Rewrites the markdown copied from a selection (for example capy asset paths). */
  exportSelection?(markdown: string, assets: { name?: string; stagedName: string; exportName: string }[]): string;
  /**
   * Writes the note and its files to a folder of the app and copies the markdown with the paths to
   * them. The editor hides the action when the host cannot do it.
   */
  copyAsExport?(request: NoteExportRequest): Promise<{ folder: string }>;
  /** Saves an exported file where the user chooses, or downloads it. */
  saveExport?(file: { name: string; type: string; bytes: Uint8Array }): Promise<{ path?: string; cancelled?: boolean }>;
  /** Opens the system print dialog, which can save as PDF, for the page that the editor prepared. */
  print?(): Awaitable<void>;
  /** Older name of `drafts`. */
  draft?: { save?(snapshot: string | null): Awaitable<void>; load?(): Promise<string | null> };
}

export interface DraftAsset {
  key: string;
  name: string;
  sizeBytes?: number;
  stagedName?: string;
  bytes?: Uint8Array;
}

export interface NoteHostDrafts {
  /**
   * Persists referenced host assets before the snapshot on every debounced change and on
   * visibility/unload/destroy; `write(null)` clears the draft after a clean save or discard.
   */
  write(snapshot: string | null, assets?: DraftAsset[]): Awaitable<void>;
  /** Loads on open. */
  read(): Promise<string | null>;
  /** Restages a durable draft asset after a restart. */
  restoreAsset?(descriptor: { key: string; name?: string }): Promise<StagedAsset | string | null>;
}

export interface NoteHostFeatures {
  /** The history UI renders only when this is true. */
  history: boolean;
  /** Reading an image. */
  clipboardImage: boolean;
  /** Copying an image. */
  clipboardImageWrite?: boolean;
  nativeConfirm?: boolean;
}

/** Stored user preferences (see preferences). */
export interface NoteHostPreferences {
  load(): Promise<void>;
  /** `get("language")` is null for the system language or a LANGUAGES id. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each key has its own type
  get(key: string): any;
  /**
   * Applies immediately, throws on unknown keys/values, resolves false when it could not be stored,
   * and writes only known keys while keeping unknown stored keys.
   */
  set(key: string, value: unknown): Promise<boolean>;
  reset(): Promise<boolean>;
  subscribe(listener: () => void): () => void;
}

/** Older flat aliases of `system` members that hosts may still expose at the root. */
export interface FlatNoteHost extends Partial<Pick<NoteHostSystem,
  "notice" | "confirm" | "openUrl" | "openCancelled" | "exportSelection" | "defaultFilename"
>> {}

export interface NoteHost extends FlatNoteHost {
  bytes: NoteHostBytes;
  system: NoteHostSystem;
  drafts?: NoteHostDrafts;
  features: NoteHostFeatures;
  /** Required only when `features.history` is true; never touched otherwise. */
  history?: NoteHostHistory;
  /** Extra toolbar buttons supplied by the host. */
  actions?: NoteHostAction[];
  /** The editor shows its Preferences button and dialog only when the host provides this store. */
  preferences?: NoteHostPreferences;
  lang?: Language;
  t?: Translate;
  /** Media codec warning for an attachment name, or null when it is expected to play. */
  codecNotice?(name: string): Awaitable<string | null>;
}
