import { describe, expect, it } from "vitest";
import { detectCapabilities, selectFileIoMode } from "@/lib/capabilities.js";
import { saveWithDownload } from "@/lib/fsAccess.js";

describe("download fallback", () => {
  it("creates a Blob URL with the normalized download name and revokes it", () => {
    const clicks = [];
    const anchor = {
      style: {},
      click: () => clicks.push({ href: anchor.href, download: anchor.download }),
      remove: () => { anchor.removed = true; },
    };
    const created = [];
    const revoked = [];
    const timers = [];
    const env = {
      Blob,
      URL: {
        createObjectURL: (blob) => { created.push(blob); return "blob:test"; },
        revokeObjectURL: (url) => revoked.push(url),
      },
      document: {
        createElement: () => anchor,
        body: { appendChild: () => {} },
      },
      setTimeout: (fn) => { timers.push(fn); return 1; },
    };
    const result = saveWithDownload(env, { path: "dir/Mi nota", bytes: new Uint8Array([1, 2, 3]) });
    expect(result).toEqual({ path: "Mi nota.capynote" });
    expect(created).toHaveLength(1);
    expect(created[0].type).toBe("application/zip");
    expect(clicks).toEqual([{ href: "blob:test", download: "Mi nota.capynote" }]);
    expect(anchor.removed).toBe(true);
    expect(revoked).toHaveLength(0);
    timers.forEach((fn) => fn());
    expect(revoked).toEqual(["blob:test"]);
  });

  it("chooses the fallback mode when File System Access is unavailable or insecure", () => {
    const caps = detectCapabilities({
      location: { protocol: "https:" },
      isSecureContext: true,
      navigator: {},
    });
    expect(selectFileIoMode(caps)).toBe("fallback");
    expect(selectFileIoMode({ fileSystemAccess: true })).toBe("fsa");
  });
});
