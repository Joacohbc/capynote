// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { initCore } from "@/core.ts";
import { hydrateDocJson, serializeDocJson } from "@/document/docJson.ts";
import { parseMarkdownToBlocks, serializeToMarkdown } from "@/document/markdown.ts";
import { normalizeRuns, sliceRuns } from "@/document/runs.ts";
import { adjacentChip, blocksFromDom, removeChipNode, renderBlock } from "@/editor/dom.ts";
import { offsetIn, pointAt, unitsOf } from "@/editor/selection.ts";

const wasmBytes = readFileSync(join(import.meta.dirname, "../../../core-wasm/pkg/carpinote_core_wasm_bg.wasm"));
beforeAll(async () => { await initCore(wasmBytes); });

const chip = (text, link, linkChip = {}) => ({ type: "text", text, link, linkChip });
const plain = (text) => ({ type: "text", text });
const paragraph = (...children) => ({ id: "b1", type: "paragraph", children: normalizeRuns(children) });
const throughDom = (block) => {
  const root = document.createElement("div");
  root.append(renderBlock(document, block, "t"));
  return blocksFromDom(root, { token: "t" })[0];
};

describe("link chip model", () => {
  it("keeps the chip with unknown icons and fields through doc.json and the editor DOM", () => {
    const block = paragraph(plain("ver "), chip("Repo", "https://github.com/a/b", { icon: "future", color: { x: 1 } }), plain(" ya"));
    const json = JSON.parse(serializeDocJson({ title: "T", blocks: [throughDom(block)] }));
    expect(json.version).toBe(3);
    expect(json.blocks[0].children[1]).toMatchObject({ type: "text", text: "Repo", link: "https://github.com/a/b", linkChip: { icon: "future", color: { x: 1 } } });
    const back = hydrateDocJson(JSON.stringify(json), null).blocks[0];
    expect(back.children).toEqual(block.children);
  });

  it("writes the same bytes as before for notes without chips", () => {
    const json = serializeDocJson({ title: "T", blocks: [paragraph({ ...plain("a"), link: "https://a.test" })] });
    expect(json).not.toContain("linkChip");
  });

  it("drops the chip of an unsafe or missing link and keeps its text", () => {
    for (const link of ["javascript:alert(1)", null]) {
      const [run] = normalizeRuns([chip("x", link)]);
      expect(run.text).toBe("x");
      expect(run.link).toBeNull();
      expect(run).not.toHaveProperty("linkChip");
    }
  });

  it("ignores a chip value that is not an object", () => {
    for (const value of ["x", 1, [], null, true]) {
      expect(normalizeRuns([chip("x", "https://a.test", value)])[0]).not.toHaveProperty("linkChip");
    }
  });

  it("never joins two chips, and a cut chip is a plain link", () => {
    const runs = normalizeRuns([chip("ab", "https://a.test"), chip("ab", "https://a.test")]);
    expect(runs).toHaveLength(2);
    expect(sliceRuns(runs, 0, 1)[0]).not.toHaveProperty("linkChip");
    expect(sliceRuns(runs, 0, 2)[0]).toHaveProperty("linkChip");
  });

  it("exports a Markdown link that reads back, with brackets and parentheses", () => {
    const md = serializeToMarkdown({ title: "T", blocks: [paragraph(chip("a [b] c", "https://es.wikipedia.org/wiki/X_(y)"))] });
    expect(md.trim()).toBe("[a \\[b\\] c](https://es.wikipedia.org/wiki/X_%28y%29)");
    expect(parseMarkdownToBlocks(md)[0].children).toMatchObject([{ text: "a [b] c", link: "https://es.wikipedia.org/wiki/X_%28y%29" }]);
  });
});

describe("link chip in the editor DOM", () => {
  const render = () => {
    const el = renderBlock(document, paragraph(chip("Repo", "https://github.com/a/b"), plain("fin")), "t");
    return { el, node: el.querySelector(".linkchip") };
  };

  it("is one caret unit that shows its icon and title without inline HTML from the note", () => {
    const { el, node } = render();
    expect(node.tagName).toBe("A");
    expect(node.contentEditable).toBe("false");
    expect(node.textContent).toBe("Repo");
    expect(node.querySelector("svg")).toBeTruthy();
    expect(unitsOf(node)).toBe(1);
    // Zero-width slot + chip + "fin".
    const units = offsetIn(el, el.lastChild, 2);
    expect(units).toBe(4);
    expect(pointAt(el, units)).toEqual([el.lastChild, 2]);
  });

  it("is found and removed as a whole next to the caret", () => {
    const { el, node } = render();
    expect(adjacentChip(el, el.lastChild, 0, -1)).toBe(node);
    removeChipNode(node, el);
    expect(el.textContent).toBe("fin");
  });

  it("is a plain link when it comes from another page", () => {
    const root = document.createElement("div");
    root.innerHTML = `<p><a class="linkchip" data-link-chip="{}" href="https://a.test">x</a></p>`;
    expect(blocksFromDom(root, { foreign: true })[0].children[0]).not.toHaveProperty("linkChip");
  });
});
