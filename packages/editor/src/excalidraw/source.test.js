import { describe, expect, it } from "vitest";
import { isEditableDiagram, parseScene, sceneFile } from "@/excalidraw/source.ts";

const SOURCE = {
  archivePath: "assets/diagrama.excalidraw",
  assetName: "diagrama.excalidraw",
  stagedName: "staged-scene",
  stagedSize: 12,
  role: "source",
};

const chip = (overrides = {}) => ({
  extra: { diagram: { kind: "excalidraw", version: 1 } },
  files: [SOURCE],
  ...overrides,
});

describe("sceneFile", () => {
  it("returns the source file of a version 1 Excalidraw chip", () => {
    expect(sceneFile(chip())).toBe(SOURCE);
  });

  it.each([
    ["a newer version", chip({ extra: { diagram: { kind: "excalidraw", version: 2 } } })],
    ["another kind", chip({ extra: { diagram: { kind: "mermaid", version: 1 } } })],
    ["no diagram", chip({ extra: {} })],
    ["no source role", chip({ files: [{ ...SOURCE, role: "other" }] })],
    ["no stagedName", chip({ files: [{ ...SOURCE, stagedName: "" }] })],
    ["no files", chip({ files: undefined })],
  ])("rejects %s", (_name, item) => {
    expect(sceneFile(item)).toBeNull();
  });

  it("rejects a missing item", () => {
    expect(sceneFile(null)).toBeNull();
  });
});

describe("parseScene", () => {
  it("parses a standard Excalidraw scene", () => {
    const scene = { type: "excalidraw", version: 2, elements: [], appState: {}, files: {} };
    expect(parseScene(JSON.stringify(scene))).toEqual(scene);
  });

  it.each([
    ["broken JSON", "{no"],
    ["a primitive", '"excalidraw"'],
    ["null", "null"],
    ["another type", JSON.stringify({ type: "other", elements: [] })],
    ["no elements array", JSON.stringify({ type: "excalidraw", elements: {} })],
    ["no elements", JSON.stringify({ type: "excalidraw" })],
  ])("rejects %s", (_name, text) => {
    expect(parseScene(text)).toBeNull();
  });
});

describe("isEditableDiagram", () => {
  it("accepts Mermaid code and an Excalidraw scene file", () => {
    expect(isEditableDiagram({ extra: { diagram: { kind: "mermaid", version: 1, code: "pie" } } })).toBe(true);
    expect(isEditableDiagram(chip())).toBe(true);
  });

  it.each([
    ["a newer Excalidraw version", chip({ extra: { diagram: { kind: "excalidraw", version: 2 } } })],
    ["another kind", chip({ extra: { diagram: { kind: "other", version: 1 } } })],
    ["no scene file", chip({ files: [] })],
    ["no extra", { files: [SOURCE] }],
  ])("rejects %s", (_name, item) => {
    expect(isEditableDiagram(item)).toBe(false);
  });
});
