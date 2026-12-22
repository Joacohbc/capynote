// Chip image of an Excalidraw scene: the exported SVG plus the scene as an associated .excalidraw file.
import { diagramChipImage } from "@/editor/diagramImage.ts";
import { sceneField } from "@/excalidraw/source.ts";

const SOURCE_NAME = "diagrama.excalidraw";

/** Image for the exported scene, keeping what an existing chip already had, or null when the user declines. */
export async function sceneImage({ svg, scene, width, height }, { item = null, baseName = null, stageFile, confirmFiles }) {
  return diagramChipImage({
    svg,
    width,
    height,
    baseName,
    sourceName: SOURCE_NAME,
    sourceBlob: new Blob([scene], { type: "application/json" }),
    field: sceneField,
    item,
    stageFile,
    confirmFiles,
  });
}
