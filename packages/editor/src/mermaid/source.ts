// Mermaid text and the chips made from it. Loaded with the editor, so it never imports the renderer.
import type { Fields } from "@/document/model.ts";

export const DIAGRAM_VERSION = 1;
export const SOURCE_ROLE = "source";
export const MAX_CODE_CHARS = 32_768;

const KIND = "mermaid";
const DIAGRAM_TYPE = /^(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|mindmap|timeline|gitGraph|journey|quadrantChart)(?!\w)/;
const FENCED = /^\s*(`{3,}|~{3,})[ \t]*mermaid[ \t]*\n([\s\S]*?)\n[ \t]*\1[`~]*\s*$/;

/** Code of a paste that looks like a single diagram, or null. Only the parser can confirm it. */
export function mermaidCandidate(text: unknown): string | null {
  const plain = String(text ?? "").replace(/\r\n?/g, "\n");
  if (plain.length > MAX_CODE_CHARS) return null;
  const fenced = FENCED.exec(plain);
  if (fenced) return fenced[2].includes(fenced[1]) ? null : fenced[2];
  const body = plain.replace(/^\s*---[ \t]*\n[\s\S]*?\n---[ \t]*\n/, "");
  const firstLine = body.split("\n").map((line) => line.trim()).find((line) => line && !line.startsWith("%%"));
  return DIAGRAM_TYPE.test(firstLine ?? "") ? plain.trim() : null;
}

/** Code of a chip this version can edit, from its unknown-to-others `diagram` field, or null. */
export function mermaidCode(extra: Fields | null | undefined): string | null {
  const diagram = extra?.diagram as Fields | null | undefined;
  const editable = diagram?.kind === KIND && diagram.version === DIAGRAM_VERSION && typeof diagram.code === "string";
  return editable ? diagram.code as string : null;
}

export const diagramField = (previous: Fields | null | undefined, code: string): Fields => ({ ...previous, kind: KIND, version: DIAGRAM_VERSION, code });

/** Fenced block whose fence is longer than any run of backticks in the code. */
export function fencedMermaid(code: string): string {
  const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}mermaid\n${code}\n${fence}`;
}
