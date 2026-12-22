// Excalidraw scene metadata of a chip. Loaded with the editor, so it never imports the renderer.
import { SOURCE_ROLE, mermaidCode } from "@/mermaid/source.ts";

export const SCENE_KIND = "excalidraw";
export const SCENE_VERSION = 1;

/** Scene field of a chip, without the code of the Mermaid diagram it replaces. */
export function sceneField(previous) {
  const kept = { ...previous, kind: SCENE_KIND, version: SCENE_VERSION };
  if (mermaidCode({ diagram: previous }) !== null) delete kept.code;
  return kept;
}

/** Source file of an Excalidraw chip this version can edit, or null. */
export function sceneFile(item) {
  const diagram = item?.extra?.diagram;
  if (diagram?.kind !== SCENE_KIND || diagram.version !== SCENE_VERSION) return null;
  if (!Array.isArray(item?.files)) return null;
  const file = item.files.find((candidate) =>
    candidate?.role === SOURCE_ROLE
    && typeof candidate.stagedName === "string"
    && candidate.stagedName.length > 0);
  return file ?? null;
}

/** Parsed Excalidraw scene when the text is standard JSON with elements, or null. */
export function parseScene(text) {
  let scene;
  try {
    scene = JSON.parse(text);
  } catch {
    return null;
  }
  if (!scene || typeof scene !== "object" || scene.type !== SCENE_KIND || !Array.isArray(scene.elements)) return null;
  return scene;
}

/** Whether the chip holds a diagram this version can edit (Mermaid or Excalidraw). */
export function isEditableDiagram(item) {
  return mermaidCode(item?.extra) !== null || sceneFile(item) !== null;
}
