// Excalidraw scene metadata of a chip. Loaded with the editor, so it never imports the renderer.

export const SCENE_KIND = "excalidraw";
export const SCENE_VERSION = 1;

export const sceneField = (previous) => ({ ...previous, kind: SCENE_KIND, version: SCENE_VERSION });
