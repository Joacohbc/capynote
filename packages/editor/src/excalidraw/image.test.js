import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { initCore } from "@/core.ts";
import { sceneImage } from "@/excalidraw/image.ts";

const wasmBytes = readFileSync(join(import.meta.dirname, "../../../core-wasm/pkg/carpinote_core_wasm_bg.wasm"));

beforeAll(async () => {
  await initCore(wasmBytes);
});

const EXPORTED = {
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"></svg>',
  scene: '{"type":"excalidraw","version":2,"source":"carpinote","elements":[],"appState":{},"files":{}}',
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

  it("names the SVG and scene after an optional base name", async () => {
    const staged = [];
    const stageFile = vi.fn(async ({ name, blob }) => {
      staged.push(name);
      return { stagedName: `staged-${staged.length}-${name}`, sizeBytes: blob.size };
    });
    const confirmFiles = vi.fn(async () => true);

    const result = await sceneImage(EXPORTED, {
      baseName: "plano.excalidraw",
      stageFile,
      confirmFiles,
    });

    expect(result.assetName).toBe("plano.svg");
    expect(result.files[0]).toMatchObject({
      archivePath: "assets/plano.excalidraw",
      assetName: "plano.excalidraw",
      role: "source",
    });
    expect(staged).toEqual(["plano.svg", "plano.excalidraw"]);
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
