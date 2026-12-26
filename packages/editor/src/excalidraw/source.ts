// Excalidraw scene metadata of a chip. Loaded with the editor, so it never imports the renderer.
import { SOURCE_ROLE, mermaidCode } from "@/mermaid/source.ts";
import type { ChipInfo } from "@/assets/media.ts";
import type { AssociatedFile, Fields } from "@/document/model.ts";

export const SCENE_KIND = "excalidraw";
export const SCENE_VERSION = 1;

type ChipFields = Partial<Pick<ChipInfo, "files" | "extra">>;

/** Parsed scene whose elements are still untrusted; everything else stays unknown. */
export interface ParsedScene extends Fields {
  type: typeof SCENE_KIND;
  elements: unknown[];
}

/** Scene field of a chip, without the code of the Mermaid diagram it replaces. */
export function sceneField(previous: Fields | null | undefined): Fields {
  const kept: Fields = { ...previous, kind: SCENE_KIND, version: SCENE_VERSION };
  if (mermaidCode({ diagram: previous }) !== null) delete kept.code;
  return kept;
}

/** Source file of an Excalidraw chip this version can edit, or null. */
export function sceneFile(item: ChipFields | null | undefined): AssociatedFile | null {
  const diagram = item?.extra?.diagram as Fields | null | undefined;
  if (diagram?.kind !== SCENE_KIND || diagram.version !== SCENE_VERSION) return null;
  if (!Array.isArray(item?.files)) return null;
  const file = item.files.find((candidate) =>
    candidate?.role === SOURCE_ROLE
    && typeof candidate.stagedName === "string"
    && candidate.stagedName.length > 0);
  return file ?? null;
}

/** Parsed Excalidraw scene when the text is standard JSON with elements, or null. */
export function parseScene(text: string): ParsedScene | null {
  let scene: Fields | null | undefined;
  try {
    scene = JSON.parse(text);
  } catch {
    return null;
  }
  if (!scene || typeof scene !== "object" || scene.type !== SCENE_KIND || !Array.isArray(scene.elements)) return null;
  return scene as ParsedScene;
}

/** Whether the chip holds a diagram this version can edit (Mermaid or Excalidraw). */
export function isEditableDiagram(item: ChipFields | null): boolean {
  return mermaidCode(item?.extra) !== null || sceneFile(item) !== null;
}
