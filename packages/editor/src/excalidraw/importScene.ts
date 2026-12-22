// Cleans an imported .excalidraw scene before it enters the note.
import { normalizeLinkTarget } from "@/doc.ts";
import { parseScene } from "@/excalidraw/source.ts";

const EMBEDDED_IMAGE_PREFIX = "data:image/";

function cleanFiles(scene) {
  const files = scene.files;
  if (files && typeof files === "object" && !Array.isArray(files)) {
    const entries = Object.entries(files).filter(([, file]) =>
      Boolean(file)
      && typeof file === "object"
      && typeof file.dataURL === "string"
      && file.dataURL.startsWith(EMBEDDED_IMAGE_PREFIX));
    scene.files = Object.fromEntries(entries);
    return new Set(entries.map(([id]) => id));
  }
  if (files !== undefined && files !== null) scene.files = {};
  return new Set();
}

/** Sanitized scene of an imported Excalidraw file, or null when nothing can be drawn. */
export function importScene(text) {
  const scene = parseScene(text);
  if (!scene) return null;
  const remainingFiles = cleanFiles(scene);
  const elements = [];
  for (const element of scene.elements) {
    if (!element || typeof element !== "object" || Array.isArray(element)) continue;
    if (Object.prototype.hasOwnProperty.call(element, "link")) {
      element.link = normalizeLinkTarget(element.link);
    }
    if (element.type === "image" && !remainingFiles.has(element.fileId)) continue;
    elements.push(element);
  }
  scene.elements = elements;
  return elements.some((element) => !element.isDeleted) ? scene : null;
}
