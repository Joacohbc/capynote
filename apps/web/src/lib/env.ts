/// <reference types="vite/client" />

// Browser surface the web app reads through `env`; every member is optional because tests and
// older browsers lack them and the code checks before using them.

export interface WebClipboardItem {
  readonly types?: readonly string[];
  getType(type: string): Promise<Blob>;
}

export interface WebClipboard {
  read?(): Promise<readonly WebClipboardItem[]>;
  write?(data: ClipboardItem[]): Promise<void>;
  readText?(): Promise<string>;
  writeText?(text: string): Promise<void>;
}

export interface WebNavigator {
  clipboard?: WebClipboard;
  storage?: { getDirectory?(): Promise<FileSystemDirectoryHandle> };
  serviceWorker?: unknown;
}

export interface LocalFontData {
  family: string;
}

export interface FilePickerAcceptType {
  description?: string;
  accept: Record<string, string | string[]>;
}

export interface OpenFilePickerOptions {
  multiple?: boolean;
  types?: FilePickerAcceptType[];
}

export interface SaveFilePickerOptions {
  suggestedName?: string;
  types?: FilePickerAcceptType[];
}

export interface WebFileHandle extends FileSystemFileHandle {
  queryPermission?(descriptor?: { mode?: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(descriptor?: { mode?: "read" | "readwrite" }): Promise<PermissionState>;
}

export interface WebEnv {
  location?: { protocol?: string };
  isSecureContext?: boolean;
  showOpenFilePicker?: (options?: OpenFilePickerOptions) => Promise<WebFileHandle[] | WebFileHandle>;
  showSaveFilePicker?: (options?: SaveFilePickerOptions) => Promise<WebFileHandle>;
  queryLocalFonts?: () => Promise<LocalFontData[]>;
  navigator?: WebNavigator;
  ClipboardItem?: typeof ClipboardItem;
  indexedDB?: IDBFactory;
  document?: Document;
  Blob?: typeof Blob;
  URL?: typeof URL;
  setTimeout?: typeof setTimeout;
  print?: () => void;
  confirm?: (message?: string) => boolean;
  open?: (url?: string | URL, target?: string, features?: string) => Window | null;
  window?: WebEnv;
  localStorage?: Storage;
  addEventListener?: {
    <K extends keyof WindowEventMap>(type: K, listener: (this: Window, event: WindowEventMap[K]) => void, options?: boolean | AddEventListenerOptions): void;
    (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void;
  };
  removeEventListener?: {
    <K extends keyof WindowEventMap>(type: K, listener: (this: Window, event: WindowEventMap[K]) => void, options?: boolean | EventListenerOptions): void;
    (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions): void;
  };
}
