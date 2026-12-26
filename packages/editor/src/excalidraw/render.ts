// The only module that touches React and the Excalidraw package.
/// <reference types="vite/client" />
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { CaptureUpdateAction, Excalidraw, MainMenu, convertToExcalidrawElements, exportToSvg, getCommonBounds, restore, serializeAsJSON } from "@excalidraw/excalidraw";
import type { ExcalidrawElement, OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, BinaryFiles, CanvasActions, ExcalidrawImperativeAPI, ExcalidrawInitialDataState, ExcalidrawProps } from "@excalidraw/excalidraw/types";
import type { ImportedDataState } from "@excalidraw/excalidraw/data/types";
import "@excalidraw/excalidraw/index.css";
import { DEFAULT_LOOK, darkenSvg, lookFields, sceneLook } from "@/excalidraw/look.ts";
import type { LookId } from "@/excalidraw/look.ts";
import { mermaidShapes } from "@/excalidraw/mermaidShapes.ts";
import type { MermaidDrawing } from "@/excalidraw/mermaidShapes.ts";
import type { ParsedScene } from "@/excalidraw/source.ts";
import type { Language } from "@/host.ts";
import type { Fields } from "@/document/model.ts";

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string;
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  window.EXCALIDRAW_ASSET_PATH = new URL("./", document.baseURI).href;
}

const CANVAS_ACTIONS: CanvasActions = {
  loadScene: false,
  saveToActiveFile: false,
  export: false,
  saveAsImage: false,
  toggleTheme: true,
};

const menu = () => createElement(
  MainMenu,
  null,
  createElement(MainMenu.DefaultItems.ClearCanvas),
  createElement(MainMenu.DefaultItems.ToggleTheme),
  createElement(MainMenu.DefaultItems.ChangeCanvasBackground),
);

export interface ExportedScene {
  svg: string;
  scene: string;
  width: number;
  height: number;
}

export interface SceneHandle {
  hasElements(): boolean;
  export(look?: LookId): Promise<ExportedScene>;
  insertMermaid(drawing: MermaidDrawing): Promise<void>;
  destroy(): void;
}

interface LocalScene extends Fields {
  source: string;
  appState?: Fields;
}

function localScene(elements: readonly ExcalidrawElement[], appState: Partial<AppState>, files: BinaryFiles, look: LookId): string {
  const scene = JSON.parse(serializeAsJSON(elements, appState, files, "local")) as LocalScene;
  scene.source = "carpinote";
  // Excalidraw reads these fields but leaves them out of its files.
  if (look !== DEFAULT_LOOK) scene.appState = { ...scene.appState, ...lookFields(look) };
  return JSON.stringify(scene, null, 2);
}

async function exportParts(elements: readonly ExcalidrawElement[], appState: Partial<AppState>, files: BinaryFiles, look: LookId): Promise<ExportedScene> {
  const { exportBackground, exportWithDarkMode: isDark } = lookFields(look);
  const svg = await exportToSvg({
    elements,
    appState: {
      ...appState,
      exportBackground,
      exportWithDarkMode: false,
      exportEmbedScene: false,
    },
    files,
  });
  if (isDark) darkenSvg(svg);
  return {
    svg: new XMLSerializer().serializeToString(svg),
    scene: localScene(elements, appState, files, look),
    width: Math.round(Number(svg.getAttribute("width"))) || 0,
    height: Math.round(Number(svg.getAttribute("height"))) || 0,
  };
}

async function exportScene(api: ExcalidrawImperativeAPI | null, look: LookId): Promise<ExportedScene> {
  if (!api) throw new Error("Excalidraw is not ready");
  const elements = api.getSceneElements().filter((element) => !element.isDeleted);
  const appState = api.getAppState();
  const files = api.getFiles();
  return exportParts(elements, appState, files, look);
}

/** Elements of a Mermaid diagram, in groups of their own: the converters name them alike in every diagram. */
async function mermaidElements(drawing: MermaidDrawing): Promise<OrderedExcalidrawElement[]> {
  await loadTextFonts(drawing.svg);
  const elements = convertToExcalidrawElements(await mermaidShapes(drawing));
  const suffix = Math.random().toString(36).slice(2);
  return elements.map((element) => ({ ...element, groupIds: element.groupIds.map((id) => `${id}:${suffix}`) }));
}

/** Scene with the shapes of a Mermaid diagram. */
export async function sceneFromMermaid(drawing: MermaidDrawing): Promise<ParsedScene> {
  const elements = await mermaidElements(drawing);
  return { type: "excalidraw", version: 2, source: "carpinote", elements, appState: {}, files: {} };
}

const INSERT_GAP = 80;
const TEXT_FONTS = ["20px Excalifont", "20px Nunito"];
// Room for the buttons of Excalidraw, and for its panel of properties when it is beside the drawing.
const UI_MARGIN = { top: 90, right: 20, bottom: 80, left: 20 };
const PANEL_WIDTH = 250;
const MIN_WIDTH_WITH_PANEL = 900;

/** WebKit does not load a font because a canvas uses it, and the text is measured with it. */
async function loadTextFonts(text: string): Promise<void> {
  // Without the font the shapes are still useful.
  await Promise.all(TEXT_FONTS.map((font) => globalThis.document?.fonts?.load(font, text).catch(() => {})));
}

