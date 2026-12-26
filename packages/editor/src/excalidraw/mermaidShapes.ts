// Turns a Mermaid diagram into skeletons for Excalidraw's convertToExcalidrawElements. Excalidraw's own
// converter draws it when it can; our reading of the Mermaid SVG draws the types that it only gives as a
// picture, and the code that it rejects. See D35 in .docs/architecture.md.
import { normalizeLinkTarget } from "@/document/links.ts";
import { mermaidSkeletons } from "@/excalidraw/fromMermaid.ts";
import type { Skeleton } from "@/excalidraw/fromMermaid.ts";
import { MAX_CODE_CHARS } from "@/mermaid/source.ts";
import type { Fields } from "@/document/model.ts";

export interface MermaidDrawing {
  code: string;
  svg: string;
}

// The converter writes the arrowheads of a newer Excalidraw; 0.18 draws the ones it does not know as a plain arrow.
const ARROWHEADS: Record<string, string> = {
  cardinality_one: "crowfoot_one",
  cardinality_exactly_one: "crowfoot_one",
  cardinality_zero_or_one: "circle_outline",
  cardinality_one_or_many: "crowfoot_one_or_many",
  cardinality_zero_or_many: "crowfoot_many",
};

const knownArrowhead = (head: unknown): unknown => ARROWHEADS[head as string] ?? head;

function adapted(skeleton: Skeleton): Skeleton {
  const fields: Fields = { ...skeleton };
  if (fields.link) fields.link = normalizeLinkTarget(fields.link);
  for (const side of ["startArrowhead", "endArrowhead"]) {
    if (fields[side]) fields[side] = knownArrowhead(fields[side]);
  }
  return fields as unknown as Skeleton;
}

/** Shapes of the official converter, or null when it rejects the code or only gives a picture. */
async function officialShapes(code: string): Promise<Skeleton[] | null> {
  const { parseMermaidToExcalidraw } = await import("@excalidraw/mermaid-to-excalidraw");
  const result = await parseMermaidToExcalidraw(code, { elbow: true, maxTextSize: MAX_CODE_CHARS }).catch(() => null);
  const skeletons = (result?.elements ?? []) as Skeleton[];
  if (!skeletons.length || skeletons.some(({ type }) => type === "image")) return null;
  return skeletons.map(adapted);
}

/** Throws when the diagram draws nothing. */
export async function mermaidShapes({ code, svg }: MermaidDrawing): Promise<Skeleton[]> {
  return await officialShapes(code) ?? mermaidSkeletons(svg);
}
