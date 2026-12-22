import { describe, expect, it } from "vitest";
import { detectCapabilities, selectFileIoMode } from "@/lib/capabilities.ts";

function env(overrides = {}) {
  return {
    location: { protocol: "https:" },
    isSecureContext: true,
    showOpenFilePicker: () => {},
    showSaveFilePicker: () => {},
    ClipboardItem: class {},
    navigator: {
      clipboard: { read: async () => [] },
      storage: { getDirectory: async () => ({}) },
      serviceWorker: {},
    },
    indexedDB: {},
    ...overrides,
  };
}

describe("web capabilities", () => {
  it("selects File System Access only in a secure non-file context with both pickers", () => {
    const caps = detectCapabilities(env());
    expect(caps.fileSystemAccess).toBe(true);
    expect(selectFileIoMode(caps)).toBe("fsa");

    expect(selectFileIoMode(detectCapabilities(env({ showOpenFilePicker: undefined })))).toBe("fallback");
    expect(selectFileIoMode(detectCapabilities(env({ showSaveFilePicker: undefined })))).toBe("fallback");
    expect(selectFileIoMode(detectCapabilities(env({ isSecureContext: false })))).toBe("fallback");
    expect(selectFileIoMode(detectCapabilities(env({
      location: { protocol: "http:" },
      isSecureContext: false,
    })))).toBe("fallback");
  });

  it("forces fallback and memory storage from file:// even if the browser exposes pickers", () => {
    const caps = detectCapabilities(env({ location: { protocol: "file:" } }));
    expect(caps.fileSystemAccess).toBe(false);
    expect(caps.opfs).toBe(false);
    expect(caps.indexedDB).toBe(false);
    expect(caps.serviceWorker).toBe(false);
    expect(selectFileIoMode(caps)).toBe("fallback");
  });

  it("enables clipboard image only in secure contexts with ClipboardItem and clipboard.read", () => {
    expect(detectCapabilities(env()).clipboardImage).toBe(true);
    expect(detectCapabilities(env({ isSecureContext: false })).clipboardImage).toBe(false);
    expect(detectCapabilities(env({ ClipboardItem: undefined })).clipboardImage).toBe(false);
    expect(detectCapabilities(env({ navigator: { clipboard: {} } })).clipboardImage).toBe(false);
  });

  it("enables copying images only in secure contexts with ClipboardItem and clipboard.write", () => {
    const writable = { navigator: { clipboard: { write: async () => {} } } };
    expect(detectCapabilities(env(writable)).clipboardImageWrite).toBe(true);
    expect(detectCapabilities(env(writable)).clipboardImage).toBe(false);
    expect(detectCapabilities(env()).clipboardImageWrite).toBe(false);
    expect(detectCapabilities(env({ ...writable, isSecureContext: false })).clipboardImageWrite).toBe(false);
    expect(detectCapabilities(env({ ...writable, ClipboardItem: undefined })).clipboardImageWrite).toBe(false);
  });
});
