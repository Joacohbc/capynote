import { describe, expect, it, vi } from "vitest";
import { sceneImage } from "@/excalidraw/image.js";

const EXPORTED = {
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"></svg>',
  scene: '{"type":"excalidraw","version":2,"source":"capynote","elements":[],"appState":{},"files":{}}',
  width: 120,
  height: 80,
};

describe("sceneImage", () => {
  it("stages the SVG and scene, keeping unknown files and extra of the item", async () => {
    const staged = [];
    const stageFile = vi.fn(async ({ name, blob }) => {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      staged.push({ name, type: blob.type, text: new TextDecoder().decode(bytes) });
      return { stagedName: `staged-${staged.length}-${name}`, sizeBytes: bytes.byteLength };
    });
    const item = {
      files: [
        { archivePath: "assets/otro.bin", assetName: "otro.bin", stagedName: "staged-otro", stagedSize: 3, role: "other" },
        { archivePath: "assets/diagrama.excalidraw", assetName: "diagrama.excalidraw", stagedName: "staged-old", stagedSize: 1, role: "source", custom: "kept" },
      ],
      extra: { diagram: { kind: "excalidraw", version: 1, camera: "kept" }, other: "kept" },
    };
    const confirmFiles = vi.fn(async () => true);

    const result = await sceneImage(EXPORTED, { item, stageFile, confirmFiles });

    expect(result).toMatchObject({
      stagedName: "staged-1-diagrama.svg",
      assetName: "diagrama.svg",
      width: 120,
      height: 80,
      extra: { diagram: { kind: "excalidraw", version: 1, camera: "kept" }, other: "kept" },
    });
    expect(result.files).toHaveLength(2);
    expect(result.files[0]).toEqual(item.files[0]);
    expect(result.files[1]).toMatchObject({
      archivePath: "assets/diagrama.excalidraw",
      assetName: "diagrama.excalidraw",
      stagedName: "staged-2-diagrama.excalidraw",
      role: "source",
      custom: "kept",
    });
    expect(confirmFiles).toHaveBeenCalledWith([
      { name: "diagrama.svg", bytes: EXPORTED.svg.length },
      { name: "diagrama.excalidraw", bytes: EXPORTED.scene.length },
    ]);
    expect(staged).toEqual([
      { name: "diagrama.svg", type: "image/svg+xml", text: EXPORTED.svg },
      { name: "diagrama.excalidraw", type: "application/json", text: EXPORTED.scene },
    ]);
  });

  it("returns null without staging when the user declines the size warning", async () => {
    const stageFile = vi.fn();
    const result = await sceneImage(EXPORTED, {
      item: null,
      stageFile,
      confirmFiles: vi.fn(async () => false),
    });
    expect(result).toBeNull();
    expect(stageFile).not.toHaveBeenCalled();
  });
});
