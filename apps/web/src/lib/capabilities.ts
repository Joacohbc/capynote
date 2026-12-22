// Browser capability detection for the web host. All decisions are pure and take an injectable
// environment so tests can exercise secure contexts, file:// and missing APIs.
export function detectCapabilities(env = globalThis) {
  const protocol = env?.location?.protocol ?? "";
  const isFile = protocol === "file:";
  const isSecure = env?.isSecureContext === true;
  const hasOpenPicker = typeof env?.showOpenFilePicker === "function";
  const hasSavePicker = typeof env?.showSaveFilePicker === "function";
  const navigator = env?.navigator ?? {};
  const clipboard = navigator.clipboard ?? {};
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
export function selectFileIoMode(capabilities) {
  return capabilities?.fileSystemAccess ? "fsa" : "fallback";
}
