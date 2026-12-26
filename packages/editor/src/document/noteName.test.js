import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { NOTE_EXTENSIONS, fileNameOf, hasNoteExtension, noteNameOf, stripNoteExtension } from "@/document/noteName.ts";

const REPO = join(import.meta.dirname, "../../../..");
const ROOTS = ["packages/editor/src", "apps/web/src", "apps/desktop/src"].map((root) => join(REPO, root));
const NOTE_EXTENSION = /(?:\.|\|)capynote\b/;

function sources(dir) {
  return readdirSync(dir).filter((name) => name !== "node_modules").flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    if (name === "noteName.ts" || name.endsWith(".test.js")) return [];
    return /\.(ts|svelte)$/.test(name) ? [path] : [];
  });
}

describe("note names", () => {
  it("takes the file name from POSIX, Windows and extended paths", () => {
    for (const [path, expected] of [
      ["/home/ana/nota.carpi", "nota.carpi"],
      ["C:\\Users\\ana\\nota.carpi", "nota.carpi"],
      ["\\\\?\\C:\\Users\\ana\\nota.carpi", "nota.carpi"],
      ["C:\\notas/dir\\x.carpi", "x.carpi"],
      ["dir/", "dir"],
      ["nota", "nota"],
      ["", ""],
      [null, ""],
      [undefined, ""],
    ]) expect(fileNameOf(path)).toBe(expected);
  });

  it("removes a known note extension from the file name", () => {
    for (const [path, expected] of [
      ["C:\\Users\\ana\\nota.carpi", "nota"],
      ["/n/VIEJA.CAPYNOTE", "VIEJA"],
      ["/n/informe.v2.carpi", "informe.v2"],
      ["/n/nota.txt", "nota.txt"],
      ["", ""],
      [null, ""],
    ]) expect(noteNameOf(path)).toBe(expected);
  });

  it("recognizes note extensions case-insensitively", () => {
    for (const name of ["a.carpi", "A.CARPI", "a.capynote"]) expect(hasNoteExtension(name)).toBe(true);
    for (const name of ["a.txt", "carpi", ""]) expect(hasNoteExtension(name)).toBe(false);
  });

  it("strips only the note extension", () => {
    expect(stripNoteExtension("a/b.carpi")).toBe("a/b");
    expect(stripNoteExtension("a.txt")).toBe("a.txt");
  });

  it("lists the note extensions", () => {
    expect(NOTE_EXTENSIONS).toEqual(["carpi", "capynote"]);
  });

  it("only spells capynote as an extension in noteName.ts", () => {
    const offenders = ROOTS.flatMap(sources).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .map((line, index) => [line, index + 1])
        .filter(([line]) => NOTE_EXTENSION.test(line))
        .map(([line, index]) => `${relative(REPO, file)}:${index}: ${line.trim()}`),
    );
    expect(offenders).toEqual([]);
  });
});
