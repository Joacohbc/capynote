// The only module that touches React and the Excalidraw package.
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { Excalidraw, MainMenu, exportToSvg, restore, serializeAsJSON } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";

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

async function exportScene(api) {
  if (!api) throw new Error("Excalidraw is not ready");
  const elements = api.getSceneElements().filter((element) => !element.isDeleted);
  const appState = api.getAppState();
  const files = api.getFiles();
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
    width: Number(svg.getAttribute("width")) || 0,
    height: Number(svg.getAttribute("height")) || 0,
  };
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

export async function mountScene(element, { theme, lang, scene = null }) {
  window.EXCALIDRAW_ASSET_PATH = new URL("./", document.baseURI).href;
  let api = null;
  const root = createRoot(element);
  root.render(createElement(Excalidraw, {
    excalidrawAPI: (instance) => { api = instance; },
    theme: theme === "dark" ? "dark" : "light",
    langCode: lang === "en" ? "en" : "es-ES",
    aiEnabled: false,
    validateEmbeddable: false,
    renderEmbeddable: () => null,
    initialData: initialData(scene),
    UIOptions: { canvasActions: CANVAS_ACTIONS },
  }, menu()));
  return {
    hasElements: () => Boolean(api?.getSceneElements().some((element) => !element.isDeleted)),
    export: () => exportScene(api),
    destroy: () => root.unmount(),
  };
}
