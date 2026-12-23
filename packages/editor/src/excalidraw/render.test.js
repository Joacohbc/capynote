import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rendered: null,
  api: null,
  unmount: vi.fn(),
  exportToSvg: vi.fn(),
  serializeAsJSON: vi.fn(),
  restore: vi.fn(),
  convertToExcalidrawElements: vi.fn(),
}));

vi.mock("react", () => ({
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
}));

vi.mock("react-dom/client", () => ({
  createRoot: () => ({
    render: (tree) => {
      mocks.rendered = tree;
      tree.props.excalidrawAPI(mocks.api);
    },
    unmount: mocks.unmount,
  }),
}));

vi.mock("@excalidraw/excalidraw", () => ({
  Excalidraw: Symbol("Excalidraw"),
  MainMenu: { DefaultItems: { ClearCanvas: Symbol("ClearCanvas"), ToggleTheme: Symbol("ToggleTheme"), ChangeCanvasBackground: Symbol("ChangeCanvasBackground") } },
  exportToSvg: mocks.exportToSvg,
  serializeAsJSON: mocks.serializeAsJSON,
  restore: mocks.restore,
  convertToExcalidrawElements: mocks.convertToExcalidrawElements,
  CaptureUpdateAction: { IMMEDIATELY: "IMMEDIATELY" },
  getCommonBounds: (elements) => [
    Math.min(...elements.map((e) => e.x)),
    Math.min(...elements.map((e) => e.y)),
    Math.max(...elements.map((e) => e.x + e.width)),
    Math.max(...elements.map((e) => e.y + e.height)),
  ],
}));

// The conversion has its own tests; here it reads the image.
vi.mock("@excalidraw/mermaid-to-excalidraw", () => ({ parseMermaidToExcalidraw: async () => { throw new Error("rejected"); } }));

import { Excalidraw } from "@excalidraw/excalidraw";
import { exportStoredScene, mountScene, sceneFromMermaid } from "@/excalidraw/render.ts";

