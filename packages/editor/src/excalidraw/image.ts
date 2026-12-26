// Chip image of an Excalidraw scene: the exported SVG plus the scene as an associated .excalidraw file.
import type { ConfirmFiles, StageFile } from "@/annotate/session.ts";
import { diagramChipImage } from "@/editor/diagramImage.ts";
import type { ExportedScene } from "@/excalidraw/render.ts";
import { sceneField } from "@/excalidraw/source.ts";
import type { ChipInfo } from "@/assets/media.ts";
import type { ChipImage } from "@/document/model.ts";

const SOURCE_NAME = "diagrama.excalidraw";

interface SceneImageOptions {
  item?: Partial<Pick<ChipInfo, "files" | "extra">> | null;
  baseName?: string | null;
  stageFile: StageFile;
  confirmFiles: ConfirmFiles;
}

/** Image for the exported scene, keeping what an existing chip already had, or null when the user declines. */
export async function sceneImage({ svg, scene, width, height }: ExportedScene, { item = null, baseName = null, stageFile, confirmFiles }: SceneImageOptions): Promise<Partial<ChipImage> | null> {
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
