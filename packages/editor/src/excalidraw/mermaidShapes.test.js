// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from "vitest";
import { mermaidShapes } from "@/excalidraw/mermaidShapes.ts";
import { renderDiagram } from "@/mermaid/render.ts";

const convert = async (code) => mermaidShapes({ code, svg: (await renderDiagram(code)).svg });
const FALLBACK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="0" y="0" width="100" height="100" fill="#ffffff"/><rect x="10" y="20" width="30" height="40" fill="#123456"/></svg>';

// Without the timeline, which is read with selectors that happy-dom does not have.
const DRAWN = {
  flowchart: "flowchart TD\n A[Inicio] -->|sí| B{Decide}\n B --> C((Fin))",
  sequence: "sequenceDiagram\n A->>B: hola\n B-->>A: adiós",
  class: "classDiagram\n class Animal {\n +String nombre\n }\n Animal <|-- Perro",
  state: "stateDiagram-v2\n [*] --> Uno\n Uno --> Dos : pasa",
  er: "erDiagram\n A ||--o{ B : tiene",
  gantt: "gantt\n dateFormat YYYY-MM-DD\n section S\n Tarea :a1, 2024-01-01, 3d",
  quadrant: "quadrantChart\n x-axis Bajo --> Alto\n Punto: [0.3, 0.6]",
};

// happy-dom leaves out the root of an SVG that it reads, and the official converter starts from it.
beforeAll(() => {
  const parse = DOMParser.prototype.parseFromString;
  DOMParser.prototype.parseFromString = function parseFromString(text, type) {
    const document = parse.call(this, text, type);
    if (!document.documentElement) Object.defineProperty(document, "documentElement", { value: document.querySelector("svg") });
    return document;
  };
});

describe("mermaidShapes", () => {
  it.each(Object.entries(DRAWN))("draws %s with the shapes of the official converter", async (_name, code) => {
    // Without an image to read, falling back fails.
    const shapes = await mermaidShapes({ code, svg: "" });
    expect(shapes.length).toBeGreaterThan(1);
    expect(shapes.some(({ type }) => type === "image")).toBe(false);
  });

  it.each(["flowchart", "state"])("binds right-angled arrows to both boxes in %s", async (name) => {
    const shapes = await mermaidShapes({ code: DRAWN[name], svg: "" });
    const ids = new Set(shapes.map(({ id }) => id));
    const arrows = shapes.filter(({ type }) => type === "arrow");
    expect(arrows).toHaveLength(2);
    for (const arrow of arrows) {
      expect(arrow.elbowed).toBe(true);
      expect([ids.has(arrow.start.id), ids.has(arrow.end.id)]).toEqual([true, true]);
    }
  });

  it("uses only arrowheads that Excalidraw 0.18 draws in entity relations", async () => {
    const shapes = await convert("erDiagram\n A ||--o{ B : x\n B |o--|{ C : y");
    const heads = shapes.filter(({ type }) => type === "arrow").map((arrow) => [arrow.startArrowhead, arrow.endArrowhead]);
    expect(heads).toEqual([["crowfoot_one", "crowfoot_many"], ["circle_outline", "crowfoot_one_or_many"]]);
  });

  it("draws the Mermaid image instead when the official converter only gives a picture", async () => {
    const shapes = await convert('pie\n "a": 3\n "b": 1');
    expect(shapes.some(({ type }) => type === "image")).toBe(false);
    expect(shapes.filter(({ type }) => type === "text").map(({ text }) => text)).toEqual(expect.arrayContaining(["75%", "25%"]));
  });

  it("draws the Mermaid image instead when the official converter rejects the code", async () => {
    const shapes = await mermaidShapes({ code: "flowchart TD\n A --> [[[", svg: FALLBACK_SVG });
    expect(shapes).toMatchObject([{ type: "rectangle", x: 10, y: 20, width: 30, height: 40 }]);
  });

  it("fails when nothing can be drawn", async () => {
    await expect(mermaidShapes({ code: "nada", svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' })).rejects.toThrow();
  });

  it("keeps web links and drops the rest", async () => {
    const gantt = (url) => `gantt\n dateFormat YYYY-MM-DD\n section S\n Una tarea :a1, 2024-01-01, 3d\n click a1 href "${url}"`;
    const links = async (url) => (await mermaidShapes({ code: gantt(url), svg: FALLBACK_SVG })).map(({ link }) => link).filter(Boolean);
    expect(await links("https://example.com/")).toEqual(["https://example.com/"]);
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "ftp://example.com/"]) expect(await links(url)).toEqual([]);
  });
});
