import { describe, expect, it } from "vitest";
import { linkAddresses } from "@/editor/pasteLinks.ts";

const text = (value, more = {}) => ({ type: "text", text: value, ...more });
const links = (value, asChip = false) => linkAddresses([text(value)], asChip).filter((run) => run.link).map((run) => run.link);

describe("addresses in pasted text", () => {
  it("marks each address as a chip and keeps the text around it", () => {
    expect(linkAddresses([text("mira https://github.com/a/b y www.example.com/x.", { bold: true })], true)).toEqual([
      text("mira ", { bold: true }),
      text("a/b", { bold: true, link: "https://github.com/a/b", linkChip: {} }),
      text(" y ", { bold: true }),
      text("example.com/x", { bold: true, link: "https://www.example.com/x", linkChip: {} }),
      text(".", { bold: true }),
    ]);
  });

  it("keeps the address as it was written when it is not a chip", () => {
    expect(linkAddresses([text("ver www.example.com")], false)).toEqual([
      text("ver "),
      text("www.example.com", { link: "https://www.example.com" }),
    ]);
  });

  it.each([
    ["(https://example.com/a)", "https://example.com/a"],
    ["https://es.wikipedia.org/wiki/Capy_(animal), ya", "https://es.wikipedia.org/wiki/Capy_(animal)"],
    ["«https://example.com»", "https://example.com"],
    ["https://example.com/?q=1&b=2#c!", "https://example.com/?q=1&b=2#c"],
    ["escribe a mailto:ana@example.com;", "mailto:ana@example.com"],
  ])("leaves out the punctuation of the sentence in %s", (value, link) => {
    expect(links(value)).toEqual([link]);
  });

  it.each(["javascript:alert(1)", "https://", "www.", "ftp://example.com", "[a](https://example.com)", "awww.example.com", "ana@example.com"])("does not mark %s", (value) => {
    expect(links(value)).toEqual([]);
  });

  it("does not touch code, and turns only unnamed links into chips", () => {
    const link = "https://example.com/a";
    const code = text(link, { code: true });
    const named = text("El sitio", { link });
    const bare = text(link, { link });
    expect(linkAddresses([code, named, bare], true)).toEqual([code, named, text("example.com/a", { link, linkChip: {} })]);
    expect(linkAddresses([code, named, bare], false)).toEqual([code, named, bare]);
  });

  it("stays fast with a long text without spaces", () => {
    const start = performance.now();
    linkAddresses([text("https://a".repeat(2000) + ")".repeat(3000))], true);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
