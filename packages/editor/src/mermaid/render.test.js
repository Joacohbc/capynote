import { expect, it } from "vitest";
import { renderDiagram } from "@/mermaid/render.ts";

it.each([
  "flowchart TD\n A --> B", "graph LR\n A --> B", "sequenceDiagram\n A->>B: x", "classDiagram\n A <|-- B", "stateDiagram-v2\n [*] --> A",
  "erDiagram\n A ||--o{ B : x", "gantt\n title x\n section s\n a :a1, 2024-01-01, 3d", "pie\n \"a\": 3", "mindmap\n root\n  a",
  "timeline\n title h\n 2002 : x", "gitGraph\n commit", "journey\n title x\n section s\n a: 5: Me", "quadrantChart\n a: [0.3, 0.6]",
])("draws %s", async (code) => {
  const { svg, width, height } = await renderDiagram(code);
  expect(Math.min(width, height)).toBeGreaterThan(0);
  expect(svg).toMatch(/^<svg[^>]* width="[\d.]+" height="[\d.]+"[^>]*><rect /);
});

it("draws the same bytes twice", async () => {
  expect(await renderDiagram("pie\n \"a\": 3")).toEqual(await renderDiagram("pie\n \"a\": 3"));
});

it.each(["graph of sales\nwent up", "hola", ""])("rejects %j", async (code) => {
  await expect(renderDiagram(code)).rejects.toThrow();
});

it("leaves nothing active or external in the image", async () => {
  const { svg } = await renderDiagram([
    '%%{init: {"securityLevel":"loose","themeCSS":"@import url(https://evil.example/x.css);","fontFamily":"x;background:url(https://evil.example)"}}%%',
    "flowchart TD",
    ' A["<img src=x onerror=alert(1)><script>1</script>"] --> B',
    ' C@{ img: "https://evil.example/a.png", label: "x" } --> B',
    ' click A "javascript:alert(1)"',
  ].join("\n"));
  expect(svg).toContain("<image");
  expect(svg).not.toMatch(/evil\.example|javascript:|<script|foreignObject|\son\w+=|@import/i);
});

it("uses the theme it is given", async () => {
  const theme = { background: "#123456", mainBkg: "#654321" };
  const { svg } = await renderDiagram("flowchart TD\n A --> B", theme);
  expect(svg).toContain('fill="#123456"');
  expect(svg).toContain("#654321");
});
