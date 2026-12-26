import { expect, it } from "vitest";
import { ICONS, LOGOS } from "@/ui/icons.ts";
import { SITES } from "@/editor/sites.ts";

const sources = import.meta.glob(["/src/**/*.svelte", "/src/**/*.{js,ts}", "!/src/**/*.test.*"], { query: "?raw", import: "default", eager: true });
const markup = Object.entries(sources).filter(([path]) => path.endsWith(".svelte"));

it("only uses icons that exist", () => {
  const used = markup.flatMap(([path, text]) => [...text.matchAll(/<Icon(?:Button)?\b[^>]*?\b(?:icon|name)=(?:"(\w+)"|\{([^}]*)\})|\bicon: "(\w+)"/g)]
    .flatMap(([, literal, expression, field]) => literal ?? field ?? [...expression.matchAll(/\? "(\w+)" : "(\w+)"/g)].flatMap(([, yes, no]) => [yes, no]))
    .map((name) => [path, name]));
  expect(used.length).toBeGreaterThan(40);
  expect(used.filter(([, name]) => !Object.hasOwn(ICONS, name))).toEqual([]);
});

it("has a file with only shapes for each icon and each site", () => {
  const files = Object.keys(import.meta.glob("/src/icons/*.svg")).map((path) => path.slice("/src/icons/".length, -4));
  const code = sources["/src/ui/icons.ts"];
  const names = [...code.slice(code.indexOf("type IconName ="), code.indexOf(";", code.indexOf("type IconName ="))).matchAll(/"(\w+)"/g)].map(([, name]) => name);
  expect(files.sort()).toEqual(names.sort());
  expect(Object.keys(LOGOS).sort()).toEqual(Object.keys(SITES).sort());
  for (const shapes of [...Object.values(ICONS), ...Object.values(LOGOS)]) expect(shapes).toMatch(/^(<(path|circle|rect|line|polyline|polygon|ellipse) [^<>]*\/>)+$/);
});

it("has no icon that nobody uses", () => {
  const code = Object.entries(sources).filter(([path]) => path !== "/src/ui/icons.ts").map(([, text]) => text).join("\n");
  // The title bar of the desktop app uses these.
  const outside = ["restore", "folder", "fileAdd"];
  expect(Object.keys(ICONS).filter((name) => !outside.includes(name) && !code.includes(`"${name}"`) && !code.includes(`ICONS.${name}`))).toEqual([]);
});

it("draws every icon in one of the two sizes", () => {
  expect(markup.filter(([, text]) => /<Icon(?:Button)?\b[^>]*\bsize=/.test(text)).map(([path]) => path)).toEqual([]);
});

it("does not mix symbols of the font with the icons of the buttons", () => {
  const symbols = /[\u21b6\u21b7\u21ba\u2611\u2715\u275d\u25b6\u266a]/u;
  expect(markup.filter(([, text]) => symbols.test(text)).map(([path]) => path)).toEqual([]);
});
