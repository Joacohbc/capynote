// The only module that touches React and the Excalidraw package.
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { CaptureUpdateAction, Excalidraw, MainMenu, convertToExcalidrawElements, exportToSvg, getCommonBounds, restore, serializeAsJSON } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { mermaidSkeletons } from "@/excalidraw/fromMermaid.js";

if (typeof window !== "undefined" && typeof document !== "undefined") {
  window.EXCALIDRAW_ASSET_PATH = new URL("./", document.baseURI).href;
}

const CANVAS_ACTIONS = {
  loadScene: false,
  saveToActiveFile: false,
  export: false,
  saveAsImage: false,
  toggleTheme: false,
};

const menu = () => createElement(
  MainMenu,
  null,
  createElement(MainMenu.DefaultItems.ClearCanvas),
  createElement(MainMenu.DefaultItems.ChangeCanvasBackground),
);

function localScene(elements, appState, files) {
  const scene = JSON.parse(serializeAsJSON(elements, appState, files, "local"));
  scene.source = "capynote";
  return JSON.stringify(scene, null, 2);
}

async function exportParts(elements, appState, files) {
  const svg = await exportToSvg({
    elements,
    appState: {
      ...appState,
      exportBackground: true,
      exportWithDarkMode: false,
      exportEmbedScene: false,
    },
    files,
  });
  return {
    svg: new XMLSerializer().serializeToString(svg),
    scene: localScene(elements, appState, files),
    width: Math.round(Number(svg.getAttribute("width"))) || 0,
    height: Math.round(Number(svg.getAttribute("height"))) || 0,
  };
}

async function exportScene(api) {
  if (!api) throw new Error("Excalidraw is not ready");
  const elements = api.getSceneElements().filter((element) => !element.isDeleted);
  const appState = api.getAppState();
  const files = api.getFiles();
  return exportParts(elements, appState, files);
}

/** Scene with the shapes of a Mermaid SVG. */
export function sceneFromMermaid(svg) {
  const elements = convertToExcalidrawElements(mermaidSkeletons(svg));
  return { type: "excalidraw", version: 2, source: "capynote", elements, appState: {}, files: {} };
}

const INSERT_GAP = 80;
const TEXT_FONT = "20px Nunito";

/** WebKit does not load a font because a canvas uses it, and the text is measured with it. */
async function loadTextFont(text) {
  // Without the font the shapes are still useful.
  await globalThis.document?.fonts?.load(TEXT_FONT, text).catch(() => {});
}

/** Adds the shapes of a Mermaid SVG on the right of the drawing, selected and as one undo step. */
async function insertMermaid(api, svg) {
  const skeletons = mermaidSkeletons(svg);
  await loadTextFont(svg);
  const added = convertToExcalidrawElements(skeletons);
  const visible = api.getSceneElements();
  let placed = added;
  if (visible.length) {
    const [, top, right] = getCommonBounds(visible);
    const [left, addedTop] = getCommonBounds(added);
    placed = added.map((element) => ({ ...element, x: element.x + right + INSERT_GAP - left, y: element.y + top - addedTop }));
  }
  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted(), ...placed],
    appState: { selectedElementIds: Object.fromEntries(placed.map((element) => [element.id, true])) },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  api.scrollToContent(placed, { fitToContent: true });
}

/** Exports a stored scene without mounting React, forcing light colors on a white background. */
export async function exportStoredScene(scene) {
  const restored = restore(scene, null, null);
  const elements = restored.elements.filter((element) => !element.isDeleted);
  const appState = { ...restored.appState, theme: "light", viewBackgroundColor: "#ffffff" };
  return exportParts(elements, appState, restored.files);
}

const VOLATILE_ELEMENT_FIELDS = new Set(["version", "versionNonce", "updated"]);
const elementStates = new WeakMap();

function elementState(element) {
  const cached = elementStates.get(element);
  if (cached && cached.version === element.version && cached.versionNonce === element.versionNonce) {
    return cached.state;
  }
  const fields = {};
  for (const key of Object.keys(element).sort()) {
    if (VOLATILE_ELEMENT_FIELDS.has(key)) continue;
    if (element.type === "text" && (key === "width" || key === "height")) continue;
    fields[key] = element[key];
  }
  const state = JSON.stringify(fields);
  elementStates.set(element, { version: element.version, versionNonce: element.versionNonce, state });
  return state;
}

function sceneState(elements, appState) {
  const visible = elements.filter((element) => !element.isDeleted);
  const fileIds = [...new Set(visible.map((element) => element.fileId).filter(Boolean))].sort();
  return JSON.stringify({
    background: appState?.viewBackgroundColor,
    elements: visible.map(elementState),
    fileIds,
  });
}

function initialData(scene) {
  if (!scene) return null;
  const restored = restore(scene, null, null);
  const background = restored.appState?.viewBackgroundColor;
  return {
    elements: restored.elements,
    files: restored.files,
    appState: background === undefined ? {} : { viewBackgroundColor: background },
    scrollToContent: true,
  };
}

export async function mountScene(element, { theme, lang, scene = null, onDirty = () => {}, onOpenLink = () => {} }) {
  let api = null;
  let baseline = null;
  let dirty = false;
  const handleChange = (elements, appState) => {
    const current = sceneState(elements, appState);
    if (baseline === null) {
      baseline = current;
      return;
    }
    const next = current !== baseline;
    if (next === dirty) return;
    dirty = next;
    onDirty(dirty);
  };
  const root = createRoot(element);
  root.render(createElement(Excalidraw, {
    excalidrawAPI: (instance) => { api = instance; },
    theme: theme === "dark" ? "dark" : "light",
    langCode: lang === "en" ? "en" : "es-ES",
    aiEnabled: false,
    validateEmbeddable: false,
    renderEmbeddable: () => null,
    autoFocus: true,
    initialData: initialData(scene),
    onLinkOpen: (opened, event) => {
      event.preventDefault();
      onOpenLink(opened.link);
    },
    onChange: handleChange,
    UIOptions: { canvasActions: CANVAS_ACTIONS },
  }, menu()));
  return {
    hasElements: () => Boolean(api?.getSceneElements().some((element) => !element.isDeleted)),
    export: () => exportScene(api),
    insertMermaid: (svg) => insertMermaid(api, svg),
    destroy: () => root.unmount(),
  };
}
