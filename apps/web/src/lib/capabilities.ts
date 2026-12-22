// Browser capability detection for the web host. All decisions are pure and take an injectable
// environment so tests can exercise secure contexts, file:// and missing APIs.
import type { WebEnv, WebNavigator, WebClipboard } from "@/lib/env.ts";

export interface Capabilities {
  protocol: string;
  isFile: boolean;
  isSecure: boolean;
  fileSystemAccess: boolean;
  clipboardImage: boolean;
  clipboardImageWrite: boolean;
  serviceWorker: boolean;
  opfs: boolean;
  indexedDB: boolean;
}

export type FileIoMode = "fsa" | "fallback";

export function detectCapabilities(env: WebEnv = globalThis): Capabilities {
  const protocol = env?.location?.protocol ?? "";
  const isFile = protocol === "file:";
  const isSecure = env?.isSecureContext === true;
  const hasOpenPicker = typeof env?.showOpenFilePicker === "function";
  const hasSavePicker = typeof env?.showSaveFilePicker === "function";
  const navigator: WebNavigator = env?.navigator ?? {};
  const clipboard: WebClipboard = navigator.clipboard ?? {};
  const clipboardImage = isSecure
    && typeof env?.ClipboardItem === "function"
    && typeof clipboard.read === "function";
  const clipboardImageWrite = isSecure
    && typeof env?.ClipboardItem === "function"
    && typeof clipboard.write === "function";
  return {
    protocol,
    isFile,
    isSecure,
    fileSystemAccess: !isFile && isSecure && hasOpenPicker && hasSavePicker,
    clipboardImage,
    clipboardImageWrite,
    serviceWorker: !isFile && /^https?:$/.test(protocol) && "serviceWorker" in navigator,
    opfs: !isFile && typeof navigator.storage?.getDirectory === "function",
    indexedDB: !isFile && env?.indexedDB != null,
  };
}

/** File System Access requires a secure non-file context; anything else uses the fallback. */
export function selectFileIoMode(capabilities?: Partial<Capabilities> | null): FileIoMode {
  return capabilities?.fileSystemAccess ? "fsa" : "fallback";
}