describe("mountScene", () => {
  beforeEach(() => {
    mocks.rendered = null;
    mocks.api = null;
    mocks.unmount.mockReset();
    mocks.exportToSvg.mockReset();
    mocks.serializeAsJSON.mockReset();
    mocks.restore.mockReset();
    mocks.convertToExcalidrawElements.mockReset();
  });

  it("exports non-deleted elements with the one-object exportToSvg call", async () => {
    const active = { id: "a1", type: "text", isDeleted: false, text: '"source": "x"' };
    const deleted = { id: "d1", type: "rectangle", isDeleted: true };
    const appState = {
      viewBackgroundColor: "#fafafa",
      exportBackground: false,
      exportWithDarkMode: true,
      exportEmbedScene: true,
    };
    const files = { f1: { id: "f1" } };
    mocks.api = {
      getSceneElements: () => [active, deleted],
      getAppState: () => appState,
      getFiles: () => files,
    };
    mocks.serializeAsJSON.mockImplementation((elements, state, sceneFiles, type) => JSON.stringify({
      type: "excalidraw",
      version: 2,
      source: "http://localhost/app/",
      elements,
      appState: state,
      files: sceneFiles,
      exportedAs: type,
    }, null, 2));
    mocks.exportToSvg.mockImplementation(async (options) => {
      const { elements, appState: exportedState, files: exportedFiles } = options;
      if (!Array.isArray(elements) || !exportedState || !exportedFiles) throw new Error("exportToSvg expects one object");
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("width", String(80 + elements.length * 40));
      svg.setAttribute("height", "60");
      svg.setAttribute("data-elements", elements.map((element) => element.id).join(","));
      return svg;
    });

    const target = document.createElement("div");
    const scene = await mountScene(target, { theme: "dark", lang: "en" });
    expect(mocks.rendered.type).toBe(Excalidraw);
    expect(mocks.rendered.props.theme).toBe("dark");
    expect(mocks.rendered.props.langCode).toBe("en");
    expect(mocks.rendered.props.initialData).toBeNull();
    expect(mocks.restore).not.toHaveBeenCalled();
    expect(scene.hasElements()).toBe(true);

    const exported = await scene.export();
    expect(mocks.exportToSvg).toHaveBeenCalledTimes(1);
    const [options] = mocks.exportToSvg.mock.calls[0];
    expect(mocks.exportToSvg.mock.calls[0]).toHaveLength(1);
    expect(options.elements).toEqual([active]);
    expect(options.files).toBe(files);
    expect(options.appState).toMatchObject({
      viewBackgroundColor: "#fafafa",
      exportBackground: true,
      exportWithDarkMode: false,
      exportEmbedScene: false,
    });

    expect(exported.width).toBe(120);
    expect(exported.height).toBe(60);
    expect(exported.svg).toContain('width="120"');
    expect(exported.svg).toContain("a1");
    expect(exported.svg).not.toContain("d1");

    const data = JSON.parse(exported.scene);
    expect(data.source).toBe("carpinote");
    expect(data.elements).toEqual([active]);
    expect(data.elements[0].text).toBe('"source": "x"');
    expect(exported.scene).toContain('\n  "source": "carpinote"');

    scene.destroy();
    expect(mocks.unmount).toHaveBeenCalledTimes(1);
  });

  it("opens an existing scene keeping only its canvas background", async () => {
    const elements = [{ id: "a1", type: "rectangle" }];
    const files = { f1: { id: "f1" } };
    const scene = {
      type: "excalidraw",
      version: 2,
      source: "carpinote",
      elements,
      appState: { viewBackgroundColor: "#123456", theme: "dark", zoom: { value: 3 }, selectedElementIds: { a1: true } },
      files,
    };
    mocks.restore.mockImplementation((data) => ({
      elements: data.elements,
      appState: data.appState,
      files: data.files,
    }));
    mocks.api = { getSceneElements: () => [] };

    const target = document.createElement("div");
    await mountScene(target, { theme: "light", lang: "es", scene });

    expect(mocks.restore).toHaveBeenCalledWith(scene, null, null);
    expect(mocks.rendered.props.initialData).toEqual({
      elements,
      files,
      appState: { viewBackgroundColor: "#123456" },
      scrollToContent: true,
    });
    expect(mocks.rendered.props.autoFocus).toBe(true);
  });

  it("reports dirty only when the saved scene differs from the opened one", async () => {
    const rect = { id: "r1", type: "rectangle", x: 10, y: 20, width: 30, height: 40, version: 1, versionNonce: 1, updated: 1, isDeleted: false };
    const text = { id: "t1", type: "text", text: "Hola", x: 5, y: 6, width: 70, height: 25, version: 3, versionNonce: 4, updated: 4, isDeleted: false };
    const background = { viewBackgroundColor: "#ffffff", selectedElementIds: { r1: true }, zoom: { value: 2 }, theme: "dark", activeTool: { type: "hand" } };
    const onDirty = vi.fn();
    const target = document.createElement("div");
    await mountScene(target, { theme: "light", lang: "es", onDirty });
    const change = mocks.rendered.props.onChange;

    change([rect, text], background, {});
    expect(onDirty).not.toHaveBeenCalled();

    change([rect, text], { ...background, selectedElementIds: {}, zoom: { value: 0.5 }, theme: "light", activeTool: { type: "freedraw" } }, {});
    expect(onDirty).not.toHaveBeenCalled();

    change([
      { ...rect, version: 9, versionNonce: 77, updated: 999 },
      { ...text, width: 120, height: 50, version: 8, versionNonce: 55, updated: 888 },
    ], background, {});
    expect(onDirty).not.toHaveBeenCalled();

    change([{ ...rect, x: 15, version: 2, versionNonce: 2, updated: 2 }, text], background, {});
    expect(onDirty).toHaveBeenCalledTimes(1);
    expect(onDirty).toHaveBeenLastCalledWith(true);

    change([{ ...rect, x: 15, version: 3, versionNonce: 3, updated: 3 }, text], background, {});
    expect(onDirty).toHaveBeenCalledTimes(1);

    change([rect, text], background, {});
    expect(onDirty).toHaveBeenCalledTimes(2);
    expect(onDirty).toHaveBeenLastCalledWith(false);

    change([rect, text], { ...background, viewBackgroundColor: "#000000" }, {});
    expect(onDirty).toHaveBeenLastCalledWith(true);
    expect(onDirty).toHaveBeenCalledTimes(3);
  });

  it("tracks only the file ids used by visible elements", async () => {
    const image = { id: "i1", type: "image", fileId: "f1", isDeleted: false, version: 1, versionNonce: 1, updated: 1 };
    const deleted = { id: "i2", type: "image", fileId: "f2", isDeleted: true, version: 1, versionNonce: 1, updated: 1 };
    const background = { viewBackgroundColor: "#ffffff" };
    const onDirty = vi.fn();
    const target = document.createElement("div");
    await mountScene(target, { theme: "light", lang: "es", onDirty });
    const change = mocks.rendered.props.onChange;

    change([image, deleted], background, { f1: { id: "f1" }, f2: { id: "f2" } });
    change([image, deleted], background, { f1: { id: "f1", dataURL: "changed" }, f2: { id: "f2" }, f3: { id: "f3" } });
    expect(onDirty).not.toHaveBeenCalled();

    change([{ ...image, fileId: "f3" }, deleted], background, { f1: { id: "f1" }, f3: { id: "f3" } });
    expect(onDirty).toHaveBeenLastCalledWith(true);

    change([image, deleted], background, { f1: { id: "f1" }, f2: { id: "f2" } });
    expect(onDirty).toHaveBeenLastCalledWith(false);

    change([{ ...image, isDeleted: true }, deleted], background, { f1: { id: "f1" }, f2: { id: "f2" } });
    expect(onDirty).toHaveBeenLastCalledWith(true);
    expect(onDirty).toHaveBeenCalledTimes(3);
  });

  it("notices elements mutated in place by Excalidraw", async () => {
    const rect = { id: "r1", type: "rectangle", x: 10, version: 1, versionNonce: 10, updated: 1, isDeleted: false };
    const background = { viewBackgroundColor: "#ffffff" };
    const onDirty = vi.fn();
    const target = document.createElement("div");
    await mountScene(target, { theme: "light", lang: "es", onDirty });
    const change = mocks.rendered.props.onChange;

    change([rect], background, {});
    rect.x = 25;
    rect.version = 2;
    rect.versionNonce = 20;
    change([rect], background, {});
    expect(onDirty).toHaveBeenLastCalledWith(true);
    rect.x = 10;
    rect.version = 3;
    rect.versionNonce = 30;
    change([rect], background, {});
    expect(onDirty).toHaveBeenLastCalledWith(false);
    expect(onDirty).toHaveBeenCalledTimes(2);
  });

  it("exports a stored scene without mounting React, on a light white canvas", async () => {
    const active = { id: "a1", type: "text", isDeleted: false, text: "hola" };
    const deleted = { id: "d1", type: "rectangle", isDeleted: true };
    const files = { f1: { id: "f1" } };
    const scene = {
      type: "excalidraw",
      version: 2,
      elements: [active, deleted],
      appState: { viewBackgroundColor: "#123456", theme: "dark", custom: 1 },
      files,
    };
    mocks.restore.mockReturnValue({
      elements: [active, deleted],
      appState: { viewBackgroundColor: "#123456", theme: "dark", custom: 1 },
      files,
    });
    mocks.serializeAsJSON.mockImplementation((elements, state, sceneFiles, type) => JSON.stringify({
      type: "excalidraw",
      version: 2,
      source: "http://localhost/app/",
      elements,
      appState: state,
      files: sceneFiles,
      exportedAs: type,
    }, null, 2));
    mocks.exportToSvg.mockImplementation(async ({ elements }) => {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("width", String(40 * elements.length));
      svg.setAttribute("height", "30.4");
      return svg;
    });

    const exported = await exportStoredScene(scene);

    expect(mocks.rendered).toBeNull();
    expect(mocks.restore).toHaveBeenCalledWith(scene, null, null);
    const [options] = mocks.exportToSvg.mock.calls[0];
    expect(mocks.exportToSvg.mock.calls[0]).toHaveLength(1);
    expect(options.elements).toEqual([active]);
    expect(options.files).toBe(files);
    expect(options.appState).toMatchObject({
      theme: "light",
      viewBackgroundColor: "#ffffff",
      custom: 1,
      exportBackground: true,
      exportWithDarkMode: false,
      exportEmbedScene: false,
    });
    expect(exported.width).toBe(40);
    expect(exported.height).toBe(30);
    expect(JSON.parse(exported.scene)).toMatchObject({
      source: "carpinote",
      elements: [active],
      appState: { theme: "light", viewBackgroundColor: "#ffffff" },
    });
  });

  it("converts a Mermaid SVG into a carpinote scene through the mocked package", async () => {
    const elements = [{ id: "converted", type: "rectangle", groupIds: [] }];
    mocks.convertToExcalidrawElements.mockReturnValue(elements);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="0" y="0" width="100" height="100" fill="#ffffff"/><rect x="10" y="20" width="30" height="40" fill="#123456" stroke="#654321"/></svg>';
    const scene = await sceneFromMermaid({ code: "", svg });
    expect(scene).toEqual({ type: "excalidraw", version: 2, source: "carpinote", elements, appState: {}, files: {} });
    expect(mocks.convertToExcalidrawElements).toHaveBeenCalledWith([
      expect.objectContaining({ type: "rectangle", x: 10, y: 20, width: 30, height: 40, backgroundColor: "#123456", strokeColor: "#654321" }),
    ]);
  });

  it("does not join the groups of two diagrams converted from the same code", async () => {
    mocks.convertToExcalidrawElements.mockImplementation(() => [{ id: "a", groupIds: ["slice"] }, { id: "b", groupIds: ["slice"] }, { id: "c", groupIds: ["legend"] }]);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect x="10" y="20" width="30" height="40" fill="#123456"/><rect x="50" y="20" width="30" height="40" fill="#123456"/></svg>';
    const [first, second] = await Promise.all([1, 2].map(() => sceneFromMermaid({ code: "", svg })));
    const groups = (scene) => scene.elements.map(({ groupIds }) => groupIds[0]);
    expect(groups(first)[0]).toBe(groups(first)[1]);
    expect(new Set(groups(first)).size).toBe(2);
    expect(new Set([...groups(first), ...groups(second)]).size).toBe(4);
  });

  it("saves the chosen look in the image and in the scene, and reads it back", async () => {
    mocks.api = { getSceneElements: () => [], getAppState: () => ({}), getFiles: () => ({}) };
    mocks.serializeAsJSON.mockReturnValue('{"type":"excalidraw","appState":{"viewBackgroundColor":"#fff"}}');
    mocks.exportToSvg.mockImplementation(async () => new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg"><rect fill="#ffffff" stroke="none"/></svg>', "image/svg+xml").querySelector("svg"));
    const mountedScene = await mountScene({}, { theme: "light", lang: "es" });

    const light = await mountedScene.export();
    expect(JSON.parse(light.scene).appState).toEqual({ viewBackgroundColor: "#fff" });
    const clear = await mountedScene.export("clear-chalk");
    expect(mocks.exportToSvg.mock.calls[1][0].appState).toMatchObject({ exportBackground: false, exportWithDarkMode: false });
    expect(clear.svg).toContain('fill="#121212" stroke="none"');
    const stored = JSON.parse(clear.scene);
    expect(stored.appState).toEqual({ viewBackgroundColor: "#fff", exportBackground: false, exportWithDarkMode: true });

    mocks.restore.mockReturnValue({ elements: [], appState: {}, files: {} });
    expect((await exportStoredScene(stored)).svg).toContain('fill="#121212"');
  });

  it("changes between light and dark from the menu", async () => {
    const onTheme = vi.fn();
    await mountScene({}, { theme: "light", lang: "es", onTheme });
    const { props } = mocks.rendered;
    expect([props.theme, props.UIOptions.canvasActions.toggleTheme]).toEqual(["light", true]);
    props.onChange([], { theme: "light" });
    expect(onTheme).not.toHaveBeenCalled();
    props.onChange([], { theme: "dark" });
    expect(onTheme.mock.calls).toEqual([["dark"]]);
    expect(mocks.rendered.props.theme).toBe("dark");
  });

  it("inserts a Mermaid SVG beside the drawing, selected and as one undo step", async () => {
    const box = { id: "old", type: "rectangle", x: 0, y: 50, width: 100, height: 10 };
    const deleted = { id: "gone", isDeleted: true };
    const added = [{ id: "n1", x: 5, y: 5, width: 10, height: 10, groupIds: [] }, { id: "n2", x: 25, y: 15, width: 10, height: 10, groupIds: [] }];
    mocks.convertToExcalidrawElements.mockReturnValue(added);
    mocks.api = {
      getSceneElements: () => [box],
      getSceneElementsIncludingDeleted: () => [box, deleted],
      getAppState: () => ({ width: 1300 }),
      updateScene: vi.fn(),
      scrollToContent: vi.fn(),
    };
    const scene = await mountScene({}, { theme: "light", lang: "es" });
    const load = vi.fn(async () => {
      expect(mocks.convertToExcalidrawElements).not.toHaveBeenCalled();
    });
    vi.stubGlobal("document", { fonts: { load } });
    await scene.insertMermaid({ code: "", svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="0" y="0" width="100" height="100" fill="#ffffff"/><rect x="10" y="20" width="30" height="40" fill="#123456"/></svg>' });
    const placed = [{ ...added[0], x: 180, y: 50 }, { ...added[1], x: 200, y: 60 }];
    expect(mocks.api.updateScene).toHaveBeenCalledWith({
      elements: [box, deleted, ...placed],
      appState: { selectedElementIds: { n1: true, n2: true } },
      captureUpdate: "IMMEDIATELY",
    });
    expect(mocks.api.scrollToContent.mock.calls[0][0]).toEqual(placed);
    vi.unstubAllGlobals();
    expect(load.mock.calls.map(([font]) => font)).toEqual(["20px Excalifont", "20px Nunito"]);
    // The panel of Excalidraw does not cover it.
    expect(mocks.api.scrollToContent.mock.calls[0][1].canvasOffsets.left).toBeGreaterThan(200);
    await expect(scene.insertMermaid({ code: "", svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' })).rejects.toThrow();
  });

  it("prevents the default and opens links through the host", async () => {
    const onOpenLink = vi.fn();
    const target = document.createElement("div");
    await mountScene(target, { theme: "light", lang: "es", onOpenLink });
    const event = new Event("click", { cancelable: true });

    mocks.rendered.props.onLinkOpen({ link: "https://example.com/a" }, event);

    expect(event.defaultPrevented).toBe(true);
    expect(onOpenLink).toHaveBeenCalledWith("https://example.com/a");
  });
});
