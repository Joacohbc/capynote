// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { mermaidSkeletons } from "@/excalidraw/fromMermaid.ts";
import { renderDiagram } from "@/mermaid/render.ts";

const convert = async (code) => mermaidSkeletons((await renderDiagram(code)).svg);
const byLabel = (items, text) => items.find((item) => item.label?.text === text);
const INK = "#1e1e1e";

describe("flowcharts", () => {
  it("puts the text inside its box and binds the arrow to both boxes", async () => {
    const items = await convert("flowchart TD\n A[Inicio] -->|sí| B{Decide}\n B --> C((Fin))");
    expect(items.map(({ type }) => type).sort()).toEqual(["arrow", "arrow", "diamond", "ellipse", "rectangle"]);
    const start = byLabel(items, "Inicio");
    const decide = byLabel(items, "Decide");
    const end = byLabel(items, "Fin");
    expect([start.type, decide.type, end.type]).toEqual(["rectangle", "diamond", "ellipse"]);
    expect(new Set(items.map(({ id }) => id)).size).toBe(items.length);
    const arrow = byLabel(items, "sí");
    expect(arrow).toMatchObject({ type: "arrow", start: { id: start.id }, end: { id: decide.id }, startArrowhead: null, endArrowhead: "triangle" });
    expect(items.find((item) => item.type === "arrow" && item !== arrow)).toMatchObject({ start: { id: decide.id }, end: { id: end.id } });
    // The arrow leaves the bottom of one box and reaches the top of the other.
    expect(arrow.points[0]).toEqual([0, 0]);
    expect(arrow.x).toBeGreaterThan(start.x);
    expect(arrow.x).toBeLessThan(start.x + start.width);
    expect(Math.abs(arrow.y - (start.y + start.height))).toBeLessThan(3);
    expect(Math.abs(arrow.y + arrow.points.at(-1)[1] - decide.y)).toBeLessThan(6);
  });

  it("keeps line styles, arrowheads and corners without curves", async () => {
    const items = await convert("flowchart LR\n a -.-> b\n b ==> c\n c --- d\n d <--> e\n e --o f\n f --x g\n a --> g");
    const arrow = (from, to) => items.find((item) => item.type === "arrow" && item.start.id === byLabel(items, from).id && item.end.id === byLabel(items, to).id);
    expect(arrow("a", "b").strokeStyle).toBe("dashed");
    expect(arrow("b", "c").strokeWidth).toBeGreaterThan(arrow("c", "d").strokeWidth);
    expect(arrow("c", "d")).toMatchObject({ startArrowhead: null, endArrowhead: null, strokeStyle: "solid" });
    expect(arrow("d", "e")).toMatchObject({ startArrowhead: "triangle", endArrowhead: "triangle" });
    expect(arrow("e", "f").endArrowhead).toBe("circle");
    expect(arrow("f", "g").endArrowhead).toBe("bar");
    for (const { points } of items.filter(({ type }) => type === "arrow")) {
      for (let i = 1; i < points.length; i += 1) {
        const [dx, dy] = [points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]].map(Math.abs);
        expect(Math.min(dx, dy)).toBeLessThan(0.01);
        expect(Math.max(dx, dy)).toBeGreaterThan(0.01);
      }
    }
  });

  it("makes room for the text of a small circle and keeps its arrow outside", async () => {
    const items = await convert("flowchart LR\n A[Uno] --> C((Tres))");
    const circle = byLabel(items, "Tres");
    // Excalidraw wraps the text at the square inside the ellipse, minus 5 px on each side.
    expect(circle.width / Math.SQRT2 - 10).toBeGreaterThan(28);
    expect(circle.height).toBe(circle.width);
    const { x, points } = items.find(({ type }) => type === "arrow");
    expect(x + points.at(-1)[0]).toBeLessThanOrEqual(circle.x + 1);
    expect(x + points.at(-1)[0]).toBeGreaterThan(circle.x - 8);
  });

  it("draws a subgraph behind its boxes, with its title on top, and lets arrows reach it", async () => {
    const items = await convert("flowchart TD\n subgraph S [Grupo]\n A\n end\n B --> S\n A --> A");
    const group = byLabel(items, "Grupo");
    const inner = byLabel(items, "A");
    expect(group).toMatchObject({ type: "rectangle", label: { verticalAlign: "top" } });
    expect(items.indexOf(group)).toBeLessThan(items.indexOf(inner));
    expect(inner.x).toBeGreaterThan(group.x);
    expect(inner.x + inner.width).toBeLessThan(group.x + group.width);
    expect(items.some((item) => item.type === "arrow" && item.end.id === group.id)).toBe(true);
    expect(items.some((item) => item.type === "arrow" && item.start.id === inner.id && item.end.id === inner.id)).toBe(true);
  });

  it("keeps other shapes as a box of their size, with every line of their text", async () => {
    const items = await convert("flowchart LR\n A[(Base)] --> B{{Hexa}}\n C[/Dato/] --> D[\"uno<br>dos largo\"]\n E([Redonda])");
    for (const text of ["Base", "Hexa", "Dato", "uno\ndos largo", "Redonda"]) {
      const box = byLabel(items, text);
      expect(box.type, text).toBe("rectangle");
      expect(box.width, text).toBeGreaterThan(100);
      expect(box.height, text).toBeGreaterThan(20);
    }
    expect(byLabel(items, "Redonda").roundness).toEqual({ type: 3 });
    expect(byLabel(items, "Base").roundness ?? null).toBeNull();
  });

  it("keeps the colors that are literal and draws the rest in ink", async () => {
    const items = await convert("flowchart LR\n a --> b\n style a fill:#ffcc00,stroke:#333333");
    expect(byLabel(items, "a")).toMatchObject({ backgroundColor: "#ffcc00", strokeColor: "#333333", fillStyle: "solid" });
    // The colors of the theme are variables of the SVG with a literal default.
    expect(byLabel(items, "b")).toMatchObject({ backgroundColor: "#f0f1fe", strokeColor: "#6a6fdc" });
    expect(byLabel(items, "b").label.strokeColor).toBe(INK);
  });
});

