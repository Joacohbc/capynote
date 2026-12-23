// Result shapes of the Tauri commands in apps/desktop/src-tauri, copied from the Rust structs
// (serde camelCase). Binary response bodies are raw and untrusted, so they stay `unknown`.
import type { HistoryStatus } from "carpinote-editor";

export type Platform = "macos" | "windows" | "linux" | "unknown";

export type CodecSupport = "supported" | "partial" | "unsupported";

export interface AppInfo {
  version: string;
  platform: Platform;
  modKey: string;
  dataDir: string;
}

export interface CodecTable {
  platform: Platform;
  webview: string;
  modKey: string;
  video: Record<string, CodecSupport>;
  audio: Record<string, CodecSupport>;
}

export interface FileVersion {
  mtimeMs: number;
  hash: string;
}

export interface WindowState {
  maximized: boolean;
  fullscreen: boolean;
}

export interface NewDocument {
  token: string;
}

export interface OpenedDocument {
  token: string;
  path: string;
  name: string;
  sizeBytes: number;
  version: FileVersion;
  historyError: string | null;
}

export interface PreparedSave {
  path: string;
}

export interface SavedDocument {
  path: string;
  version: FileVersion;
}

export interface StagedFile {
  stagedName: string;
  sizeBytes: number;
}

export interface StagedAssetRef {
  name: string;
  stagedName: string;
  sizeBytes: number;
}

export interface JumpedDocument {
  markdown: string;
  docJson: string | null;
  meta: string;
  title: string;
  sourceVersion: number;
  assets: StagedAssetRef[];
}

export interface UpdateInfo {
  enabled: boolean;
  canInstall: boolean;
  current: string;
  latest: string | null;
  available: boolean;
  notes: string;
  url: string;
}

export interface InstalledUpdate {
  version: string;
}

export interface Commands {
  app_info: AppInfo;
  codec_table: CodecTable;
  file_pick_open: string | null;
  file_pick_save: string | null;
  file_pick_media: string[];
  read_picked_file: unknown;
  trash_file: void;
  open_url: void;
  set_locale: void;
  document_new: NewDocument;
  document_open: OpenedDocument;
  document_bytes: unknown;
  document_prepare_save: PreparedSave;
  document_save_bytes: SavedDocument;
  document_close: void;
  stage_asset: StagedFile;
  read_staged_asset: unknown;
  discard_staged: void;
  draft_save: void;
  draft_read: string | null;
  draft_asset_save: void;
  draft_asset_read: unknown;
  history_status: HistoryStatus;
  history_checkpoint: HistoryStatus;
  history_read_doc: string | null;
  history_stage_assets: StagedAssetRef[];
  history_jump: JumpedDocument;
  history_export: unknown;
  note_copy_export: { folder: string };
  note_print: unknown;
  note_save_export: string | null;
  clipboard_write_image: void;
  clipboard_read_image: unknown;
  clipboard_read_text: string;
  system_fonts: string[];
  exports_clear: number;
  app_icon_set: void;
  take_pending_open: string[];
  preferences_read: string | null;
  preferences_write: void;
  window_close: void;
  window_drag: void;
  window_minimize: void;
  window_toggle_maximize: void;
  window_state: WindowState;
  update_check: UpdateInfo;
  update_install: InstalledUpdate;
  app_restart: void;
}

export type CommandName = keyof Commands;