/** Adds the shapes of a Mermaid diagram on the right of the drawing, selected and as one undo step. */
async function insertMermaid(api: ExcalidrawImperativeAPI, drawing: MermaidDrawing): Promise<void> {
  const added = await mermaidElements(drawing);
  const visible = api.getSceneElements();
  let placed = added;
  if (visible.length) {
    const [, top, right] = getCommonBounds(visible);
    const [left, addedTop] = getCommonBounds(added);
    placed = added.map((element) => ({ ...element, x: element.x + right + INSERT_GAP - left, y: element.y + top - addedTop }));
  }
  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted(), ...placed],
    appState: { selectedElementIds: Object.fromEntries(placed.map((element): [string, true] => [element.id, true])) },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  const left = UI_MARGIN.left + (api.getAppState().width >= MIN_WIDTH_WITH_PANEL ? PANEL_WIDTH : 0);
  api.scrollToContent(placed, { fitToViewport: true, viewportZoomFactor: 1, maxZoom: 1, canvasOffsets: { ...UI_MARGIN, left } });
}

/** Exports a stored scene without mounting React, on a white canvas unless it says how it looks. */
export async function exportStoredScene(scene: ParsedScene): Promise<ExportedScene> {
  const restored = restore(scene as ImportedDataState, null, null);
  const elements = restored.elements.filter((element) => !element.isDeleted);
  const appState: Partial<AppState> = { ...restored.appState, theme: "light", viewBackgroundColor: "#ffffff" };
  return exportParts(elements, appState, restored.files, sceneLook(scene.appState as Fields | null | undefined) ?? DEFAULT_LOOK);
}

const VOLATILE_ELEMENT_FIELDS = new Set(["version", "versionNonce", "updated"]);
interface ElementState {
  version: number;
  versionNonce: number;
  state: string;
}
const elementStates = new WeakMap<ExcalidrawElement, ElementState>();

function elementState(element: ExcalidrawElement): string {
  const cached = elementStates.get(element);
  if (cached && cached.version === element.version && cached.versionNonce === element.versionNonce) {
    return cached.state;
  }
  const fields: Fields = {};
  for (const key of Object.keys(element).sort()) {
    if (VOLATILE_ELEMENT_FIELDS.has(key)) continue;
    if (element.type === "text" && (key === "width" || key === "height")) continue;
    fields[key] = (element as Fields)[key];
  }
  const state = JSON.stringify(fields);
  elementStates.set(element, { version: element.version, versionNonce: element.versionNonce, state });
  return state;
}

function sceneState(elements: readonly ExcalidrawElement[], appState: Partial<AppState> | null | undefined): string {
  const visible = elements.filter((element) => !element.isDeleted);
  const fileIds = [...new Set(visible.map((element) => (element as Fields).fileId).filter(Boolean))].sort();
  return JSON.stringify({
    background: appState?.viewBackgroundColor,
    elements: visible.map(elementState),
    fileIds,
  });
}

function initialData(scene: ParsedScene | null): ExcalidrawInitialDataState | null {
  if (!scene) return null;
  const restored = restore(scene as ImportedDataState, null, null);
  const background = restored.appState?.viewBackgroundColor;
  return {
    elements: restored.elements,
    files: restored.files,
    appState: background === undefined ? {} : { viewBackgroundColor: background },
    scrollToContent: true,
  };
}

export async function mountScene(element: Element, { theme, lang, scene = null, onDirty = () => {}, onTheme = () => {}, onOpenLink = () => {} }: {
  theme: "light" | "dark";
  lang: Language;
  scene?: ParsedScene | null;
  onDirty?: (dirty: boolean) => void;
  onTheme?: (theme: "light" | "dark") => void;
  onOpenLink?: (url: string | null) => void;
}): Promise<SceneHandle> {
  let api: ExcalidrawImperativeAPI | null = null;
  let baseline: string | null = null;
  let dirty = false;
  let shownTheme: "light" | "dark" = theme === "dark" ? "dark" : "light";
  const handleChange = (elements: readonly OrderedExcalidrawElement[], appState: AppState) => {
    if (appState?.theme && appState.theme !== shownTheme) {
      shownTheme = appState.theme;
      draw();
      onTheme(shownTheme);
    }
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
  const data = initialData(scene);
  const draw = () => root.render(createElement(Excalidraw, {
    excalidrawAPI: (instance) => { api = instance; },
    theme: shownTheme,
    langCode: lang === "en" ? "en" : "es-ES",
    aiEnabled: false,
    validateEmbeddable: false,
    renderEmbeddable: () => null,
    autoFocus: true,
    initialData: data,
    onLinkOpen: (opened, event) => {
      event.preventDefault();
      onOpenLink(opened.link);
    },
    onChange: handleChange,
    UIOptions: { canvasActions: CANVAS_ACTIONS },
  } satisfies ExcalidrawProps, menu()));
  draw();
  return {
    hasElements: () => Boolean(api?.getSceneElements().some((element) => !element.isDeleted)),
    export: (look = DEFAULT_LOOK) => exportScene(api, look),
    insertMermaid: (drawing) => insertMermaid(api as ExcalidrawImperativeAPI, drawing),
    destroy: () => root.unmount(),
  };
}