describe("mind maps", () => {
  it("puts each text inside its box and binds a line from every parent to its child", async () => {
    const items = await convert("mindmap\n root((Raiz))\n  Hijo\n   Nieto\n  Otra");
    expect(items.map(({ type }) => type).sort()).toEqual(["arrow", "arrow", "arrow", "ellipse", "rectangle", "rectangle", "rectangle"]);
    const nameOf = new Map(items.filter(({ label }) => label).map(({ id, label }) => [id, label.text]));
    const lines = items.filter(({ type }) => type === "arrow");
    expect(lines.map(({ start, end }) => `${nameOf.get(start.id)}>${nameOf.get(end.id)}`).sort()).toEqual(["Hijo>Nieto", "Raiz>Hijo", "Raiz>Otra"]);
    for (const line of lines) {
      expect(line).toMatchObject({ startArrowhead: null, endArrowhead: null });
      // Two points: moving a box does not leave a bend behind.
      expect(line.points).toHaveLength(2);
      expect(line.strokeColor).not.toBe("transparent");
    }
    expect(new Set(items.map(({ id }) => id)).size).toBe(items.length);
    // The lines are drawn behind the boxes.
    expect(items.findLastIndex(({ type }) => type === "arrow")).toBeLessThan(items.findIndex(({ label }) => label));
  });

  it("tells apart the boxes with the same text", async () => {
    const items = await convert("mindmap\n Raiz\n  Uno\n   Igual\n  Dos\n   Igual");
    const boxes = new Map(items.filter(({ label }) => label).map((box) => [box.id, box]));
    expect(boxes.size).toBe(5);
    const lines = items.filter(({ type }) => type === "arrow");
    expect(lines).toHaveLength(4);
    const equal = lines.filter(({ end }) => boxes.get(end.id).label.text === "Igual");
    expect(new Set(equal.map(({ end }) => end.id)).size).toBe(2);
    expect(equal.map(({ start }) => boxes.get(start.id).label.text).sort()).toEqual(["Dos", "Uno"]);
  });
});

