import { describe, expect, it } from "vitest";
import { DEFAULT_NOTE_NAME, downloadName, extensionFromMime, stagedNameFor } from "@/lib/names.js";

describe("download and staging names", () => {
  it("keeps a single safe basename and forces the .capynote extension", () => {
    expect(downloadName("notas/mi nota.capynote")).toBe("mi nota.capynote");
    expect(downloadName("C:\\notas\\mi nota")).toBe("mi nota.capynote");
    expect(downloadName("mi:nota?*")).toBe("mi-nota--.capynote");
    expect(downloadName("")).toBe(DEFAULT_NOTE_NAME);
    expect(downloadName("...")).toBe(DEFAULT_NOTE_NAME);
    expect(downloadName("MAYUS.CAPYNOTE")).toBe("MAYUS.CAPYNOTE");
  });

  it("builds opaque staging names without path separators", () => {
    expect(stagedNameFor(3, "../dir/foto 1.png")).toBe("stage-3-foto-1.png");
    expect(stagedNameFor(1, "")).toBe("stage-1-adjunto");
  });

  it("maps clipboard mime types to file extensions", () => {
    expect(extensionFromMime("image/jpeg")).toBe("jpg");
    expect(extensionFromMime("image/png")).toBe("png");
    expect(extensionFromMime("image/webp")).toBe("webp");
  });
});
