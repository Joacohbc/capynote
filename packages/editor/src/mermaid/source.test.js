import { describe, expect, it } from "vitest";
import { fencedMermaid, mermaidCandidate, mermaidCode } from "@/mermaid/source.ts";

describe("mermaidCandidate", () => {
  it.each([
    ["a fence", "```mermaid\nfoo\nbar\n```\n", "foo\nbar"],
    ["a fence with Windows newlines", "```mermaid\r\npie\r\n```", "pie"],
    ["a bare diagram", "\nsequenceDiagram\n  A->>B: x\n", "sequenceDiagram\n  A->>B: x"],
    ["comments and front matter first", "---\ntitle: x\n---\n%% nota\nstateDiagram-v2\n [*] --> A", "---\ntitle: x\n---\n%% nota\nstateDiagram-v2\n [*] --> A"],
    ["ordinary text", "Hola\nflowchart TD", null],
    ["a word that only starts like a type", "pies y manos", null],
    ["two fences", "```mermaid\npie\n```\ntexto\n```mermaid\npie\n```", null],
    ["another language", "```js\npie\n```", null],
    ["nothing", "", null],
    ["huge text", `pie\n${"x".repeat(40_000)}`, null],
  ])("handles %s", (_name, text, code) => expect(mermaidCandidate(text)).toBe(code));
});

it("only edits the diagram fields it understands", () => {
  const diagram = { kind: "mermaid", version: 1, code: "pie" };
  expect(mermaidCode({ diagram })).toBe("pie");
  for (const other of [{ ...diagram, version: 2 }, { ...diagram, kind: "excalidraw" }, { ...diagram, code: 3 }]) expect(mermaidCode({ diagram: other })).toBeNull();
  expect(mermaidCode({})).toBeNull();
});

it("fences code that contains fences", () => {
  expect(fencedMermaid("a ``` b")).toBe("````mermaid\na ``` b\n````");
});