describe("pieces that move together", () => {
  const groupOf = (item) => item.groupIds?.at(-1);
  const byText = (items, text) => items.find((item) => item.text === text);
  const partners = (items, text) => items.filter((item) => groupOf(item) && groupOf(item) === groupOf(byText(items, text)));

  it("groups a slice with its percentage and a color with its name", async () => {
    const items = await convert('pie title Gastos\n "perros" : 3\n "gatos" : 1');
    expect(partners(items, "75%").map(({ type }) => type).sort()).toEqual(["line", "text"]);
    expect(partners(items, "perros").map(({ type }) => type).sort()).toEqual(["rectangle", "text"]);
    expect(groupOf(byText(items, "75%"))).not.toBe(groupOf(byText(items, "25%")));
    expect(groupOf(byText(items, "perros"))).not.toBe(groupOf(byText(items, "75%")));
    expect(groupOf(byText(items, "Gastos"))).toBeUndefined();
  });

  it("groups a commit with its name and a branch with its label", async () => {
    const items = await convert('gitGraph\n commit id: "uno"\n branch dev\n commit id: "dos"');
    expect(partners(items, "uno").map(({ type }) => type)).toEqual(expect.arrayContaining(["ellipse", "text"]));
    expect(partners(items, "dev").map(({ type }) => type)).toEqual(expect.arrayContaining(["rectangle", "text"]));
    expect(new Set(["uno", "dos", "main", "dev"].map((text) => groupOf(byText(items, text)))).size).toBe(4);
  });

  it("groups a task with its people, a face with its features and a section with its name", async () => {
    const items = await convert("journey\n title Compra\n section Casa\n  Comer: 5: yo\n  Dormir: 1: yo");
    expect(partners(items, "Comer").map(({ type }) => type).sort()).toEqual(["ellipse", "rectangle", "text"]);
    expect(partners(items, "Casa").map(({ type }) => type).sort()).toEqual(["rectangle", "text"]);
    const named = new Set(items.filter(({ type }) => type === "text").map(groupOf));
    const faces = Map.groupBy(items.filter((item) => groupOf(item) && !named.has(groupOf(item))), groupOf);
    // The face, two eyes and the mouth.
    expect([...faces.values()].map((face) => face.length)).toEqual([4, 4]);
    expect(groupOf(byText(items, "Compra"))).toBeUndefined();
  });
});

