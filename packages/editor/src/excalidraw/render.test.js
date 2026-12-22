import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rendered: null,
  api: null,
  unmount: vi.fn(),
  exportToSvg: vi.fn(),
  serializeAsJSON: vi.fn(),
  restore: vi.fn(),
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
  MainMenu: { DefaultItems: { ClearCanvas: Symbol("ClearCanvas"), ChangeCanvasBackground: Symbol("ChangeCanvasBackground") } },
  exportToSvg: mocks.exportToSvg,
  serializeAsJSON: mocks.serializeAsJSON,
  restore: mocks.restore,
}));

import { Excalidraw } from "@excalidraw/excalidraw";
import { mountScene } from "@/excalidraw/render.js";

describe("mountScene", () => {
  beforeEach(() => {
    mocks.rendered = null;
    mocks.api = null;
    mocks.unmount.mockReset();
    mocks.exportToSvg.mockReset();
    mocks.serializeAsJSON.mockReset();
    mocks.restore.mockReset();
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
    expect(data.source).toBe("capynote");
    expect(data.elements).toEqual([active]);
    expect(data.elements[0].text).toBe('"source": "x"');
    expect(exported.scene).toContain('\n  "source": "capynote"');

    scene.destroy();
    expect(mocks.unmount).toHaveBeenCalledTimes(1);
  });

  it("opens an existing scene keeping only its canvas background", async () => {
    const elements = [{ id: "a1", type: "rectangle" }];
    const files = { f1: { id: "f1" } };
    const scene = {
      type: "excalidraw",
      version: 2,
      source: "capynote",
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
  });
});
