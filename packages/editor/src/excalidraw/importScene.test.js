import { describe, expect, it } from "vitest";
import { importScene } from "@/excalidraw/importScene.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const element = (id, extra = {}) => ({ id, type: "rectangle", x: 0, y: 0, width: 10, height: 10, link: null, isDeleted: false, ...extra });
const text = (scene) => JSON.stringify({ type: "excalidraw", version: 2, source: "https://excalidraw.com", appState: { viewBackgroundColor: "#ffffff", custom: 1 }, files: {}, ...scene });

describe("importScene", () => {
  it("keeps a standard scene as it is, unknown fields included", () => {
    const source = text({ elements: [element("a", { customData: { x: 1 }, futuro: true }), element("b", { link: "https://example.com/x" })], otro: { y: 2 } });
    expect(importScene(source)).toEqual(JSON.parse(source));
  });

  it("removes only the links that are not http, https or mailto", () => {
    const links = ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "http://a.example/", "mailto:a@example.com", null];
    const scene = importScene(text({ elements: links.map((link, i) => element(String(i), { link })) }));
    expect(scene.elements.map(({ link }) => link)).toEqual([null, null, null, "http://a.example/", "mailto:a@example.com", null]);
    expect(scene.elements).toHaveLength(6);
  });

  it("removes images that are not embedded, with their elements", () => {
    const scene = importScene(text({
      elements: [
        element("ok", { type: "image", fileId: "f1" }),
        element("remote", { type: "image", fileId: "f2" }),
        element("html", { type: "image", fileId: "f3" }),
        element("missing", { type: "image", fileId: "f4" }),
        element("box"),
      ],
      files: {
        f1: { id: "f1", mimeType: "image/png", dataURL: PNG, created: 1 },
        f2: { id: "f2", mimeType: "image/png", dataURL: "https://example.com/a.png" },
        f3: { id: "f3", mimeType: "image/png", dataURL: "data:text/html,<b>x</b>" },
      },
    }));
    expect(scene.elements.map(({ id }) => id)).toEqual(["ok", "box"]);
    expect(Object.keys(scene.files)).toEqual(["f1"]);
    expect(scene.files.f1.created).toBe(1);
  });

  it.each([
    ["broken JSON", "{no"],
    ["another kind of file", JSON.stringify({ type: "excalidrawlib", library: [] })],
    ["no elements", text({ elements: [] })],
    ["only deleted elements", text({ elements: [element("a", { isDeleted: true })] })],
    ["elements that are not objects", text({ elements: [null, 3, "x"] })],
    ["nothing left after removing remote images", text({ elements: [element("a", { type: "image", fileId: "z" })] })],
  ])("refuses %s", (_name, source) => {
    expect(importScene(source)).toBeNull();
  });
});