describe("other diagrams", () => {
  const CODES = {
    sequence: "sequenceDiagram\n Ana->>Luis: Hola\n Note over Ana,Luis: nota\n loop cada día\n Luis-->>Ana: Chau\n end",
    class: "classDiagram\n Animal <|-- Pato\n Animal : +int edad\n Animal : correr()",
    state: "stateDiagram-v2\n [*] --> Activo\n Activo --> [*]",
    er: "erDiagram\n CLIENTE ||--o{ PEDIDO : hace\n CLIENTE { int id }",
    gantt: "gantt\n dateFormat YYYY-MM-DD\n section Uno\n Tarea :a, 2026-01-01, 3d",
    pie: "pie\n \"perros\" : 3\n \"gatos\" : 5",
    timeline: "timeline\n 2020 : algo\n 2021 : cosa",
    gitgraph: "gitGraph\n commit id: \"uno\"\n branch dev\n commit id: \"dos\"\n checkout main\n merge dev",
    journey: "journey\n section Casa\n  Comer: 3: yo",
    quadrant: "quadrantChart\n x-axis Bajo --> Alto\n y-axis Lento --> Rapido\n Punto: [0.3, 0.6]",
  };
  const linesOf = (svg) => {
    const root = new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("svg");
    return [...root.querySelectorAll("text")].flatMap((text) => {
      const spans = [...text.querySelectorAll("tspan")];
      return (spans.length ? spans : [text]).map((el) => el.textContent.trim());
    }).filter(Boolean).sort();
  };

  it.each(Object.entries(CODES))("turns %s into shapes and texts inside the same area", async (_name, code) => {
    const { svg, width, height } = await renderDiagram(code);
    const items = mermaidSkeletons(svg);
    expect(items.every(({ type }) => ["rectangle", "ellipse", "line", "text"].includes(type))).toBe(true);
    expect(items.some(({ type }) => type !== "text")).toBe(true);
    expect(items.filter(({ type }) => type === "text").flatMap(({ text }) => text.split("\n")).sort()).toEqual(linesOf(svg));
    const [, left, top] = /viewBox="(\S+) (\S+)/.exec(svg).map(Number);
    for (const item of items) {
      for (const value of [item.x, item.y, ...(item.points ?? []).flat()]) expect(Number.isFinite(value), JSON.stringify(item)).toBe(true);
      for (const [px, py] of item.points ?? [[0, 0], [item.width ?? 0, item.height ?? 0]]) {
        expect(item.x + px).toBeGreaterThanOrEqual(left - 12);
        expect(item.x + px).toBeLessThanOrEqual(left + width + 12);
        expect(item.y + py).toBeGreaterThanOrEqual(top - 12);
        expect(item.y + py).toBeLessThanOrEqual(top + height + 12);
      }
    }
    // Neither the page background nor invisible helpers become shapes.
    expect(items.some((item) => item.type === "rectangle" && Math.round(item.width) >= width && Math.round(item.height) >= height)).toBe(false);
    expect(items.some((item) => item.type !== "text" && item.strokeColor === "transparent" && item.backgroundColor === "transparent")).toBe(false);
  });

  it("closes the filled shapes and samples curves and arcs", async () => {
    const slices = (await convert(CODES.pie)).filter(({ type }) => type === "line");
    expect(slices).toHaveLength(2);
    for (const { points, backgroundColor } of slices) {
      expect(points.length).toBeGreaterThan(8);
      expect(points.at(-1)).toEqual(points[0]);
      expect(backgroundColor).not.toBe("transparent");
    }
    // Every sampled point of the arc is on the circle of radius 185 centered at (225, 225).
    const [slice] = slices;
    const arc = slice.points.slice(1, -2).map(([x, y]) => Math.hypot(slice.x + x - 225, slice.y + y - 225));
    for (const radius of arc) expect(Math.abs(radius - 185)).toBeLessThan(1);
  });

  it("keeps dashes, rotated texts and the anchor of each text", async () => {
    const sequence = await convert(CODES.sequence);
    expect(sequence.some(({ type, strokeStyle }) => type === "line" && strokeStyle === "dashed")).toBe(true);
    const quadrant = await convert(CODES.quadrant);
    const vertical = quadrant.find(({ text }) => text === "Lento");
    expect(Math.abs(Math.sin(vertical.angle) + 1)).toBeLessThan(0.001);
    expect(quadrant.find(({ text }) => text === "Bajo")).toMatchObject({ textAlign: "center", angle: 0 });
    const pie = await convert(CODES.pie);
    expect(pie.find(({ text }) => text === "gatos")).toMatchObject({ textAlign: "left", x: 463 });
  });
});

describe("content it must not trust", () => {
  const wrap = (body, attrs = "") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" ${attrs}><rect x="0" y="0" width="100" height="100" fill="#fff"/>${body}</svg>`;

  it("ignores scripts, links, foreign content and images", () => {
    const items = mermaidSkeletons(wrap('<script>alert(1)</script><a href="javascript:alert(1)"><text x="5" y="20">hola</text></a><foreignObject><b>x</b></foreignObject><image href="https://example.com/a.png" width="5" height="5"/><style>text{fill:url(https://example.com)}</style><title>t</title>'));
    expect(items.map(({ type, text }) => [type, text])).toEqual([["text", "hola"]]);
    expect(JSON.stringify(items)).not.toMatch(/javascript|example\.com|alert/);
  });

  it("resolves variables that refer to each other without looping", () => {
    const [box] = mermaidSkeletons(wrap('<rect x="1" y="1" width="5" height="5" fill="var(--a)" stroke="var(--c, #123456)"/>', 'style="--a:var(--b);--b:var(--a)"'));
    expect(box).toMatchObject({ backgroundColor: "transparent", strokeColor: "#123456" });
  });

  it.each([["broken XML", "<svg><rect"], ["another document", "<html><body>x</body></html>"], ["nothing to draw", wrap("")]])("throws on %s", (_name, svg) => {
    expect(() => mermaidSkeletons(svg)).toThrow();
  });
});
