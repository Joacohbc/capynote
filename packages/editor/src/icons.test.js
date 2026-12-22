import { expect, it } from "vitest";
import { ICONS } from "@/icons.ts";

const sources = import.meta.glob(["/src/**/*.svelte", "/src/**/*.{js,ts}", "!/src/**/*.test.*"], { query: "?raw", import: "default", eager: true });
const markup = Object.entries(sources).filter(([path]) => path.endsWith(".svelte"));

it("only uses icons that exist", () => {
  const used = markup.flatMap(([path, text]) => [...text.matchAll(/<Icon(?:Button)?\b[^>]*?\b(?:icon|name)=(?:"(\w+)"|\{([^}]*)\})|\bicon: "(\w+)"/g)]
    .flatMap(([, literal, expression, field]) => literal ?? field ?? [...expression.matchAll(/\? "(\w+)" : "(\w+)"/g)].flatMap(([, yes, no]) => [yes, no]))
    .map((name) => [path, name]));
  expect(used.length).toBeGreaterThan(40);
  expect(used.filter(([, name]) => !Object.hasOwn(ICONS, name))).toEqual([]);
});

it("does not mix symbols of the font with the icons of the buttons", () => {
  const symbols = /[\u21b6\u21b7\u21ba\u2611\u2715\u275d]/u;
  expect(markup.filter(([, text]) => symbols.test(text)).map(([path]) => path)).toEqual([]);
});
