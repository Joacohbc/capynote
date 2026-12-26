// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { chipFiles, chipInfo, extensionOf, formatBytes, mediaLabel, mimeFor } from "@/assets/media.ts";

describe("media helpers", () => {
  it("finds extensions and MIME types", () => {
    expect(extensionOf("assets/01-foto.PNG")).toBe("png");
    expect(extensionOf("noext")).toBe("");
    expect(mimeFor("clip.mp4")).toBe("video/mp4");
    expect(mimeFor("voz.opus")).toBe("audio/ogg");
    expect(mimeFor("diagrama.svg")).toBe("image/svg+xml");
    expect(mimeFor("archivo.bin")).toBe("application/octet-stream");
  });

  it("formats sizes and translated media labels", () => {
    expect(formatBytes(512)).toBe("1 KB");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(mediaLabel("image", (s) => s)).toBe("Imagen");
    expect(mediaLabel("video", (s) => s)).toBe("Video");
    expect(mediaLabel("audio", (s) => s)).toBe("Audio");
  });

  it("reads chip metadata and associated files from dataset", () => {
    const el = document.createElement("span");
    el.dataset.media = "video";
    el.dataset.asset = "clip.mp4";
    el.dataset.staged = "staged-1-clip.mp4";
    el.dataset.caption = "demo";
    el.dataset.size = "42";
    el.dataset.files = JSON.stringify([{ assetName: "source.txt", archivePath: "assets/01-source.txt" }]);
    const info = chipInfo(el, 2);
    expect(info).toMatchObject({ n: 3, media: "video", name: "clip.mp4", caption: "demo", size: 42, staged: "staged-1-clip.mp4" });
    expect(chipFiles(el)).toEqual([{ assetName: "source.txt", archivePath: "assets/01-source.txt" }]);
    el.dataset.files = "not json";
    expect(chipFiles(el)).toEqual([]);
  });
});
