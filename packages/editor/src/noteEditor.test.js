// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flushSync, mount, tick, unmount } from "svelte";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Annotator from "@/annotate/Annotator.svelte";
import ChipView from "@/editor/ChipView.svelte";
import { assetBytes, defaultCore, initCore, open as coreOpen, bundleBytes } from "@/core.ts";
import { formatHistoryTime } from "@/history/history.ts";
import { setLang, t } from "@/i18n.ts";
import NoteEditor from "@/NoteEditor.svelte";
import { createPreferences, followLanguage } from "@/preferences/preferences.ts";
import { createFakeHistory, createMemoryHost } from "@/testing/memoryHost.ts";

const excalidrawRender = vi.hoisted(() => ({ mountScene: vi.fn(), exportStoredScene: vi.fn(), sceneFromMermaid: vi.fn() }));
vi.mock("@/excalidraw/render.ts", () => excalidrawRender);

const packageDir = join(import.meta.dirname, "..");
const fixturesDir = join(packageDir, "../../crates/carpinote-core/tests/fixtures");
const wasmBytes = readFileSync(join(packageDir, "../core-wasm/pkg/carpinote_core_wasm_bg.wasm"));

const mounted = [];

beforeAll(async () => {
  await initCore(wasmBytes);
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  while (mounted.length) {
    const { component, target } = mounted.pop();
    try { unmount(component); } catch {}
    target.remove();
  }
  document.body.replaceChildren();
});

function fixtureFile(caseName, path = `${caseName}.carpi`) {
  return {
    path,
    bytes: new Uint8Array(readFileSync(join(fixturesDir, caseName, "expected.capynote"))),
  };
}

function mountEditor(host, props = {}) {
  const target = document.createElement("div");
  document.body.appendChild(target);
  const component = mount(NoteEditor, { target, props: { host, ...props } });
  const entry = { component, target };
  mounted.push(entry);
  const detach = () => {
    const index = mounted.indexOf(entry);
    if (index >= 0) mounted.splice(index, 1);
    try { unmount(component); } catch {}
    target.remove();
  };
  return { target, component, detach };
}

async function settle(ms = 20) {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, ms));
  await tick();
}

async function waitFor(predicate, message = "condition") {
  for (let i = 0; i < 100; i += 1) {
    flushSync();
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${message}`);
}

function spyCore(overrides = {}) {
  const packCalls = [];
  const openCalls = [];
  const core = {
    ...defaultCore,
    async init() { return defaultCore.init(); },
    pack(input, assets, bundle) {
      packCalls.push({ input, assets, bundle });
      return defaultCore.pack(input, assets, bundle);
    },
    open(bytes) {
      openCalls.push(bytes);
      return defaultCore.open(bytes);
    },
    ...overrides,
  };
  return { core, packCalls, openCalls };
}

/** Fake history that keeps the document and the staged files of each checkpoint, newest first. */
function recordingHistory() {
  const history = createFakeHistory({ commits: [], current: null, total: 0 });
  const requests = new Map();
  const checkpoint = history.checkpoint;
  history.checkpoint = async (request) => {
    const status = await checkpoint(request);
    const last = status.commits.pop();
    status.commits.unshift({ ...last, trailers: request.trailers ?? [] });
    requests.set(last.id, request);
    return { ...status };
  };
  history.readDoc = async (id) => requests.get(id).docJson;
  history.stageAssets = async (id, names) => names.map((name) => {
    const { stagedName } = requests.get(id).assets.find((asset) => asset.name === name);
    return { name, stagedName, sizeBytes: 3 };
  });
  return history;
}

describe("NoteEditor with a memory NoteHost", () => {
  it("pastes clipboard text literally with Ctrl/Cmd+Shift+V (T2)", async () => {
    const host = createMemoryHost({ clipboardText: "uno\n**dos**" });
    const { target } = mountEditor(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    const first = await waitFor(() => doc.querySelector("p"), "initial paragraph");
    const range = document.createRange();
    range.setStart(first, 0);
    range.collapse(true);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    doc.focus();
    doc.dispatchEvent(new KeyboardEvent("keydown", {
      key: "V",
      code: "KeyV",
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    }));
    await waitFor(() => doc.querySelectorAll("p").length === 2, "two pasted paragraphs");
    const paragraphs = [...doc.querySelectorAll("p")];
    expect(paragraphs.map((p) => p.textContent)).toEqual(["uno", "**dos**"]);
    expect(doc.querySelector("strong")).toBeNull();
  });

  it("opens a fixture, edits, and saves with sourceVersion and the opaque history bundle", async () => {
    const file = fixtureFile("v3-history");
    const originalBundle = new Uint8Array(readFileSync(join(fixturesDir, "v3-history", "files/history.bundle")));
    const host = createMemoryHost({ file });
    const { core, packCalls } = spyCore();
    const { target } = mountEditor(host, { core, clock: () => 1700000000000 });

    const doc = await waitFor(() => target.querySelector(".doc"), "editor mount");
    await waitFor(() => doc.querySelector("p"), "fixture paragraph");
    expect(target.querySelector("input.title").value).toBe("Con historial");
    expect(doc.textContent).toContain("Con historial.");

    doc.querySelector("p").textContent = "Cambio de prueba";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    await settle();

    const saveButton = target.querySelector('button[title="Guardar (Ctrl+S)"]');
    expect(saveButton.disabled).toBe(false);
    saveButton.click();
    await waitFor(() => host.calls.saves.length === 1, "save call");
    await settle();

    expect(packCalls).toHaveLength(1);
    expect(packCalls[0].input.sourceVersion).toBe(3);
    expect(packCalls[0].input.title).toBe("Con historial");
    expect(packCalls[0].bundle).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(packCalls[0].bundle)).toEqual(Buffer.from(originalBundle));

    const saved = host.savedBytes();
    const opened = coreOpen(saved);
    expect(opened.sourceVersion).toBe(3);
    expect(opened.markdown).toContain("Cambio de prueba");
    const savedBundle = bundleBytes(saved, opened.history.index);
    expect(Buffer.from(savedBundle)).toEqual(Buffer.from(originalBundle));
  });

  it("saves a v3 note with stable bytes across open and save cycles at a fixed clock", async () => {
    const file = fixtureFile("v3-text");
    const host = createMemoryHost({ file });
    const { target } = mountEditor(host, { clock: () => 1700000000000 });
    await waitFor(() => target.querySelector(".doc p"), "editor paragraph");
    target.querySelector('button[title="Guardar (Ctrl+S)"]').click();
    await waitFor(() => host.calls.saves.length === 1, "save");
    const first = host.savedBytes();
    const opened = coreOpen(first);
    expect(opened.sourceVersion).toBe(3);
    expect(opened.markdown).toBe("# Notas de prueba\n\nHola desde capynote.\n");
    expect(JSON.parse(opened.meta).version).toBe(3);

    const secondHost = createMemoryHost({ file: { path: "v3-text.carpi", bytes: first } });
    const second = mountEditor(secondHost, { clock: () => 1700000000000 });
    await waitFor(() => second.target.querySelector(".doc p"), "second editor paragraph");
    second.target.querySelector('button[title="Guardar (Ctrl+S)"]').click();
    await waitFor(() => secondHost.calls.saves.length === 1, "second save");
    expect(Buffer.from(secondHost.savedBytes())).toEqual(Buffer.from(first));
  });

  it("opens an image fixture and resolves assets through core assetBytes", async () => {
    const host = createMemoryHost({ file: fixtureFile("v3-images") });
    const { target } = mountEditor(host);
    await waitFor(() => target.querySelectorAll(".doc .nchip").length === 2, "image chips");
    const chips = [...target.querySelectorAll(".doc .nchip")];
    expect(chips.map((chip) => chip.dataset.staged)).toHaveLength(2);
    expect(URL.createObjectURL).toHaveBeenCalled();
  });

  it("opens a v5 note read-only and never packs or saves it", async () => {
    const v5 = storedZip([
      ["meta.json", JSON.stringify({ version: 5, title: "Futura" })],
      ["doc.json", JSON.stringify({ version: 5, title: "Futura", blocks: [] })],
      ["note.md", "# Futura\n"],
    ]);
    const host = createMemoryHost({ file: { path: "futura.carpi", bytes: v5 } });
    const { core, packCalls } = spyCore();
    const { target } = mountEditor(host, { core });
    const doc = await waitFor(() => target.querySelector(".doc"), "read-only editor");
    await waitFor(() => target.querySelector(".notice"), "read-only notice");
    expect(doc.getAttribute("contenteditable")).toBe("false");
    expect(target.querySelector(".notice").textContent).toContain("solo lectura");
    expect(target.querySelector('button[title="Guardar (Ctrl+S)"]').disabled).toBe(true);
    expect(target.querySelectorAll('button[title^="Insertar"]').length).toBeGreaterThan(0);
    for (const button of target.querySelectorAll(".toolbar button")) {
      if (button.title.includes("Mostrar las imágenes")) continue;
      expect(button.disabled).toBe(true);
    }
    doc.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true }));
    await settle();
    expect(packCalls).toHaveLength(0);
    expect(host.calls.saves).toHaveLength(0);
  });

  it("renders host actions in the toolbar and runs them with the current document", async () => {
    const seen = [];
    const host = createMemoryHost({
      file: fixtureFile("v3-text"),
      actions: [{
        id: "extra",
        label: "Acción extra",
        run: async (context) => { seen.push(context.getMarkdown()); },
      }],
    });
    const { target } = mountEditor(host);
    await waitFor(() => target.querySelector(".doc"), "editor");
    const button = [...target.querySelectorAll(".actions-bar button")].find((b) => b.textContent.includes("Acción extra"));
    expect(button).toBeTruthy();
    button.click();
    await waitFor(() => seen.length === 1, "host action run");
    expect(seen[0]).toContain("Hola desde capynote.");
  });

  it("hides history UI and never touches host.history when features.history is false", async () => {
    const history = createFakeHistory();
    const host = createMemoryHost({ file: fixtureFile("v3-history"), features: { history: false }, history });
    const { target } = mountEditor(host);
    await waitFor(() => target.querySelector(".doc"), "editor");
    expect(target.querySelector('button[title="Checkpoints guardados en la nota"]')).toBeNull();
    expect(target.querySelector(".popover.history")).toBeNull();
    expect(history.calls.status).toBe(0);
    expect(history.calls.checkpoint).toHaveLength(0);
  });

  it("shows HistoryPanel only when features.history is true with a fake history host", async () => {
    const history = createFakeHistory({
      commits: [
        { id: "a1", message: "Primera versión", time: 1700000000000, trailers: [] },
        { id: "a2", message: "Edición", time: 1700000001000, trailers: [] },
      ],
      current: "a2",
      total: 2,
    });
    const host = createMemoryHost({ file: fixtureFile("v3-history"), features: { history: true }, history });
    const { target } = mountEditor(host);
    await waitFor(() => target.querySelector(".doc"), "editor");
    const historyButton = await waitFor(() => target.querySelector('button[title="Checkpoints guardados en la nota"]'), "history button");
    expect(history.calls.status).toBe(1);
    expect(target.querySelector(".popover.history")).toBeNull();
    historyButton.click();
    await waitFor(() => target.querySelector(".popover.history"), "history panel");
    expect(target.querySelector(".popover.history").textContent).toContain("Primera versión");
    expect(target.querySelector(".popover.history").textContent).toContain("Edición");
    expect(target.querySelector(".popover.history").textContent).toContain("actual");
    const first = [...target.querySelectorAll(".popover.history button")][0];
    first.click();
    await waitFor(() => history.calls.jump.length === 1, "history jump");
    expect(history.calls.jump[0]).toBe("a1");
  });

  it("asks for confirmation before opening when inspect reports warnings", async () => {
    const { core, openCalls } = spyCore({
      inspect() {
        return {
          entries: 3,
          compressedBytes: 100,
          uncompressedBytes: 1000,
          largest: { name: "note.md", bytes: 900 },
          ratio: 10,
          warnings: ["Aviso de prueba del core"],
        };
      },
    });
    const host = createMemoryHost({ file: fixtureFile("v3-text") });
    const { target } = mountEditor(host, { core });
    const dialog = await waitFor(() => target.querySelector('[role="alertdialog"]'), "inspect warnings dialog");
    expect(dialog.textContent).toContain("La nota supera umbrales de aviso");
    expect(dialog.textContent).toContain("Aviso de prueba del core");
    expect(dialog.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Abrir igual").click();
    await waitFor(() => target.querySelector(".doc"), "opened editor");
    expect(openCalls).toHaveLength(1);
  });

  it("cancels opening from the warnings dialog without rendering the editor", async () => {
    const { core, openCalls } = spyCore({
      inspect() {
        return { entries: 1, compressedBytes: 1, uncompressedBytes: 100, largest: { name: "a", bytes: 100 }, ratio: 1, warnings: ["Aviso"] };
      },
    });
    const host = createMemoryHost({ file: fixtureFile("v3-text") });
    const { target } = mountEditor(host, { core });
    const dialog = await waitFor(() => target.querySelector('[role="alertdialog"]'), "inspect warnings dialog");
    [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Cancelar").click();
    await waitFor(() => target.querySelector(".error"), "cancelled error");
    expect(target.querySelector(".error").textContent).toContain("Se canceló la apertura de la nota.");
    expect(target.querySelector(".doc")).toBeNull();
    expect(openCalls).toHaveLength(0);
    expect(host.calls.openCancelled).toBe(1);
  });

  it("confirms threshold warnings when inserting an oversized image and cannot silence them", async () => {
    const big = new Uint8Array(10 * 1024 * 1024 + 1);
    const host = createMemoryHost({ file: fixtureFile("v3-text") });
    host.queuePick([{ name: "grande.png", bytes: big }]);
    host.queuePick([{ name: "grande.png", bytes: big }]);
    const { target } = mountEditor(host);
    await waitFor(() => target.querySelector(".doc"), "editor");
    const insert = target.querySelector('button[title="Insertar imagen (también pegar o arrastrar)"]');
    insert.click();
    const dialog = await waitFor(() => target.querySelector('[role="alertdialog"]'), "threshold dialog");
    expect(dialog.textContent).toContain("La nota supera un umbral de aviso");
    expect(dialog.textContent).toContain("grande.png");
    expect(dialog.textContent).toContain("umbral 10 MB");
    expect(dialog.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    expect(dialog.querySelectorAll("input")).toHaveLength(0);
    [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Cancelar").click();
    await waitFor(() => !target.querySelector('[role="alertdialog"]'), "dialog closed");
    expect(target.querySelectorAll(".doc .nchip")).toHaveLength(0);

    insert.click();
    const again = await waitFor(() => target.querySelector('[role="alertdialog"]'), "second threshold dialog");
    [...again.querySelectorAll("button")].find((b) => b.textContent === "Continuar").click();
    await waitFor(() => target.querySelectorAll(".doc .nchip").length === 1, "inserted chip");
    expect(host.calls.staged).toHaveLength(2);
  });

  describe("copy image", () => {
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const copyButtons = (node) => [...node.querySelectorAll("button")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent) === "Copiar imagen");

    async function withChip({ name = "foto.png", ...options } = {}) {
      const host = createMemoryHost({ file: fixtureFile("v3-text"), features: { clipboardImageWrite: true }, ...options });
      host.queuePick([{ name, bytes: PNG }]);
      const { target } = mountEditor(host);
      await waitFor(() => target.querySelector(".doc"), "editor");
      target.querySelector('button[title="Insertar imagen (también pegar o arrastrar)"]').click();
      const chip = await waitFor(() => target.querySelector(".doc .nchip"), "chip");
      chip.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 1 }));
      await waitFor(() => target.querySelector(".subbar"), "subbar");
      return { host, target, chip };
    }

    it("hands the host a pending PNG inside the click and reports the result", async () => {
      const { host, target, chip } = await withChip();
      expect(chip.dataset.kind).toBe("Imagen");
      const [button] = copyButtons(target.querySelector(".subbar"));
      button.click();
      expect(host.calls.images).toHaveLength(1);
      expect(host.calls.images[0]).toBeInstanceOf(Promise);
      const blob = await host.calls.images[0];
      expect(blob.type).toBe("image/png");
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(PNG);
      await waitFor(() => host.calls.notices.includes("Imagen copiada"), "copied notice");
    });

    it("reports a failed copy", async () => {
      const { host, target } = await withChip({ writeImageError: new Error("denied") });
      copyButtons(target.querySelector(".subbar"))[0].click();
      await waitFor(() => host.calls.notices.includes("No se pudo copiar la imagen"), "failure notice");
      expect(host.calls.notices).not.toContain("Imagen copiada");
    });

    it("offers the button in the viewer too", async () => {
      const { host, target, chip } = await withChip();
      chip.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 2 }));
      const player = await waitFor(() => target.querySelector(".player"), "viewer");
      copyButtons(player)[0].click();
      expect(host.calls.images).toHaveLength(1);
    });

    it("hides the button without the capability and for video", async () => {
      const unavailable = await withChip({ features: { clipboardImageWrite: false } });
      expect(copyButtons(unavailable.target)).toHaveLength(0);
      const video = await withChip({ name: "clip.mp4" });
      expect(copyButtons(video.target)).toHaveLength(0);
    });

    it("shows it in the preview for images, also in read-only, and keeps the pointer area reachable", async () => {
      for (const [media, count] of [["image", 1], ["video", 0], ["audio", 0]]) {
        for (const mode of ["preview", "player"]) {
          const target = document.createElement("div");
          document.body.appendChild(target);
          const component = mount(ChipView, {
            target,
            props: { mode, item: { n: 1, media, name: "a", size: 1, files: [], top: 1 }, url: "blob:x", readOnly: true, t, onCopyImage: () => {} },
          });
          mounted.push({ component, target });
          await tick();
          expect(copyButtons(target)).toHaveLength(count);
          if (mode === "preview") expect(target.querySelector(".preview").classList.contains("interactive")).toBe(count === 1);
        }
      }
    });

    it("offers only the preview actions that apply", async () => {
      const labels = async (props) => {
        const target = document.createElement("div");
        document.body.appendChild(target);
        const component = mount(ChipView, {
          target,
          props: { mode: "preview", item: { n: 1, media: "image", name: "a", size: 1, files: [], top: 1 }, url: "blob:x", t, onCopyImage() {}, onOpen() {}, ...props },
        });
        mounted.push({ component, target });
        await tick();
        return [...target.querySelectorAll("button")].map((b) => b.title);
      };
      expect(await labels({ onEditDiagram() {} })).toEqual(["Copiar imagen", "Abrir", "Editar diagrama"]);
      expect(await labels({ onEditDiagram() {}, onConvertDiagram() {} })).toEqual(["Copiar imagen", "Abrir", "Editar diagrama", "Convertir a Excalidraw"]);
      expect(await labels({ onConvertDiagram() {}, readOnly: true })).toEqual(["Copiar imagen", "Abrir"]);
      expect(await labels({ onAnnotate() {}, readOnly: true })).toEqual(["Copiar imagen", "Abrir"]);
    });
  });

  describe("Mermaid diagram", () => {
    const button = (node, label) => [...node.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label);
    const CODE = "flowchart TD\n  A[Hola] --> B";

    async function pasteText(text, options = {}) {
      const host = createMemoryHost({ file: fixtureFile("v3-text"), ...options });
      const dirty = [];
      const { target, component } = mountEditor(host, { onDirtyChange: (value) => dirty.push(value) });
      const root = await waitFor(() => target.querySelector(".doc"), "editor");
      const range = document.createRange();
      range.selectNodeContents(root.lastElementChild);
      range.collapse(false);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const event = new Event("paste", { bubbles: true, cancelable: true });
      event.clipboardData = { items: [], files: [], getData: (type) => (type === "text/plain" ? text : "") };
      root.dispatchEvent(event);
      return { host, target, component, root, dirty };
    }

    it("pastes code as an image that undo turns back into its text", async () => {
      const { target, root, component, host } = await pasteText(CODE);
      const chip = await waitFor(() => root.querySelector(".nchip"), "diagram");
      chip.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 1, button: 2 }));
      expect(chip.dataset.asset).toBe("diagrama.svg");
      expect(JSON.parse(chip.dataset.files)).toMatchObject([{ assetName: "diagrama.md", role: "source" }]);
      expect(JSON.parse(chip.dataset.extra).diagram).toEqual({ kind: "mermaid", version: 1, code: CODE });
      await component.saveNow();
      const saved = await coreOpen(host.calls.saves.at(-1).bytes);
      expect(saved.markdown).toContain(`\`\`\`mermaid\n${CODE}\n\`\`\``);
      expect(saved.assets.map(({ name }) => name).sort()).toEqual(["01-diagrama.md", "01-diagrama.svg"]);
      target.querySelector('button[title="Deshacer (Ctrl+Z)"]').click();
      await waitFor(() => !root.querySelector(".nchip"), "text again");
      expect([...root.querySelectorAll("pre")].at(-1).textContent).toContain(CODE);
      expect(target.querySelector(".subbar")).toBeNull();
    });

    it("pastes text that only starts like a diagram as text", async () => {
      const { root } = await pasteText("graph of sales\nwent up");
      await waitFor(() => root.textContent.includes("graph of sales"), "text");
      expect(root.querySelector(".nchip")).toBeNull();
      expect(root.querySelector("pre")).toBeNull();
    });

    it("edits the code with one click, counts it as unsaved and gives it its own checkpoint", async () => {
      const history = createFakeHistory({ commits: [], current: null, total: 0 });
      const { target, root, component, dirty } = await pasteText(CODE, { features: { history: true }, history });
      const chip = await waitFor(() => root.querySelector(".nchip"), "diagram");
      await component.saveNow();
      const { staged, nodeId } = chip.dataset;
      chip.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 1 }));
      const editor = await waitFor(() => target.querySelector(".diagram"), "diagram editor");
      expect(button(target.querySelector(".subbar"), "Anotar")).toBeUndefined();
      const input = editor.querySelector("textarea");
      expect(input.value).toBe(CODE);
      const type = (value) => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); };
      type("flowchart TD\n  A[");
      await waitFor(() => editor.querySelector(".error"), "error");
      expect(button(editor, "Aplicar").disabled).toBe(true);
      expect(component.isDirty()).toBe(true);
      type(`${CODE} --> C`);
      await waitFor(() => !button(editor, "Aplicar").disabled, "valid code");
      button(editor, "Aplicar").click();
      await waitFor(() => root.querySelector(".nchip").dataset.staged !== staged, "new drawing");
      expect(root.querySelector(".nchip").dataset.nodeId).toBe(nodeId);
      expect(JSON.parse(root.querySelector(".nchip").dataset.files)).toHaveLength(1);
      await waitFor(() => history.calls.checkpoint.at(-1).trailers, "checkpoint");
      expect(history.calls.checkpoint.at(-1)).toMatchObject({ message: "Editar imagen #1", trailers: [{ key: "Asset", value: nodeId }] });
      expect(dirty.at(-1)).toBe(true);
    });
  });

  describe("Excalidraw diagram", () => {
    const button = (node, label) => [...node.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label);
    const EXPORTED = {
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"></svg>',
      scene: '{"type":"excalidraw","version":2,"source":"carpinote","elements":[],"appState":{},"files":{}}',
      width: 120,
      height: 80,
    };

    function fakeScene({ hasElements = true } = {}) {
      const destroy = vi.fn();
      const exportScene = vi.fn(async () => EXPORTED);
      excalidrawRender.mountScene.mockResolvedValue({
        hasElements: () => hasElements,
        export: exportScene,
        destroy,
      });
      return { destroy, exportScene };
    }

    async function openEditor(options = {}) {
      const host = createMemoryHost({ file: fixtureFile("v3-text"), ...options });
      const mountedEditor = mountEditor(host);
      const root = await waitFor(() => mountedEditor.target.querySelector(".doc"), "editor");
      const paragraph = await waitFor(() => root.querySelector("p"), "paragraph");
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      range.collapse(false);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return { host, root, ...mountedEditor };
    }

    beforeEach(() => {
      excalidrawRender.mountScene.mockReset();
    });

    it("inserts the drawn scene as one chip in one undo step", async () => {
      fakeScene();
      const { host, target, component, root } = await openEditor();
      const draw = target.querySelector('button[title="Dibujar un diagrama"]');
      expect(draw.getAttribute("aria-label")).toBe("Dibujar un diagrama");
      draw.click();
      const dialog = await waitFor(() => target.querySelector('.scene[role="dialog"]'), "scene dialog");
      const apply = button(dialog, "Aplicar");
      await waitFor(() => !apply.disabled, "scene ready");
      apply.click();
      const chip = await waitFor(() => root.querySelector(".nchip"), "diagram chip");
      expect(chip.dataset.asset).toBe("diagrama.svg");
      expect(JSON.parse(chip.dataset.files)).toMatchObject([{ assetName: "diagrama.excalidraw", role: "source" }]);
      expect(JSON.parse(chip.dataset.extra).diagram).toEqual({ kind: "excalidraw", version: 1 });

      await component.saveNow();
      const saved = await coreOpen(host.calls.saves.at(-1).bytes);
      expect(saved.assets.map(({ name }) => name).sort()).toEqual(["01-diagrama.excalidraw", "01-diagrama.svg"]);
      const doc = JSON.parse(saved.docJson);
      const chips = doc.blocks.flatMap((block) => block.children ?? []).filter((node) => node.type === "chip");
      expect(chips).toHaveLength(1);
      expect(chips[0].diagram).toEqual({ kind: "excalidraw", version: 1 });
      expect(chips[0].files).toMatchObject([{ assetName: "diagrama.excalidraw", role: "source" }]);

      target.querySelector('button[title="Deshacer (Ctrl+Z)"]').click();
      await waitFor(() => !root.querySelector(".nchip"), "chip undone");
      expect(root.textContent).toContain("Hola desde capynote.");
    });

    it("inserts nothing when cancelled", async () => {
      const { destroy } = fakeScene();
      const { target, root } = await openEditor();
      target.querySelector('button[title="Dibujar un diagrama"]').click();
      const dialog = await waitFor(() => target.querySelector('.scene[role="dialog"]'), "scene dialog");
      button(dialog, "Cancelar").click();
      await waitFor(() => destroy.mock.calls.length === 1, "scene destroyed");
      expect(root.querySelector(".nchip")).toBeNull();
    });

    it("inserts nothing when applying an empty canvas", async () => {
      const { destroy, exportScene } = fakeScene({ hasElements: false });
      const { target, root } = await openEditor();
      target.querySelector('button[title="Dibujar un diagrama"]').click();
      const dialog = await waitFor(() => target.querySelector('.scene[role="dialog"]'), "scene dialog");
      const apply = button(dialog, "Aplicar");
      await waitFor(() => !apply.disabled, "scene ready");
      apply.click();
      await waitFor(() => destroy.mock.calls.length === 1, "scene destroyed");
      expect(exportScene).not.toHaveBeenCalled();
      expect(root.querySelector(".nchip")).toBeNull();
    });

    it("inserts the chip at the end of the note when there was no caret", async () => {
      fakeScene();
      const host = createMemoryHost({ file: fixtureFile("v3-text") });
      const { target } = mountEditor(host);
      const root = await waitFor(() => target.querySelector(".doc"), "editor");
      await waitFor(() => root.querySelector("p"), "paragraph");
      window.getSelection().removeAllRanges();
      root.blur?.();
      target.querySelector('button[title="Dibujar un diagrama"]').click();
      const dialog = await waitFor(() => target.querySelector('.scene[role="dialog"]'), "scene dialog");
      const apply = button(dialog, "Aplicar");
      await waitFor(() => !apply.disabled, "scene ready");
      apply.click();
      const chip = await waitFor(() => root.querySelector(".nchip"), "diagram chip");
      expect(root.lastElementChild.contains(chip)).toBe(true);
      target.querySelector('button[title="Deshacer (Ctrl+Z)"]').click();
      await waitFor(() => !root.querySelector(".nchip"), "chip undone");
    });

    it("keeps the dialog open and notices when the document changed before applying", async () => {
      fakeScene();
      const host = createMemoryHost({
        file: fixtureFile("v3-text"),
        features: { history: true },
        history: jumpHistory(),
      });
      const { target } = mountEditor(host);
      const doc = await waitFor(() => target.querySelector(".doc"), "editor");
      const paragraph = await waitFor(() => doc.querySelector("p"), "paragraph");
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      range.collapse(false);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      target.querySelector('button[title="Dibujar un diagrama"]').click();
      const dialog = await waitFor(() => target.querySelector('.scene[role="dialog"]'), "scene dialog");
      target.querySelector('button[title="Checkpoints guardados en la nota"]').click();
      const panel = await waitFor(() => target.querySelector(".popover.history"), "history panel");
      panel.querySelector("button").click();
      await waitFor(() => target.querySelector(".doc").textContent.includes("Restaurada"), "jumped document");
      const apply = button(dialog, "Aplicar");
      await waitFor(() => !apply.disabled, "scene ready");
      apply.click();
      await waitFor(() => host.calls.notices.includes("No se pudo insertar el diagrama"), "insert notice");
      expect(target.querySelector('.scene[role="dialog"]')).toBeTruthy();
      expect(target.querySelector(".doc .nchip")).toBeNull();
    });

    const SCENE_V2 = { ...EXPORTED, scene: EXPORTED.scene.replace('"elements":[]', '"elements":[{"id":"nuevo"}]'), width: 300 };
    const click = (chip) => chip.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 1 }));
    const readScene = async (host, name) => {
      const saved = await coreOpen(host.calls.saves.at(-1).bytes);
      const { index } = saved.assets.find((asset) => asset.name === name);
      return new TextDecoder().decode(await assetBytes(host.calls.saves.at(-1).bytes, index));
    };

    // happy-dom keeps a closed dialog in the tree, so an open one is told apart by its mounted scene.
    async function openedScene(target) {
      await waitFor(() => excalidrawRender.mountScene.mock.calls.length === 1, "mounted scene");
      const dialog = [...target.querySelectorAll('.scene[role="dialog"]')].at(-1);
      await waitFor(() => !button(dialog, "Aplicar").disabled, "scene ready");
      return dialog;
    }

    /** Inserts a diagram and saves it, so the next click edits an existing one. */
    async function withDiagram(options, exported = EXPORTED) {
      const { destroy, exportScene } = fakeScene();
      exportScene.mockResolvedValue(exported);
      const opened = await openEditor(options);
      opened.target.querySelector('button[title="Dibujar un diagrama"]').click();
      const dialog = await waitFor(() => opened.target.querySelector('.scene[role="dialog"]'), "scene dialog");
      await waitFor(() => !button(dialog, "Aplicar").disabled, "scene ready");
      button(dialog, "Aplicar").click();
      const chip = await waitFor(() => opened.root.querySelector(".nchip"), "diagram chip");
      await waitFor(() => destroy.mock.calls.length === 1, "closed scene");
      await opened.component.saveNow();
      excalidrawRender.mountScene.mockClear();
      return { ...opened, chip };
    }

    it("edits a saved scene with one click and keeps what it does not know", async () => {
      const { host, target, root, component, chip } = await withDiagram();
      const { nodeId, staged } = chip.dataset;
      chip.dataset.caption = "Mi pie";
      chip.dataset.extra = JSON.stringify({ ...JSON.parse(chip.dataset.extra), future: { a: 1 }, diagram: { kind: "excalidraw", version: 1, later: 2 } });
      chip.dataset.files = JSON.stringify([...JSON.parse(chip.dataset.files), { archivePath: "assets/extra.bin", assetName: "extra.bin", stagedName: "stage-x", stagedSize: 1, role: "other" }]);
      const { exportScene } = fakeScene();
      exportScene.mockResolvedValue(SCENE_V2);
      click(chip);
      const dialog = await openedScene(target);
      expect(excalidrawRender.mountScene.mock.calls[0][1].scene).toEqual(JSON.parse(EXPORTED.scene));
      excalidrawRender.mountScene.mock.calls[0][1].onDirty?.(true);
      button(dialog, "Aplicar").click();
      await waitFor(() => root.querySelector(".nchip").dataset.staged !== staged, "new drawing");
      const edited = root.querySelector(".nchip").dataset;
      expect([edited.nodeId, edited.caption, edited.w]).toEqual([nodeId, "Mi pie", "300"]);
      expect(JSON.parse(edited.extra)).toEqual({ future: { a: 1 }, diagram: { kind: "excalidraw", version: 1, later: 2 } });
      const files = JSON.parse(edited.files);
      expect(files.map(({ role }) => role).sort()).toEqual(["other", "source"]);
      target.querySelector('button[title="Deshacer (Ctrl+Z)"]').click();
      await waitFor(() => root.querySelector(".nchip").dataset.staged === staged, "one undo step");
      expect(component.isDisposed()).toBe(false);
      expect(host.calls.notices).toEqual([]);
    });

    it("removes the external images of a stored scene before opening it", async () => {
      const { target, chip } = await withDiagram({}, {
        ...EXPORTED,
        scene: JSON.stringify({ type: "excalidraw", version: 2, appState: {}, elements: [{ id: "a", type: "rectangle" }, { id: "b", type: "image", fileId: "f" }], files: { f: { id: "f", dataURL: "https://example.com/x.png" } } }),
      });
      fakeScene();
      click(chip);
      await openedScene(target);
      const { scene } = excalidrawRender.mountScene.mock.calls.at(-1)[1];
      expect([scene.elements.map(({ id }) => id), scene.files]).toEqual([["a"], {}]);
    });

    it("opens the scene of a note read again from its file and saves the new one", async () => {
      const first = await withDiagram();
      const bytes = first.host.calls.saves.at(-1).bytes;
      const host = createMemoryHost({ file: { bytes, version: "1" } });
      const { target, component } = mountEditor(host);
      const chip = await waitFor(() => target.querySelector(".doc .nchip"), "chip");
      const { exportScene, destroy } = fakeScene();
      exportScene.mockResolvedValue(SCENE_V2);
      click(chip);
      const dialog = await openedScene(target);
      expect(excalidrawRender.mountScene.mock.calls.at(-1)[1].scene).toEqual(JSON.parse(EXPORTED.scene));
      excalidrawRender.mountScene.mock.calls.at(-1)[1].onDirty?.(true);
      button(dialog, "Aplicar").click();
      await waitFor(() => destroy.mock.calls.length === 1, "closed scene");
      await component.saveNow();
      expect(await readScene(host, "01-diagrama.excalidraw")).toBe(SCENE_V2.scene);
    });

    it("keeps the drawing when an existing diagram is applied empty", async () => {
      const { host, target, root, chip } = await withDiagram();
      const { exportScene, destroy } = fakeScene({ hasElements: false });
      click(chip);
      const dialog = await openedScene(target);
      excalidrawRender.mountScene.mock.calls[0][1].onDirty?.(true);
      button(dialog, "Aplicar").click();
      await waitFor(() => host.calls.notices.includes("El diagrama está vacío"), "notice");
      expect(exportScene).not.toHaveBeenCalled();
      expect(destroy).not.toHaveBeenCalled();
      expect(root.querySelector(".nchip")).toBe(chip);
    });

    it.each([
      ["a newer version", { diagram: { kind: "excalidraw", version: 2 } }, null],
      ["another kind", { diagram: { kind: "otro", version: 1 } }, null],
      ["no scene file", null, []],
    ])("only shows a diagram with %s", async (_name, extra, files) => {
      const { target, chip } = await withDiagram();
      if (extra) chip.dataset.extra = JSON.stringify(extra);
      if (files) chip.dataset.files = JSON.stringify(files);
      click(chip);
      const subbar = await waitFor(() => target.querySelector(".subbar"), "subbar");
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(button(subbar, "Editar diagrama")).toBeUndefined();
      expect(excalidrawRender.mountScene).not.toHaveBeenCalled();
    });

    it("reports a scene it cannot read and leaves the note as it was", async () => {
      const { host, target, root, component, chip } = await withDiagram();
      const scene = await host.bytes.stageAsset({ name: "diagrama.excalidraw", blob: new Blob(["{no"]) });
      const [source] = JSON.parse(chip.dataset.files);
      chip.dataset.files = JSON.stringify([{ ...source, stagedName: scene.stagedName }]);
      const before = root.innerHTML;
      click(chip);
      await waitFor(() => host.calls.notices.includes("No se pudo abrir el diagrama"), "notice");
      expect(excalidrawRender.mountScene).not.toHaveBeenCalled();
      expect(root.innerHTML.replace(" selected", "").replace(" in-selection", "")).toBe(before);
      expect(component.isDirty()).toBe(false);
    });

    it("gives each edit its own checkpoint and restores an earlier image with its scene", async () => {
      const history = recordingHistory();
      const { target, root, chip } = await withDiagram({ features: { history: true }, history });
      const id = chip.dataset.nodeId;
      const { exportScene } = fakeScene();
      exportScene.mockResolvedValue(SCENE_V2);
      click(chip);
      const dialog = await openedScene(target);
      excalidrawRender.mountScene.mock.calls[0][1].onDirty(true);
      button(dialog, "Aplicar").click();
      const last = () => history.calls.checkpoint.at(-1);
      await waitFor(() => last().message === "Editar imagen #1", "diagram checkpoint");
      expect(last().trailers).toEqual([{ key: "Asset", value: id }]);
      expect(last().assets.map(({ name }) => name)).toEqual([expect.stringMatching(/diagrama\.svg$/), expect.stringMatching(/diagrama\.excalidraw$/)]);

      button(target.querySelector(".subbar"), "Versiones de esta imagen").click();
      const panel = await waitFor(() => target.querySelector(".popover.history"), "history panel");
      [...panel.querySelectorAll("button[title]")].at(-1).click();
      await waitFor(() => last().message === "Restaurar imagen #1", "restore checkpoint");

      excalidrawRender.mountScene.mockClear();
      const restored = root.querySelector(".nchip");
      expect([restored.dataset.nodeId, restored.dataset.w]).toEqual([id, String(EXPORTED.width)]);
      click(restored);
      await openedScene(target);
      expect(excalidrawRender.mountScene.mock.calls[0][1].scene).toEqual(JSON.parse(EXPORTED.scene));
    });

    it("opens links of the drawing through the host and only when they are safe", async () => {
      const { host, target, chip } = await withDiagram();
      fakeScene();
      click(chip);
      const dialog = await openedScene(target);
      const { onOpenLink } = excalidrawRender.mountScene.mock.calls[0][1];
      for (const url of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "/relativo", "https://example.com/a", "mailto:a@example.com"]) onOpenLink(url);
      expect(host.calls.opened).toEqual(["https://example.com/a", "mailto:a@example.com"]);
      for (const [type, href] of [["click", "https://example.com/b"], ["auxclick", "https://example.com/c"], ["click", "javascript:alert(2)"]]) {
        const link = document.createElement("a");
        link.href = href;
        link.innerHTML = "<span>x</span>";
        dialog.querySelector(".stage").append(link);
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: type === "auxclick" ? 1 : 0 });
        link.firstChild.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
      }
      expect(host.calls.opened.slice(2)).toEqual(["https://example.com/b", "https://example.com/c"]);
    });

    describe("converting a Mermaid diagram", () => {
      const CODE = "flowchart TD\n  A[Hola] --> B";
      const CONVERTED = { type: "excalidraw", version: 2, elements: [{ id: "a", type: "rectangle" }], appState: {}, files: {} };
      const LABEL = "Convertir a Excalidraw";

      async function withMermaid(options) {
        excalidrawRender.sceneFromMermaid.mockReset();
        excalidrawRender.sceneFromMermaid.mockReturnValue(CONVERTED);
        const editor = await openEditor(options);
        const paste = new Event("paste", { bubbles: true, cancelable: true });
        paste.clipboardData = { items: [], files: [], getData: (type) => (type === "text/plain" ? CODE : "") };
        editor.root.dispatchEvent(paste);
        const chip = await waitFor(() => editor.root.querySelector(".nchip"), "Mermaid chip");
        await editor.component.saveNow();
        const select = async (node = chip) => {
          node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 1, button: 2 }));
          return waitFor(() => editor.target.querySelector(".subbar"), "subbar");
        };
        return { ...editor, chip, select };
      }

      it("replaces it in one undo step, without edits, keeping its id and caption", async () => {
        const { exportScene } = fakeScene();
        const { target, root, component, chip, select } = await withMermaid();
        const { nodeId } = chip.dataset;
        const subbar = await select();
        const caption = subbar.querySelector("input");
        caption.value = "Mi flujo";
        caption.dispatchEvent(new Event("input", { bubbles: true }));
        caption.dispatchEvent(new Event("change", { bubbles: true }));
        await component.saveNow();
        const before = { ...root.querySelector(".nchip").dataset };
        button(await select(root.querySelector(".nchip")), LABEL).click();
        const dialog = await openedScene(target);
        expect(excalidrawRender.sceneFromMermaid.mock.calls[0][0].svg).toMatch(/^<svg[^>]*aria-roledescription="flowchart"/);
        expect(excalidrawRender.mountScene.mock.calls[0][1].scene).toEqual(CONVERTED);
        const apply = button(dialog, "Aplicar");
        await waitFor(() => !apply.disabled, "scene ready");
        apply.click();
        await waitFor(() => root.querySelector(".nchip").dataset.staged !== before.staged, "converted chip");
        expect(exportScene).toHaveBeenCalledTimes(1);
        const next = root.querySelector(".nchip").dataset;
        expect([next.nodeId, next.caption]).toEqual([nodeId, "Mi flujo"]);
        expect(JSON.parse(next.extra).diagram).toEqual({ kind: "excalidraw", version: 1 });
        expect(JSON.parse(next.files)).toMatchObject([{ assetName: "diagrama.excalidraw", role: "source" }]);
        expect(button(await select(root.querySelector(".nchip")), LABEL)).toBeUndefined();
        target.querySelector('button[title="Deshacer (Ctrl+Z)"]').click();
        await waitFor(() => root.querySelector(".nchip").dataset.staged === before.staged, "Mermaid again");
        expect(root.querySelector(".nchip").dataset.extra).toBe(before.extra);
      });

      it("leaves it as it was when cancelled, without asking", async () => {
        const { destroy } = fakeScene();
        const { target, root, component, select } = await withMermaid();
        const subbar = await select();
        const before = root.innerHTML;
        button(subbar, LABEL).click();
        button(await openedScene(target), "Cancelar").click();
        await waitFor(() => destroy.mock.calls.length === 1, "scene closed");
        expect(root.innerHTML).toBe(before);
        expect(component.isDirty()).toBe(false);
      });

      it("reports a diagram that cannot be converted and changes nothing", async () => {
        const { host, target, root, select } = await withMermaid();
        excalidrawRender.sceneFromMermaid.mockImplementation(() => { throw new Error("boom"); });
        const subbar = await select();
        const before = root.innerHTML;
        button(subbar, LABEL).click();
        await waitFor(() => host.calls.notices.includes("No se pudo convertir el diagrama"), "notice");
        expect(target.querySelector(".scene")).toBeNull();
        expect(root.innerHTML).toBe(before);
      });
    });

    it("saves a drawing again when only its look changes", async () => {
      const { exportScene } = fakeScene();
      const { target, root } = await openEditor();
      target.querySelector('button[title="Dibujar un diagrama"]').click();
      const dialog = await openedScene(target);
      const select = dialog.querySelector("select");
      expect(select.value).toBe("light");
      button(dialog, "Aplicar").click();
      const chip = await waitFor(() => root.querySelector(".nchip"), "chip");
      chip.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 1, button: 2 }));
      excalidrawRender.mountScene.mockClear();
      button(await waitFor(() => target.querySelector(".subbar"), "subbar"), "Editar diagrama").click();
      const again = await openedScene(target);
      const look = again.querySelector("select");
      look.value = "dark";
      look.dispatchEvent(new Event("change", { bubbles: true }));
      flushSync();
      button(again, "Aplicar").click();
      await waitFor(() => exportScene.mock.calls.length === 2, "second export");
      expect(exportScene.mock.calls).toEqual([["light"], ["dark"]]);
    });

    describe("inserting Mermaid in the drawing", () => {
      async function openInsert(insertMermaid) {
        const scene = fakeScene();
        const mountedScene = await excalidrawRender.mountScene();
        excalidrawRender.mountScene.mockReset();
        excalidrawRender.mountScene.mockResolvedValue({ ...mountedScene, insertMermaid });
        const editor = await openEditor();
        editor.target.querySelector('button[title="Dibujar un diagrama"]').click();
        const dialog = await openedScene(editor.target);
        await waitFor(() => !button(dialog, "Insertar Mermaid").disabled, "scene ready");
        button(dialog, "Insertar Mermaid").click();
        const code = await waitFor(() => editor.target.querySelector('[aria-label="Insertar Mermaid"]'), "code dialog");
        const type = (value) => {
          const input = code.querySelector("textarea");
          input.value = value;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          flushSync();
        };
        return { ...editor, ...scene, code, type };
      }

      it("adds the shapes and returns to the drawing", async () => {
        const insertMermaid = vi.fn();
        const { target, root, code, type, destroy } = await openInsert(insertMermaid);
        expect(button(code, "Insertar").disabled).toBe(true);
        expect(code.querySelector(".error")).toBeNull();
        type("flowchart TD\n  A[Hola] --> B");
        button(code, "Insertar").click();
        await waitFor(() => insertMermaid.mock.calls.length === 1, "inserted");
        expect(insertMermaid.mock.calls[0][0].svg).toMatch(/^<svg/);
        expect(destroy).not.toHaveBeenCalled();
        expect(root.querySelector(".nchip")).toBeNull();
      });

      it("counts the code being written as unsaved work until it is discarded", async () => {
        const { target, component, code, type } = await openInsert(vi.fn());
        expect(component.isDirty()).toBe(false);
        type("flowchart TD");
        expect(component.isDirty()).toBe(true);
        button(code, "Cancelar").click();
        const question = await waitFor(() => target.querySelector('[role="alertdialog"]'), "question");
        question.querySelector(".action").click();
        await waitFor(() => !component.isDirty(), "clean drawing");
      });

      it("does not leave with Escape while the shapes are being added", async () => {
        let finish;
        const { target, code, type } = await openInsert(vi.fn(() => new Promise((resolve) => { finish = resolve; })));
        type("flowchart TD\n  A --> B");
        button(code, "Insertar").click();
        await waitFor(() => finish, "insertion");
        code.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await tick();
        expect(target.querySelector('[role="alertdialog"]')).toBeNull();
        finish();
      });

      it("keeps the code when it cannot be converted and asks before discarding it", async () => {
        const { target, code, type } = await openInsert(vi.fn(() => { throw new Error("boom"); }));
        type("flowchart TD\n  A --> B");
        button(code, "Insertar").click();
        await waitFor(() => code.textContent.includes("No se pudo convertir el diagrama"), "failure");
        expect(code.querySelector("textarea").value).toContain("A --> B");
        button(code, "Cancelar").click();
        await waitFor(() => target.textContent.includes("¿Descartar los cambios del diagrama?"), "question");
      });
    });

    describe("importing a file", () => {
      const STORED = JSON.stringify({ type: "excalidraw", version: 2, elements: [{ id: "a", type: "rectangle", link: "javascript:alert(1)" }], appState: {}, files: {} });
      const fileOf = (name, body, type = "") => new File([body], name, { type });
      const png = () => fileOf("foto.png", Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "image/png");
      const assets = (root) => [...root.querySelectorAll(".nchip")].map((chip) => chip.dataset.asset);

      beforeEach(() => {
        excalidrawRender.exportStoredScene.mockReset();
        excalidrawRender.exportStoredScene.mockImplementation(async (scene) => ({ ...EXPORTED, scene: JSON.stringify(scene) }));
      });

      it("inserts it as an editable diagram next to images, in order and in one undo step", async () => {
        const { host, target, root, component } = await openEditor();
        const before = root.innerHTML;
        await component.insertFiles([png(), fileOf("plano.excalidraw", STORED), png()]);
        await waitFor(() => root.querySelectorAll(".nchip").length === 3, "chips");
        expect(assets(root)).toEqual(["foto.png", "plano.svg", "foto.png"]);
        const chip = root.querySelectorAll(".nchip")[1];
        expect(JSON.parse(chip.dataset.extra).diagram).toEqual({ kind: "excalidraw", version: 1 });
        expect(JSON.parse(chip.dataset.files)).toMatchObject([{ assetName: "plano.excalidraw", role: "source" }]);
        expect(excalidrawRender.exportStoredScene.mock.calls[0][0].elements[0].link).toBeNull();
        expect(excalidrawRender.mountScene).not.toHaveBeenCalled();

        await component.saveNow();
        const saved = await coreOpen(host.calls.saves.at(-1).bytes);
        const { index } = saved.assets.find(({ name }) => name.endsWith("plano.excalidraw"));
        expect(JSON.parse(new TextDecoder().decode(await assetBytes(host.calls.saves.at(-1).bytes, index))).elements[0].link).toBeNull();

        fakeScene();
        click(root.querySelectorAll(".nchip")[1]);
        const dialog = await openedScene(target);
        expect(excalidrawRender.mountScene.mock.calls[0][1].scene.elements[0].id).toBe("a");
        button(dialog, "Cancelar").click();
        await tick();
        target.querySelector('button[title^="Deshacer"]').click();
        await tick();
        expect(root.innerHTML).toBe(before);
      });

      it("reports a file it cannot read and still inserts the others", async () => {
        const { host, root, component } = await openEditor();
        await component.insertFiles([fileOf("roto.excalidraw", "{no"), png()]);
        await waitFor(() => root.querySelectorAll(".nchip").length === 1, "image chip");
        expect(assets(root)).toEqual(["foto.png"]);
        expect(host.calls.notices).toContain("roto.excalidraw: no es un dibujo de Excalidraw que se pueda abrir");
        expect(excalidrawRender.exportStoredScene).not.toHaveBeenCalled();
      });

      it("reports a scene Excalidraw cannot draw and inserts nothing", async () => {
        excalidrawRender.exportStoredScene.mockRejectedValue(new Error("boom"));
        const { host, root, component } = await openEditor();
        await component.insertFiles([fileOf("plano.excalidraw", STORED)]);
        await waitFor(() => host.calls.notices.length === 1, "notice");
        expect(host.calls.notices).toEqual(["plano.excalidraw: no es un dibujo de Excalidraw que se pueda abrir"]);
        expect(root.querySelector(".nchip")).toBeNull();
        expect(component.isDirty()).toBe(false);
      });

      it("takes it when pasted or dropped, although the browser gives it no type", async () => {
        const { root } = await openEditor();
        const files = [fileOf("plano.excalidraw", STORED)];
        const paste = new Event("paste", { bubbles: true, cancelable: true });
        paste.clipboardData = { items: [{ kind: "file", type: "", getAsFile: () => files[0] }], files, getData: () => "" };
        root.dispatchEvent(paste);
        await waitFor(() => root.querySelectorAll(".nchip").length === 1, "pasted chip");
        const drop = new Event("drop", { bubbles: true, cancelable: true });
        drop.dataTransfer = { files, getData: () => "" };
        root.dispatchEvent(drop);
        await waitFor(() => root.querySelectorAll(".nchip").length === 2, "dropped chip");
        expect(assets(root)).toEqual(["plano.svg", "plano.svg"]);
      });

      it("offers it in the file picker and warns once about its size", async () => {
        const { host, target, root } = await openEditor({ features: { nativeConfirm: true }, confirmResult: false });
        const filters = [];
        host.bytes.pickFile = async (options) => {
          filters.push(...options.filters);
          return [{ name: "grande.excalidraw", blob: fileOf("grande.excalidraw", STORED) }];
        };
        excalidrawRender.exportStoredScene.mockImplementation(async (scene) => ({ ...EXPORTED, svg: EXPORTED.svg + " ".repeat(11 * 1024 * 1024), scene: JSON.stringify(scene) }));
        const confirms = host.calls.confirms.length;
        target.querySelector('.toolbar button[title="Insertar imagen (también pegar o arrastrar)"]').click();
        await waitFor(() => host.calls.confirms.length > confirms, "size warning");
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(host.calls.confirms.length).toBe(confirms + 1);
        expect(filters[0].extensions).toContain("excalidraw");
        expect(filters.find(({ name }) => name === "Dibujos de Excalidraw").extensions).toEqual(["excalidraw"]);
        expect(root.querySelector(".nchip")).toBeNull();
      });
    });

    describe("closing without applying", () => {
      const alertDialog = (target) => target.querySelector('[role="alertdialog"]');
      const markDirty = (value) => excalidrawRender.mountScene.mock.calls[0][1].onDirty(value);

      async function reopened() {
        const opened = await withDiagram();
        const scene = fakeScene();
        click(opened.chip);
        const dialog = await openedScene(opened.target);
        return { ...opened, ...scene, dialog };
      }

      it("asks before discarding changes and counts them as unsaved", async () => {
        const { target, root, component, chip, dialog, destroy } = await reopened();
        const before = root.querySelector(".nchip").outerHTML;
        expect(component.isDirty()).toBe(false);
        markDirty(true);
        expect(component.isDirty()).toBe(true);
        button(dialog, "Cancelar").click();
        const question = await waitFor(() => alertDialog(target), "question");
        expect(question.textContent).toContain("¿Descartar los cambios del diagrama?");
        button(question, "Seguir editando").click();
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(destroy).not.toHaveBeenCalled();
        expect(component.isDirty()).toBe(true);
        button(dialog, "Cancelar").click();
        await waitFor(() => button(alertDialog(target) ?? target, "Descartar"), "second question");
        button(alertDialog(target), "Descartar").click();
        await waitFor(() => destroy.mock.calls.length === 1, "closed scene");
        expect(component.isDirty()).toBe(false);
        expect(root.querySelector(".nchip")).toBe(chip);
        expect(chip.outerHTML).toBe(before);
      });

      it("closes at once when nothing changed or the change was undone", async () => {
        const { target, component, dialog, destroy } = await reopened();
        markDirty(true);
        markDirty(false);
        button(dialog, "Cancelar").click();
        await waitFor(() => destroy.mock.calls.length === 1, "closed scene");
        expect(alertDialog(target)).toBeNull();
        expect(component.isDirty()).toBe(false);
      });

      it("leaves the chip alone when an unchanged diagram is applied", async () => {
        const { root, component, chip, dialog, destroy, exportScene } = await reopened();
        button(dialog, "Aplicar").click();
        await waitFor(() => destroy.mock.calls.length === 1, "closed scene");
        expect(exportScene).not.toHaveBeenCalled();
        expect(root.querySelector(".nchip")).toBe(chip);
        expect(component.isDirty()).toBe(false);
      });

      it("leaves Escape and Ctrl+Enter to the drawing, applies with Ctrl+S and keeps keys from the note", async () => {
        const { target, dialog, destroy, exportScene } = await reopened();
        markDirty(true);
        const outside = vi.fn();
        target.addEventListener("keydown", outside);
        const press = (key, init = {}) => {
          const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
          dialog.querySelector(".stage").dispatchEvent(event);
          return event;
        };
        expect(press("Escape").defaultPrevented).toBe(false);
        expect(press("Enter", { ctrlKey: true }).defaultPrevented).toBe(false);
        press("z", { ctrlKey: true });
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(alertDialog(target)).toBeNull();
        expect(destroy).not.toHaveBeenCalled();
        expect(exportScene).not.toHaveBeenCalled();
        expect(press("s", { ctrlKey: true }).defaultPrevented).toBe(true);
        await waitFor(() => destroy.mock.calls.length === 1, "applied scene");
        expect(exportScene).toHaveBeenCalledTimes(1);
        expect(outside).not.toHaveBeenCalled();
      });
    });
  });

  describe("annotate image", () => {
    const button = (node, label) => [...node.querySelectorAll("button")].find((b) => b.textContent.trim() === label || b.getAttribute("aria-label") === label || b.title.startsWith(`${label} (`));
    const pointer = (node, type, clientX, clientY) => node.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX, clientY }));

    let pixel;

    function fakeCanvas() {
      pixel = [18, 52, 86, 255];
      vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(function load() { queueMicrotask(() => this.onload?.()); });
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(new Proxy({ fillStyle: "#ff0000", getImageData: () => ({ data: pixel }) }, { get: (o, k) => o[k] ?? (() => ({ width: 10 })), set: () => true }));
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((resolve, type) => resolve(new Blob(["flat"], { type })));
      vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 640, height: 400 });
      HTMLCanvasElement.prototype.setPointerCapture ??= () => {};
    }

    async function openAnnotator(options = {}) {
      fakeCanvas();
      const host = createMemoryHost({ file: fixtureFile("v3-text"), ...options });
      host.queuePick([{ name: "foto.jpg", bytes: new Uint8Array([1, 2, 3]) }]);
      const dirty = [];
      const { target, component } = mountEditor(host, { onDirtyChange: (value) => dirty.push(value) });
      await waitFor(() => target.querySelector(".doc"), "editor");
      target.querySelector('button[title="Insertar imagen (también pegar o arrastrar)"]').click();
      const chip = await waitFor(() => target.querySelector(".doc .nchip"), "chip");
      await component.saveNow();
      chip.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 1 }));
      button(await waitFor(() => target.querySelector(".subbar"), "subbar"), "Anotar").click();
      const annotator = await waitFor(() => target.querySelector(".annotator"), "annotator");
      const draw = () => {
        const canvas = annotator.querySelector("canvas");
        pointer(canvas, "pointerdown", 10, 10);
        pointer(canvas, "pointermove", 90, 60);
        pointer(canvas, "pointerup", 90, 60);
      };
      return { host, target, component, annotator, draw, dirty, chip };
    }
    afterEach(() => vi.restoreAllMocks());

    it.each([["Abrir", ".player"], ["Anotar", ".annotator"]])("runs «%s» from the preview without selecting the chip first", async (label, opened) => {
      fakeCanvas();
      const host = createMemoryHost({ file: fixtureFile("v3-text") });
      host.queuePick([{ name: "foto.png", bytes: new Uint8Array([1, 2, 3]) }]);
      const { target } = mountEditor(host);
      await waitFor(() => target.querySelector(".doc"), "editor");
      target.querySelector('button[title="Insertar imagen (también pegar o arrastrar)"]').click();
      const chip = await waitFor(() => target.querySelector(".doc .nchip"), "chip");
      vi.spyOn(chip, "matches").mockReturnValue(true);
      chip.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      const preview = await waitFor(() => target.querySelector(".preview"), "preview");
      expect([...preview.querySelectorAll("button")].map((b) => b.title)).toEqual(["Abrir", "Anotar"]);
      preview.querySelector(`button[aria-label="${label}"]`).click();
      await waitFor(() => target.querySelector(opened), opened);
      expect(target.querySelector(".subbar")).toBeNull();
    });

    it("replaces the chip image in one undoable step", async () => {
      const { target, annotator, draw, chip } = await openAnnotator();
      draw();
      await tick();
      button(annotator, "Aplicar").click();
      // happy-dom never detaches a component that is alone in an {#if}, so closing is checked by its effects.
      await waitFor(() => target.querySelector(".doc .nchip").dataset.asset === "foto.png", "annotated chip");
      const next = target.querySelector(".doc .nchip");
      expect(next.dataset.nodeId).toBe(chip.dataset.nodeId);
      expect(next.dataset.asset).toBe("foto.png");
      expect(JSON.parse(next.dataset.files)).toMatchObject([{ assetName: "foto.jpg", role: "original" }]);
      expect(JSON.parse(next.dataset.extra).annotation.layers).toMatchObject([{ type: "arrow", x1: 10, y1: 10, x2: 90, y2: 60 }]);
      target.querySelector('button[title="Deshacer (Ctrl+Z)"]').click();
      await waitFor(() => target.querySelector(".doc .nchip").dataset.asset === "foto.jpg", "restored image");
    });

    it("fits the image again when the drawing area changes without a window resize", async () => {
      const observed = [];
      vi.stubGlobal("ResizeObserver", class { constructor(run) { this.run = run; } observe(node) { observed.push([node, this.run]); } disconnect() {} });
      try {
        const { annotator } = await openAnnotator();
        const [stage, refit] = observed.find(([node]) => node.classList.contains("stage"));
        Object.defineProperties(stage, { clientWidth: { value: 320 }, clientHeight: { value: 1000 } });
        refit();
        expect(annotator.querySelector("canvas").style.width).toBe("320px");
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("writes, reopens and cancels text without closing the annotator", async () => {
      const { target, annotator, component } = await openAnnotator();
      const canvas = annotator.querySelector("canvas");
      const area = () => waitFor(() => annotator.querySelector("textarea"), "text input");
      const key = (node, name, options = {}) => node.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options }));
      const type = (node, value) => { node.value = value; node.dispatchEvent(new Event("input", { bubbles: true })); };
      button(annotator, "Texto").click();
      pointer(canvas, "pointerdown", 50, 50);
      type(await area(), "borrador");
      expect(component.isDirty()).toBe(true);
      key(await area(), "Escape");
      await waitFor(() => !annotator.querySelector("textarea"), "cancelled text");
      expect([component.isDirty(), Boolean(target.querySelector(".annotator"))]).toEqual([false, true]);
      pointer(canvas, "pointerdown", 50, 50);
      type(await area(), "hola");
      key(await area(), "Enter", { shiftKey: true });
      key(await area(), "Enter", { isComposing: true });
      expect((await area()).value).toBe("hola");
      key(await area(), "s", { ctrlKey: true });
      const chip = await waitFor(() => target.querySelector('.doc .nchip[data-asset="foto.png"]'), "annotated chip");
      expect(JSON.parse(chip.dataset.extra).annotation.layers).toMatchObject([{ type: "text", x: 50, text: "hola" }]);
    });

    describe("tools and colors", () => {
      const key = (node, name, options = {}) => {
        const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options });
        node.dispatchEvent(event);
        return event;
      };
      const type = (node, value) => { node.value = value; node.dispatchEvent(new Event("input", { bubbles: true })); };
      const pressed = (annotator) => [...annotator.querySelectorAll('.tools button[aria-pressed="true"]')].map((b) => b.title);
      const hexInput = (annotator) => annotator.querySelector('input[aria-label="Color en hexadecimal"]');
      const appliedLayers = async (target, annotator) => {
        button(annotator, "Aplicar").click();
        const chip = await waitFor(() => target.querySelector('.doc .nchip[data-asset="foto.png"]'), "annotated chip");
        return JSON.parse(chip.dataset.extra).annotation.layers;
      };

      it("shows icons named with their key", async () => {
        const { annotator } = await openAnnotator();
        const names = ["Flecha (A)", "Rectángulo (R)", "Lápiz (P)", "Texto (T)", "Numerar (N)", "Pixelar (X)", "Recortar (C)", "Agregar espacio (S)", "Borrar trazo (E)", "Cuentagotas (I)", "Fino", "Medio", "Grueso"];
        for (const name of names) {
          const tool = annotator.querySelector(`.tools button[title="${name}"]`);
          expect(tool?.getAttribute("aria-label"), name).toBe(name);
          expect(tool.textContent.trim(), name).toBe("");
          expect(tool.children.length, name).toBeGreaterThan(0);
        }
      });

      it("chooses a tool with its key, but not while writing", async () => {
        const { target, annotator } = await openAnnotator();
        expect(pressed(annotator)).toContain("Flecha (A)");
        expect(key(annotator, "r").defaultPrevented).toBe(true);
        await tick();
        expect(pressed(annotator)).toContain("Rectángulo (R)");
        key(annotator, "a", { ctrlKey: true });
        await tick();
        expect(pressed(annotator)).toContain("Rectángulo (R)");
        const input = hexInput(annotator);
        input.focus();
        expect(key(input, "e").defaultPrevented).toBe(false);
        key(annotator, "t");
        await tick();
        pointer(annotator.querySelector("canvas"), "pointerdown", 50, 50);
        const area = await waitFor(() => annotator.querySelector("textarea"), "text input");
        key(area, "p");
        type(area, "p");
        key(area, "Enter");
        await tick();
        expect(pressed(annotator)).toContain("Texto (T)");
        expect(await appliedLayers(target, annotator)).toMatchObject([{ type: "text", text: "p" }]);
      });

      it("keeps the tool while a stroke is being drawn", async () => {
        const { annotator } = await openAnnotator();
        pointer(annotator.querySelector("canvas"), "pointerdown", 10, 10);
        key(annotator, "x");
        await tick();
        expect(pressed(annotator)).toContain("Flecha (A)");
      });

      it("draws with a color written in hexadecimal", async () => {
        const { target, annotator, draw } = await openAnnotator();
        const input = hexInput(annotator);
        expect(input.value).toBe("#ff0000");
        input.focus();
        type(input, "12AB");
        input.dispatchEvent(new Event("blur"));
        await tick();
        expect(input.value).toBe("#ff0000");
        type(input, "12ABEF");
        expect(key(input, "Enter").defaultPrevented).toBe(true);
        await tick();
        expect(input.value).toBe("#12abef");
        expect(annotator.querySelector('input[type="color"]').value).toBe("#12abef");
        draw();
        await tick();
        expect(await appliedLayers(target, annotator)).toMatchObject([{ type: "arrow", color: "#12abef" }]);
      });

      it("leaves the color field with Escape without closing the annotator", async () => {
        const { target, annotator, component } = await openAnnotator();
        const input = hexInput(annotator);
        input.focus();
        type(input, "#00");
        key(input, "Escape");
        await tick();
        expect(input.value).toBe("#ff0000");
        expect(document.activeElement).toBe(annotator);
        expect([component.isDirty(), Boolean(target.querySelector(".annotator"))]).toEqual([false, true]);
      });

      it("draws with a color from the color chooser", async () => {
        const { target, annotator, draw } = await openAnnotator();
        type(annotator.querySelector('input[type="color"][title="Elegir color"]'), "#0a0b0c");
        await tick();
        expect(hexInput(annotator).value).toBe("#0a0b0c");
        draw();
        await tick();
        expect(await appliedLayers(target, annotator)).toMatchObject([{ color: "#0a0b0c" }]);
      });

      it("takes the color of a point and goes back to the tool in use", async () => {
        const { target, annotator, draw, component } = await openAnnotator();
        const canvas = annotator.querySelector("canvas");
        key(annotator, "r");
        key(annotator, "i");
        await tick();
        expect(pressed(annotator)).toContain("Cuentagotas (I)");
        pixel = [1, 2, 3, 0];
        pointer(canvas, "pointerdown", 20, 20);
        await tick();
        expect(hexInput(annotator).value).toBe("#ff0000");
        expect(pressed(annotator)).toContain("Cuentagotas (I)");
        pixel = [18, 52, 86, 255];
        pointer(canvas, "pointerdown", 20, 20);
        await tick();
        expect(pressed(annotator)).toContain("Rectángulo (R)");
        expect(hexInput(annotator).value).toBe("#123456");
        expect(component.isDirty()).toBe(false);
        draw();
        await tick();
        expect(await appliedLayers(target, annotator)).toMatchObject([{ type: "rect", color: "#123456" }]);
      });

      it("leaves the eyedropper with Escape without closing the annotator", async () => {
        const { annotator } = await openAnnotator();
        key(annotator, "i");
        key(annotator, "i");
        key(annotator, "Escape");
        await tick();
        expect(pressed(annotator)).toContain("Flecha (A)");
      });
    });

    const KEPT = "Quien reciba la nota puede recuperar lo pixelado o recortado";

    it.each([[false, 0], [true, 1]])("asks before discarding the original and mentions checkpoints only if there are any (%s)", async (history, mentions) => {
      const { target, annotator, draw } = await openAnnotator(history ? { features: { history: true }, history: createFakeHistory() } : {});
      expect(button(annotator, "Aplicar sin vuelta atrás")).toBeUndefined();
      button(annotator, "Pixelar").click();
      await tick();
      draw();
      await tick();
      const ask = async () => {
        button(annotator, "Aplicar sin vuelta atrás").click();
        return waitFor(() => target.querySelector('[role="alertdialog"]'), "confirmation");
      };
      const dialog = await ask();
      expect(dialog.textContent.match(/checkpoints anteriores/g) ?? []).toHaveLength(mentions);
      button(dialog, "Seguir anotando").click();
      await waitFor(() => !target.querySelector('[role="alertdialog"]') && !button(annotator, "Aplicar").disabled, "resumed annotator");
      const before = target.querySelector(".doc .nchip").dataset.staged;
      button(await ask(), "Reemplazar").click();
      const chip = await waitFor(() => target.querySelector(`.doc .nchip:not([data-staged="${before}"])`), "replaced image");
      expect([chip.dataset.asset, chip.dataset.files, chip.dataset.extra]).toEqual(["foto.jpg", undefined, undefined]);
    });

    it("mentions the checkpoints of a history that could not be read", async () => {
      const history = createFakeHistory();
      const fail = async () => { throw new Error("historial ilegible"); };
      Object.assign(history, { status: fail, checkpoint: fail });
      const { target, annotator, draw } = await openAnnotator({ file: fixtureFile("v3-history"), features: { history: true }, history });
      button(annotator, "Pixelar").click();
      await tick();
      draw();
      await tick();
      button(annotator, "Aplicar sin vuelta atrás").click();
      const dialog = await waitFor(() => target.querySelector('[role="alertdialog"]'), "confirmation");
      expect(dialog.textContent).toContain("checkpoints anteriores");
    });

    it("keeps the original without asking, says so, and can still discard it after reopening", async () => {
      const { target, annotator, draw } = await openAnnotator();
      expect(annotator.textContent).not.toContain(KEPT);
      button(annotator, "Pixelar").click();
      await tick();
      draw();
      await tick();
      expect(annotator.textContent).toContain(KEPT);
      const before = target.querySelector(".doc .nchip").dataset.staged;
      button(annotator, "Aplicar").click();
      const chip = await waitFor(() => target.querySelector(`.doc .nchip:not([data-staged="${before}"])`), "edited image");
      expect(target.querySelector('[role="alertdialog"]')).toBeNull();
      expect(JSON.parse(chip.dataset.files)).toMatchObject([{ assetName: "foto.jpg", role: "original" }]);
      expect(JSON.parse(chip.dataset.extra).annotation).toMatchObject({ version: 2, layers: [], edits: [{ type: "pixelate" }] });

      chip.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 1 }));
      button(await waitFor(() => target.querySelector(".subbar"), "subbar"), "Anotar").click();
      // The closed annotator can stay in happy-dom, so the new one is the last.
      const again = await waitFor(() => [...target.querySelectorAll(".annotator")].filter((node) => node !== annotator).at(-1), "reopened annotator");
      expect(again.textContent).toContain(KEPT);
      button(again, "Aplicar sin vuelta atrás").click();
      button(await waitFor(() => target.querySelector('[role="alertdialog"]'), "confirmation"), "Reemplazar").click();
      const { staged } = chip.dataset;
      const bare = await waitFor(() => target.querySelector(`.doc .nchip:not([data-staged="${staged}"])`), "replaced image");
      expect([bare.dataset.files, bare.dataset.extra]).toEqual([undefined, undefined]);
    });

    it("does not warn about added space, which hides nothing", async () => {
      const { annotator } = await openAnnotator();
      button(annotator, "Agregar espacio").click();
      await tick();
      annotator.querySelector('.side[title="Agregar espacio a la izquierda"]').click();
      await tick();
      expect(annotator.textContent).not.toContain(KEPT);
      expect(button(annotator, "Aplicar sin vuelta atrás")).toBeUndefined();
    });

    describe("edits saved with the image", () => {
      const layer = { type: "rect", x: 10, y: 10, w: 5, h: 5, width: 2, color: "#ff0000" };
      const crop = { type: "crop", x: 2, y: 3, w: 100, h: 80 };
      const pixelate = { type: "pixelate", x: 0, y: 0, w: 20, h: 20, block: 8 };

      function openSaved(props) {
        fakeCanvas();
        vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640);
        vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
        const target = document.createElement("div");
        document.body.append(target);
        const applied = vi.fn();
        const component = mount(Annotator, { target, props: { image: document.createElement("img"), width: 400, height: 300, layers: [layer], edits: [pixelate, crop], t, onApply: applied, onCancel() {}, ...props } });
        mounted.push({ component, target });
        flushSync();
        const click = (label) => { button(target, label).click(); flushSync(); };
        const result = () => { click("Aplicar"); return applied.mock.calls.at(-1).slice(0, 2); };
        return { target, click, result };
      }

      it("opens with them applied and unchanged", () => {
        const { target, result } = openSaved();
        const { width, height } = target.querySelector("canvas").style;
        expect(parseFloat(width) / parseFloat(height)).toBeCloseTo(100 / 80);
        expect(result()).toEqual([{ layers: [layer], edits: [pixelate, crop] }, false]);
      });

      it("removes the last one and can undo it", () => {
        const { target, click, result } = openSaved();
        click("Quitar la última edición");
        expect(result()).toEqual([{ layers: [{ ...layer, x: 12, y: 13 }], edits: [pixelate] }, true]);
        click("Quitar la última edición");
        expect(button(target, "Quitar la última edición").disabled).toBe(true);
        click("Deshacer");
        click("Deshacer");
        expect(result()).toEqual([{ layers: [layer], edits: [pixelate, crop] }, false]);
      });

      it("goes back to the original and can undo it", () => {
        const { target, click, result } = openSaved();
        click("Volver al original");
        expect(result()).toEqual([{ layers: [], edits: [] }, true]);
        expect(button(target, "Volver al original").disabled).toBe(true);
        click("Deshacer");
        expect(result()).toEqual([{ layers: [layer], edits: [pixelate, crop] }, false]);
      });

      it("adds no edit beyond the ones a note can keep", () => {
        const { target, click, result } = openSaved({ edits: Array(200).fill(pixelate) });
        click("Pixelar");
        const canvas = target.querySelector("canvas");
        pointer(canvas, "pointerdown", 10, 10);
        pointer(canvas, "pointerup", 90, 60);
        flushSync();
        expect(result()[0].edits).toHaveLength(200);
      });
    });

    describe("sides that add space", () => {
      async function openExpand(layers = []) {
        fakeCanvas();
        HTMLButtonElement.prototype.setPointerCapture ??= () => {};
        const target = document.createElement("div");
        document.body.append(target);
        const applied = vi.fn();
        const component = mount(Annotator, { target, props: { image: document.createElement("img"), width: 400, height: 300, layers, t, onApply: applied, onCancel() {} } });
        mounted.push({ component, target });
        flushSync();
        button(target, "Agregar espacio").click();
        flushSync();
        const side = target.querySelector('.side[title="Agregar espacio a la izquierda"]');
        const result = () => { button(target, "Aplicar").click(); return applied.mock.calls.at(-1)[0]; };
        return { side, result };
      }

      it("adds nothing when a side is dragged inwards", async () => {
        const { side, result } = await openExpand();
        pointer(side, "pointerdown", 100, 100);
        pointer(side, "pointermove", 160, 100);
        pointer(side, "pointerup", 160, 100);
        side.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
        flushSync();
        expect(result().edits).toEqual([]);
      });

      it("refuses the space that would leave a layer out of the valid range", async () => {
        const layer = { type: "rect", x: 1e6, y: 0, w: 5, h: 5, width: 2, color: "#ff0000" };
        const { side, result } = await openExpand([layer]);
        side.click();
        flushSync();
        expect(result()).toEqual({ layers: [layer], edits: [] });
      });
    });

    it("numbers each click and keeps the numbers in place when space is added, without asking", async () => {
      const { target, annotator } = await openAnnotator();
      const canvas = annotator.querySelector("canvas");
      const { w, h } = target.querySelector(".doc .nchip").dataset;
      const [width, height] = [Number(w), Number(h)];
      button(annotator, "Numerar").click();
      await tick();
      for (const x of [100, 200]) {
        pointer(canvas, "pointerdown", x, 50);
        pointer(canvas, "pointerup", x, 50);
      }
      button(annotator, "Agregar espacio").click();
      await tick();
      annotator.querySelector('.side[title="Agregar espacio a la izquierda"]').click();
      await tick();
      button(annotator, "Aplicar").click();
      const chip = await waitFor(() => target.querySelector('.doc .nchip[data-asset="foto.png"]'), "annotated chip");
      const added = Math.round(width / 4);
      expect([Number(chip.dataset.w), Number(chip.dataset.h)]).toEqual([width + added, height]);
      const { layers } = JSON.parse(chip.dataset.extra).annotation;
      expect(layers.map(({ type, n }) => [type, n])).toEqual([["number", 1], ["number", 2]]);
      expect(layers[0].x).toBe(Math.round((100 / 640) * width) + added);
    });

    it("gives an edited image its own checkpoint and restores an earlier version without moving the text", async () => {
      const history = recordingHistory();
      history.stageAssets = vi.fn(async (_id, names) => names.map((name) => ({ name, stagedName: `old-${name}`, sizeBytes: 3 })));
      const { target, annotator, draw } = await openAnnotator({ features: { history: true }, history });
      const messages = () => history.calls.checkpoint.map(({ message, trailers }) => [message, trailers]);
      expect(messages()).toEqual([["Imagen", undefined]]);
      const id = target.querySelector(".doc .nchip").dataset.nodeId;
      draw();
      await tick();
      button(annotator, "Aplicar").click();
      await waitFor(() => history.calls.checkpoint.length === 2, "image checkpoint");
      expect(messages()[1]).toEqual(["Editar imagen #1", [{ key: "Asset", value: id }]]);

      const text = target.querySelector(".doc p");
      text.append(" texto nuevo");
      text.dispatchEvent(new Event("input", { bubbles: true }));
      await waitFor(() => history.calls.checkpoint.length === 3, "text checkpoint");
      expect(messages()[2][1]).toBeUndefined();

      const chip = target.querySelector(".doc .nchip");
      chip.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 1 }));
      await tick();
      button(target.querySelector(".subbar"), "Versiones de esta imagen").click();
      const panel = await waitFor(() => target.querySelector(".popover.history"), "history panel");
      const entries = [...panel.querySelectorAll("button[title]")];
      expect(entries.map((entry) => entry.querySelector(".msg").textContent)).toEqual(["Editar imagen #1", "Imagen"]);
      entries[1].click();
      await waitFor(() => history.calls.checkpoint.length === 4, "restore checkpoint");
      expect(messages()[3]).toEqual(["Restaurar imagen #1", [{ key: "Asset", value: id }]]);
      const restored = target.querySelector(".doc .nchip");
      expect([restored.dataset.nodeId, restored.dataset.asset, restored.dataset.files]).toEqual([id, "foto.jpg", undefined]);
      expect(restored.dataset.staged).toMatch(/^old-/);
      expect(target.querySelector(".doc").textContent).toContain("texto nuevo");
      expect(history.calls.jump).toEqual([]);
    });

    it("counts drawn annotations as unsaved work and asks before discarding them", async () => {
      const { target, component, annotator, draw, dirty } = await openAnnotator();
      dirty.length = 0;
      draw();
      await tick();
      expect([component.isDirty(), dirty]).toEqual([true, [true]]);
      annotator.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      button(await waitFor(() => target.querySelector('[role="alertdialog"]'), "confirmation"), "Seguir anotando").click();
      await tick();
      expect(target.querySelector(".annotator")).toBeTruthy();
      button(annotator, "Cancelar").click();
      button(await waitFor(() => target.querySelector('[role="alertdialog"]'), "confirmation"), "Descartar").click();
      await waitFor(() => !component.isDirty(), "discarded annotations");
      expect(dirty).toEqual([true, false]);
      expect(target.querySelector(".doc .nchip").dataset.asset).toBe("foto.jpg");
    });
  });

  it("keeps an attachment readable when it is cut, saved without it and pasted back", async () => {
    const host = createMemoryHost({ file: fixtureFile("v3-images") });
    const { component, target } = mountEditor(host);
    const chip = await waitFor(() => target.querySelector(".doc .nchip"), "chip");
    const names = async () => (await coreOpen(host.calls.saves.at(-1).bytes)).assets.map((asset) => asset.name);
    const block = chip.parentNode;
    const index = [...block.childNodes].indexOf(chip);
    window.getSelection().setBaseAndExtent(block, index, block, index + 1);
    const store = {};
    const event = (type) => Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      clipboardData: { items: [], files: [], getData: (key) => store[key] ?? "", setData: (key, value) => { store[key] = value; } },
    });
    const doc = target.querySelector(".doc");
    doc.dispatchEvent(event("cut"));
    await waitFor(() => target.querySelectorAll(".doc .nchip").length === 1, "cut chip");
    await component.saveNow();
    expect(await names()).toEqual(["01-diagrama.jpg"]);
    window.getSelection().collapse(block, block.childNodes.length);
    doc.dispatchEvent(event("paste"));
    await waitFor(() => target.querySelectorAll(".doc .nchip").length === 2, "pasted chip");
    await component.saveNow();
    expect(await names()).toEqual(["01-diagrama.jpg", "02-foto.png"]);
    expect(store["text/html"]).not.toContain('data-token="note"');
    expect(Buffer.from(host.calls.saves.at(-1).bytes).includes(target.querySelector(".doc").dataset.noteToken)).toBe(false);
  });

  it("shows read-only state in ChipView without edit controls", async () => {
    const target = document.createElement("div");
    document.body.appendChild(target);
    const component = mount(ChipView, {
      target,
      props: {
        mode: "player",
        item: { n: 1, media: "image", name: "foto.png", caption: "", size: 2048, files: [{ archivePath: "assets/01-original.png", assetName: "original.png" }] },
        url: "blob:test",
        readOnly: true,
        t,
        onClose: () => {},
      },
    });
    mounted.push({ component, target });
    await tick();
    expect(target.textContent).toContain("Solo lectura");
    expect(target.textContent).toContain("Archivos asociados");
    expect(target.textContent).toContain("original.png");
    expect(target.textContent).not.toContain("Quitar");
  });
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function storedZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const nameBytes = Buffer.from(name);
    const body = Buffer.from(content);
    const crc = crc32(body);
    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    nameBytes.copy(local, 30);
    localParts.push(local, body);
    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);
    centralParts.push(central);
    offset += local.length + body.length;
  }
  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...localParts, centralDir, eocd]));
}

function textRun(text, extra = {}) {
  return {
    type: "text",
    text,
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    code: false,
    link: null,
    ...extra,
  };
}

function docZip({ version = 3, title = "Nota", blocks = [], meta = null } = {}) {
  return storedZip([
    ["meta.json", JSON.stringify(meta ?? { version, title })],
    ["doc.json", JSON.stringify({ version, title, blocks })],
    ["note.md", `# ${title}\n`],
  ]);
}

function jumpHistory({ docJson, sourceVersion = 3, meta = { version: 3, title: "Restaurada" } } = {}) {
  const history = createFakeHistory({
    commits: [
      { id: "c1", message: "Primera versión", time: 1700000000000, trailers: [] },
      { id: "a1", message: "Versión", time: 1700000001000, trailers: [] },
    ],
    current: "a1",
    total: 2,
  });
  history.jump = async (id) => {
    history.calls.jump.push(id);
    return {
      markdown: "# Restaurada\n",
      docJson: docJson ?? JSON.stringify({
        version: 3,
        title: "Restaurada",
        blocks: [{ id: "r1", type: "paragraph", children: [textRun("Restaurada")] }],
      }),
      meta: JSON.stringify(meta),
      title: "Restaurada",
      sourceVersion,
      assets: [],
    };
  };
  return history;
}

describe("NoteEditor review fixes", () => {
  afterEach(() => {
    setLang("es");
    delete globalThis.__cnPasteXss;
  });

  it("parses pasted HTML inertly and never fires <img onerror>", async () => {
    const host = createMemoryHost({ file: fixtureFile("v3-text") });
    const { target } = mountEditor(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelector("p"), "paragraph");
    let fired = false;
    globalThis.__cnPasteXss = () => { fired = true; };
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    paste.clipboardData = {
      items: [],
      files: [],
      getData(type) {
        if (type === "text/html") {
          return '<img src="x" onerror="__cnPasteXss()"><a href="javascript:__cnPasteXss()">malo</a><p>texto seguro</p>';
        }
        if (type === "text/plain") return "texto seguro";
        return "";
      },
    };
    doc.dispatchEvent(paste);
    await settle();
    expect(fired).toBe(false);
    expect(document.querySelector("[onerror]")).toBeNull();
    expect(doc.querySelector("a")).toBeNull();
    expect(doc.textContent).toContain("texto seguro");
    expect(doc.textContent).toContain("malo");
  });

  it("normalizes links on hydrate and only opens allowed URLs on Ctrl/Cmd+click in edit mode", async () => {
    const bytes = docZip({
      version: 3,
      blocks: [{
        id: "b1",
        type: "paragraph",
        children: [
          textRun("web", { link: "https://example.com" }),
          textRun(" correo", { link: "mailto:a@b.com" }),
          textRun(" malo", { link: "javascript:alert(1)" }),
          textRun(" datos", { link: "data:text/html,hola" }),
        ],
      }],
    });
    const host = createMemoryHost({ file: { path: "links.carpi", bytes } });
    const { target } = mountEditor(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    const link = await waitFor(() => doc.querySelector('a[href="https://example.com"]'), "https link");
    expect(doc.querySelector('a[href^="javascript"], a[href^="data"]')).toBeNull();
    expect(doc.textContent).toContain("malo");
    expect(doc.textContent).toContain("datos");

    const plain = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(true);
    expect(host.calls.opened).toEqual([]);

    const ctrl = new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
    link.dispatchEvent(ctrl);
    expect(ctrl.defaultPrevented).toBe(true);
    expect(host.calls.opened).toEqual(["https://example.com"]);
  });

  it("opens allowlisted links on plain click in read-only mode", async () => {
    const bytes = docZip({
      version: 5,
      blocks: [{
        id: "b1",
        type: "paragraph",
        children: [textRun("web", { link: "https://example.com" })],
      }],
    });
    const host = createMemoryHost({ file: { path: "futura.carpi", bytes } });
    const { target } = mountEditor(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "read-only editor");
    await waitFor(() => target.querySelector(".notice"), "read-only notice");
    const link = await waitFor(() => doc.querySelector("a[href]"), "link");
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(host.calls.opened).toEqual(["https://example.com"]);
  });

  it("keeps session meta on jump, records a jump undo entry and re-evaluates read-only", async () => {
    const bytes = docZip({
      version: 3,
      title: "Sesion",
      meta: { version: 3, title: "Sesion", unknownSession: "conservar" },
      blocks: [{ id: "b1", type: "paragraph", children: [textRun("Original")] }],
    });
    const host = createMemoryHost({
      file: { path: "sesion.carpi", bytes },
      features: { history: true },
      history: jumpHistory(),
    });
    const { target, component } = mountEditor(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.textContent.includes("Original"), "original text");
    target.querySelector('button[title="Checkpoints guardados en la nota"]').click();
    const panel = await waitFor(() => target.querySelector(".popover.history"), "history panel");
    panel.querySelector("button").click();
    await waitFor(() => historyJumped(host), "jump");
    await waitFor(() => target.querySelector(".doc").textContent.includes("Restaurada"), "jumped text");
    const undo = target.querySelector('.actions-bar button[title="Deshacer (Ctrl+Z)"]');
    expect(undo.disabled).toBe(false);
    undo.click();
    await settle();
    expect(target.querySelector(".doc").textContent).toContain("Original");
    target.querySelector('button[title="Checkpoints guardados en la nota"]').click();
    const again = await waitFor(() => target.querySelector(".popover.history"), "history panel again");
    again.querySelector("button").click();
    await waitFor(() => host.history.calls.jump.length === 2, "second jump");
    await waitFor(() => target.querySelector(".doc").textContent.includes("Restaurada"), "jumped again");
    const saved = await component.saveNow();
    expect(saved.cancelled).toBe(false);
    const opened = coreOpen(host.savedBytes());
    const savedMeta = JSON.parse(opened.meta);
    expect(savedMeta.unknownSession).toBe("conservar");
    expect("fromCheckpoint" in savedMeta).toBe(false);
  });

  it("re-evaluates read-only after jumping to a newer checkpoint", async () => {
    const history = jumpHistory({
      sourceVersion: 5,
      docJson: JSON.stringify({
        version: 5,
        title: "Futura",
        blocks: [{ id: "r1", type: "paragraph", children: [textRun("Restaurada")] }],
      }),
    });
    const host = createMemoryHost({ file: fixtureFile("v3-text"), features: { history: true }, history });
    const { target, component } = mountEditor(host);
    await waitFor(() => target.querySelector(".doc"), "editor");
    target.querySelector('button[title="Checkpoints guardados en la nota"]').click();
    const panel = await waitFor(() => target.querySelector(".popover.history"), "history panel");
    panel.querySelector("button").click();
    await waitFor(() => target.querySelector(".doc")?.getAttribute("contenteditable") === "false", "read-only editor");
    expect(target.textContent).toContain("solo lectura");
    expect(target.querySelector('button[title="Guardar (Ctrl+S)"]').disabled).toBe(true);
    await expect(component.saveNow()).rejects.toThrow(/solo lectura/);
  });

  it("retries checkpointing after a failed checkpoint and clears historyError on success", async () => {
    const history = createFakeHistory();
    let fail = true;
    history.checkpoint = async (request) => {
      history.calls.checkpoint.push(request);
      if (fail) throw new Error("fallo temporal");
      history.state = {
        ...history.state,
        total: 2,
        commits: [...history.state.commits, { id: "c2", message: request.message, time: request.clockMs, trailers: [] }],
      };
      return history.state;
    };
    const host = createMemoryHost({ file: fixtureFile("v3-text"), features: { history: true }, history });
    const { target } = mountEditor(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelector("p"), "paragraph");
    doc.querySelector("p").textContent = "Primero";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    await waitFor(() => history.calls.checkpoint.length === 1, "failed checkpoint");
    expect(host.calls.notices.some((message) => message.includes("fallo temporal"))).toBe(true);

    fail = false;
    doc.querySelector("p").textContent = "Segundo";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    await waitFor(() => history.calls.checkpoint.length === 2, "retried checkpoint");
    await settle();
    target.querySelector('button[title="Checkpoints guardados en la nota"]').click();
    const panel = await waitFor(() => target.querySelector(".popover.history"), "history panel");
    expect(panel.textContent).not.toContain("fallo temporal");
    expect(panel.textContent).toContain("Primera versión");
  });

  it("checkpoints asset descriptors without fetching bytes or copying the archive into WASM", async () => {
    let assetReads = 0;
    const core = {
      ...defaultCore,
      async init() { return defaultCore.init(); },
      assetBytes(...args) {
        assetReads += 1;
        return defaultCore.assetBytes(...args);
      },
    };
    const history = createFakeHistory();
    const host = createMemoryHost({ file: fixtureFile("v3-images"), features: { history: true }, history });
    const { target } = mountEditor(host, { core });
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelectorAll(".nchip").length === 2, "image chips");
    await settle(40);
    const readsBefore = assetReads;
    const hostReadsBefore = host.calls.reads.length;
    doc.querySelector("p").append(document.createTextNode(" editado"));
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    await waitFor(() => history.calls.checkpoint.length === 1, "checkpoint");
    const request = history.calls.checkpoint[0];
    expect(request.assets).toHaveLength(2);
    expect(request.assets.map((asset) => asset.name)).toEqual(["01-foto.png", "02-diagrama.jpg"]);
    for (const asset of request.assets) {
      expect(typeof asset.stagedName).toBe("string");
      expect("bytes" in asset).toBe(false);
    }
    expect(assetReads).toBe(readsBefore);
    expect(host.calls.reads.length).toBe(hostReadsBefore);
  });

  it("notifies onDirtyChange immediately for text, Enter, image insert and table edits", async () => {
    for (const action of ["enter", "image", "table"]) {
      const host = createMemoryHost({ file: fixtureFile("v3-text") });
      if (action === "image") host.queuePick([{ name: "foto.png", bytes: new Uint8Array([1, 2, 3, 4]) }]);
      const changes = [];
      const { target, detach } = mountEditor(host, { onDirtyChange: (value) => changes.push(value) });
      const doc = await waitFor(() => target.querySelector(".doc"), "editor");
      await waitFor(() => doc.querySelector("p"), "paragraph");
      expect(changes).toEqual([]);
      if (action === "enter") {
        const p = doc.querySelector("p");
        const range = document.createRange();
        range.setStart(p.firstChild, p.firstChild.length);
        range.collapse(true);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        doc.focus();
        doc.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      } else if (action === "image") {
        target.querySelector('button[title="Insertar imagen (también pegar o arrastrar)"]').click();
      } else {
        target.querySelector('button[title="Insertar tabla"]').click();
      }
      await waitFor(() => changes.includes(true), `${action} dirty callback`);
      detach();
    }
  });

  it("saveNow returns {cancelled:true}, rejects read-only saves and never silently saves after export errors", async () => {
    const cancelHost = createMemoryHost({ file: fixtureFile("v3-text"), cancelSave: true });
    const cancelled = mountEditor(cancelHost, {});
    await waitFor(() => cancelled.target.querySelector(".doc"), "editor");
    await expect(cancelled.component.saveNow()).resolves.toEqual({ cancelled: true });
    expect(cancelHost.calls.saves).toHaveLength(0);

    const v5 = storedZip([
      ["meta.json", JSON.stringify({ version: 5, title: "Futura" })],
      ["doc.json", JSON.stringify({ version: 5, title: "Futura", blocks: [] })],
      ["note.md", "# Futura\n"],
    ]);
    const roHost = createMemoryHost({ file: { path: "futura.carpi", bytes: v5 } });
    const ro = mountEditor(roHost, {});
    await waitFor(() => ro.target.querySelector(".doc"), "read-only editor");
    await expect(ro.component.saveNow()).rejects.toThrow(/solo lectura/);
    expect(roHost.calls.saves).toHaveLength(0);

    const history = createFakeHistory();
    history.export = async () => { throw new Error("export roto"); };
    const exportHost = createMemoryHost({
      file: fixtureFile("v3-history"),
      features: { history: true, nativeConfirm: true },
      history,
    });
    exportHost.setConfirm(false);
    const exported = mountEditor(exportHost, {});
    await waitFor(() => exported.target.querySelector(".doc"), "history editor");
    await expect(exported.component.saveNow()).rejects.toThrow(/export roto/);
    expect(exportHost.calls.saves).toHaveLength(0);
    expect(exportHost.calls.notices.some((message) => message.includes("export roto"))).toBe(true);
  });

  it("allows saving without updating history after confirming a red export warning", async () => {
    const originalBundle = new Uint8Array(readFileSync(join(fixturesDir, "v3-history", "files/history.bundle")));
    const history = createFakeHistory();
    history.export = async () => { throw new Error("export roto"); };
    const host = createMemoryHost({
      file: fixtureFile("v3-history"),
      features: { history: true, nativeConfirm: true },
      history,
    });
    host.setConfirm(true);
    const { target, component } = mountEditor(host, { clock: () => 1700000000000 });
    await waitFor(() => target.querySelector(".doc"), "editor");
    const result = await component.saveNow();
    expect(result.cancelled).toBe(false);
    expect(host.calls.saves).toHaveLength(1);
    expect(host.calls.confirms.at(-1).danger).toBe(true);
    const opened = coreOpen(host.savedBytes());
    const savedBundle = bundleBytes(host.savedBytes(), opened.history.index);
    expect(Buffer.from(savedBundle)).toEqual(Buffer.from(originalBundle));
  });

  it("joins an in-flight saveNow instead of rejecting when a second save is requested", async () => {
    const host = createMemoryHost({ file: fixtureFile("v3-text") });
    let releaseSave;
    const originalSave = host.bytes.saveFile.bind(host.bytes);
    host.bytes.saveFile = async (options) => {
      await new Promise((resolve) => { releaseSave = resolve; });
      return originalSave(options);
    };
    const { component } = mountEditor(host, {});
    await waitFor(() => host.calls.open >= 1, "editor loaded");
    await settle();
    const first = component.saveNow();
    const second = component.saveNow();
    expect(second).toBe(first);
    await waitFor(() => typeof releaseSave === "function", "save waiting");
    releaseSave();
    const [one, two] = await Promise.all([first, second]);
    expect(one.cancelled).toBe(false);
    expect(two).toBe(one);
    expect(host.calls.saves).toHaveLength(1);
  });

  it("keeps the note dirty and writes the draft when the model changes during a save", async () => {
    const host = createMemoryHost({ file: fixtureFile("v3-text") });
    let releaseSave;
    const originalSave = host.bytes.saveFile.bind(host.bytes);
    host.bytes.saveFile = async (options) => {
      await new Promise((resolve) => { releaseSave = resolve; });
      return originalSave(options);
    };
    const { target, component } = mountEditor(host, {});
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelector("p"), "paragraph");
    const pending = component.saveNow();
    await waitFor(() => typeof releaseSave === "function", "save waiting");
    doc.querySelector("p").textContent = "Cambio durante guardado";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    releaseSave();
    const result = await pending;
    expect(result.cancelled).toBe(false);
    expect(component.isDirty()).toBe(true);
    expect(host.calls.drafts.at(-1)).toContain("Cambio durante guardado");
    expect(host.drafts.peek()).toContain("Cambio durante guardado");
  });

  it("updates fileVersion after save and Save As so drafts carry the saved version", async () => {
    const initial = { mtimeMs: 10, hash: "a".repeat(40) };
    const host = createMemoryHost({ file: { ...fixtureFile("v3-text"), version: initial } });
    const { target, component } = mountEditor(host, { clock: () => 1700000000000 });
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelector("p"), "paragraph");
    doc.querySelector("p").textContent = "Guardado uno";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    const saved = await component.saveNow();
    expect(saved.cancelled).toBe(false);
    const firstVersion = host.calls.saves[0].version;
    expect(firstVersion.mtimeMs).not.toBe(initial.mtimeMs);
    doc.querySelector("p").textContent = "Guardado dos";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(JSON.parse(host.drafts.peek()).fileVersion).toEqual(firstVersion);

    await component.saveAs();
    const secondVersion = host.calls.saves[1].version;
    expect(secondVersion).not.toEqual(firstVersion);
    doc.querySelector("p").textContent = "Guardado tres";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(JSON.parse(host.drafts.peek()).fileVersion).toEqual(secondVersion);
  });

  it("discard clears dirty and notifies onDirtyChange(false)", async () => {
    const changes = [];
    const host = createMemoryHost({ file: fixtureFile("v3-text") });
    const { target, component } = mountEditor(host, { onDirtyChange: (value) => changes.push(value) });
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelector("p"), "paragraph");
    doc.querySelector("p").textContent = "Cambio descartado";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    await waitFor(() => component.isDirty(), "dirty before discard");
    await component.discard();
    expect(component.isDirty()).toBe(false);
    expect(changes.at(-1)).toBe(false);
  });

  it("flushes the draft immediately when edits during Save As already cleared draftPending", async () => {
    const host = createMemoryHost({ file: fixtureFile("v3-text") });
    let releaseSave;
    let saveCount = 0;
    const originalSave = host.bytes.saveFile.bind(host.bytes);
    host.bytes.saveFile = async (options) => {
      saveCount += 1;
      if (saveCount === 1) await new Promise((resolve) => { releaseSave = resolve; });
      return originalSave(options);
    };
    const { target, component } = mountEditor(host, {});
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelector("p"), "paragraph");
    const pending = component.saveAs();
    await waitFor(() => typeof releaseSave === "function", "save waiting");
    doc.querySelector("p").textContent = "Edición durante Guardar como";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    const writesBeforeRelease = host.calls.drafts.length;
    expect(writesBeforeRelease).toBeGreaterThanOrEqual(1);
    expect(host.calls.drafts.at(-1)).toContain("Edición durante Guardar como");
    releaseSave();
    const result = await pending;
    expect(result.cancelled).toBe(false);
    expect(component.isDirty()).toBe(true);
    expect(host.calls.drafts.length).toBe(writesBeforeRelease + 1);
    expect(host.calls.drafts.at(-1)).toContain("Edición durante Guardar como");
  });

  it("discard clears the pending draft and suppresses the destroy flush on reopen", async () => {
    const draftStore = { snapshot: null, assets: new Map() };
    const host = createMemoryHost({ file: fixtureFile("v3-text"), draftStore });
    const first = mountEditor(host);
    const doc = await waitFor(() => first.target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelector("p"), "paragraph");
    doc.querySelector("p").textContent = "Contenido descartado";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    await first.component.discard();
    first.detach();
    await settle();
    expect(draftStore.snapshot).toBeNull();
    expect(host.calls.drafts.at(-1)).toBeNull();

    const secondHost = createMemoryHost({ file: fixtureFile("v3-text"), draftStore });
    const second = mountEditor(secondHost);
    const restored = await waitFor(() => second.target.querySelector(".doc"), "reopened editor");
    await waitFor(() => restored.querySelector("p"), "file paragraph");
    expect(restored.textContent).not.toContain("Contenido descartado");
    expect(restored.textContent).toContain("Hola desde capynote.");
    expect(secondHost.calls.drafts).toHaveLength(0);
  });

  it("restores a draft with an archive image and a pasted image across a restart", async () => {
    const draftStore = { snapshot: null, assets: new Map() };
    const pasted = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4, 5]);
    const host1 = createMemoryHost({ file: fixtureFile("v3-images"), draftStore });
    const first = mountEditor(host1);
    const doc1 = await waitFor(() => first.target.querySelector(".doc"), "editor");
    await waitFor(() => doc1.querySelectorAll(".nchip").length === 2, "archive chips");
    await first.component.insertFiles([{ name: "pegada.png", bytes: pasted }]);
    await waitFor(() => doc1.querySelectorAll(".nchip").length === 3, "pasted chip");
    doc1.querySelector("p").append(document.createTextNode(" con pegado"));
    doc1.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(draftStore.snapshot).not.toBeNull();
    expect(draftStore.assets.size).toBeGreaterThanOrEqual(1);
    first.detach();
    await settle();

    const host2 = createMemoryHost({ file: fixtureFile("v3-images"), draftStore });
    const second = mountEditor(host2);
    const doc2 = await waitFor(() => second.target.querySelector(".doc"), "restored editor");
    await waitFor(() => doc2.querySelectorAll(".nchip").length === 3, "three restored chips");
    expect(doc2.textContent).toContain("con pegado");
    const staged = [...doc2.querySelectorAll(".nchip")].map((chip) => chip.dataset.staged);
    expect(staged[0]).toMatch(/^load-\d+-01-foto\.png$/);
    expect(staged[1]).toMatch(/^load-\d+-02-diagrama\.jpg$/);
    await second.component.saveNow();
    const saved = host2.savedBytes();
    const opened = coreOpen(saved);
    expect(opened.assets).toHaveLength(3);
    const bytes = opened.assets.map((asset) => Array.from(defaultCore.assetBytes(saved, asset.index)));
    expect(bytes.some((item) => item.length === pasted.length && item.every((value, index) => value === pasted[index]))).toBe(true);
    expect(bytes.some((item) => item.length === readFileSync(join(fixturesDir, "v3-images/files/01-foto.png")).length)).toBe(true);
  });

  it("orders draft writes and ignores stale snapshots when writes resolve out of order", async () => {
    const host = createMemoryHost({ file: fixtureFile("v3-text") });
    const writes = [];
    let releaseFirst;
    let stored = null;
    host.drafts.write = (snapshot) => {
      writes.push(snapshot);
      return new Promise((resolve) => {
        const finish = () => { stored = snapshot; resolve(); };
        if (writes.length === 1) releaseFirst = finish;
        else setTimeout(finish, 0);
      });
    };
    const { target } = mountEditor(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelector("p"), "paragraph");
    doc.querySelector("p").textContent = "Borrador primero";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => typeof releaseFirst === "function", "first write");
    doc.querySelector("p").textContent = "Borrador segundo";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    document.dispatchEvent(new Event("visibilitychange"));
    await settle(10);
    expect(writes).toHaveLength(1);
    releaseFirst();
    await settle(30);
    expect(writes).toHaveLength(2);
    expect(stored).toContain("Borrador segundo");
    expect(writes.at(-1)).toContain("Borrador segundo");
  });

  it("shows the same history error notice only once until history recovers", async () => {
    const history = createFakeHistory();
    let fail = true;
    let count = 0;
    history.checkpoint = async (request) => {
      history.calls.checkpoint.push(request);
      count += 1;
      if (fail) throw new Error("historial caído");
      return { ...history.state, total: history.state.total + 1, commits: [...history.state.commits, { id: `c${count}`, message: request.message, time: request.clockMs, trailers: [] }] };
    };
    const host = createMemoryHost({ file: fixtureFile("v3-text"), features: { history: true }, history });
    const { target } = mountEditor(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelector("p"), "paragraph");
    const edit = (value) => {
      doc.querySelector("p").textContent = value;
      doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    };
    edit("Uno");
    await waitFor(() => history.calls.checkpoint.length === 1, "first checkpoint");
    edit("Dos");
    await waitFor(() => history.calls.checkpoint.length === 2, "second checkpoint");
    await settle();
    expect(host.calls.notices.filter((message) => message.includes("historial caído"))).toHaveLength(1);
    fail = false;
    edit("Tres");
    await waitFor(() => history.calls.checkpoint.length === 3, "successful checkpoint");
    fail = true;
    edit("Cuatro");
    await waitFor(() => history.calls.checkpoint.length === 4, "failure after recovery");
    await settle();
    expect(host.calls.notices.filter((message) => message.includes("historial caído"))).toHaveLength(2);
  }, 15000);

  it("routes dropped HTML through the inert parser without executing handlers", async () => {
    const host = createMemoryHost({ file: fixtureFile("v3-text") });
    const { target } = mountEditor(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelector("p"), "paragraph");
    let fired = false;
    globalThis.__cnDropXss = () => { fired = true; };
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    drop.dataTransfer = {
      files: [],
      getData(type) {
        if (type === "text/html") return '<img src="x" onerror="__cnDropXss()"><p>caído seguro</p>';
        return "";
      },
    };
    doc.dispatchEvent(drop);
    await settle();
    expect(drop.defaultPrevented).toBe(true);
    expect(fired).toBe(false);
    expect(doc.querySelector("[onerror]")).toBeNull();
    expect(doc.textContent).toContain("caído seguro");
  });

  it("checkpoints pre-jump archive bytes after jump and undo instead of the jumped bytes", async () => {
    const history = jumpHistory({
      docJson: JSON.stringify({
        version: 3,
        title: "Restaurada",
        blocks: [{
          id: "r1",
          type: "paragraph",
          children: [
            textRun("Restaurada"),
            { type: "chip", id: "j1", archivePath: "assets/01-foto.png", assetName: "01-foto.png", caption: "", width: 1, height: 1, sizeBytes: 1 },
          ],
        }],
      }),
    });
    history.jump = async (id) => {
      history.calls.jump.push(id);
      return {
        markdown: "# Restaurada\n",
        docJson: JSON.stringify({
          version: 3,
          title: "Restaurada",
          blocks: [{
            id: "r1",
            type: "paragraph",
            children: [
              textRun("Restaurada"),
              { type: "chip", id: "j1", archivePath: "assets/01-foto.png", assetName: "01-foto.png", caption: "", width: 1, height: 1, sizeBytes: 1 },
            ],
          }],
        }),
        meta: JSON.stringify({ version: 3, title: "Restaurada" }),
        title: "Restaurada",
        sourceVersion: 3,
        assets: [{ name: "01-foto.png", stagedName: "jump-host-01-foto.png", sizeBytes: 1, bytes: new Uint8Array([9]) }],
      };
    };
    const host = createMemoryHost({ file: fixtureFile("v3-images"), features: { history: true }, history });
    const { target } = mountEditor(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelectorAll(".nchip").length === 2, "archive chips");
    target.querySelector('button[title="Checkpoints guardados en la nota"]').click();
    const panel = await waitFor(() => target.querySelector(".popover.history"), "history panel");
    panel.querySelector("button").click();
    await waitFor(() => target.querySelector(".doc").textContent.includes("Restaurada"), "jumped doc");
    target.querySelector('.actions-bar button[title="Deshacer (Ctrl+Z)"]').click();
    await settle();
    expect(target.querySelector(".doc").textContent).toContain("Dos imágenes:");
    doc.querySelector("p").append(document.createTextNode(" editado"));
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    await waitFor(() => history.calls.checkpoint.length >= 1, "checkpoint after undo");
    const assets = history.calls.checkpoint.at(-1).assets;
    const photo = assets.find((asset) => asset.name === "01-foto.png");
    expect(photo.stagedName).toMatch(/^load-\d+-01-foto\.png$/);
    expect(photo.stagedName).not.toBe("jump-host-01-foto.png");
  });

  it("debounces drafts, flushes them on visibility/unload/destroy independent of history and restores read()", async () => {
    const history = createFakeHistory();
    history.checkpoint = async (request) => {
      history.calls.checkpoint.push(request);
      throw new Error("historial caído");
    };
    const host = createMemoryHost({ file: fixtureFile("v3-text"), features: { history: true }, history });
    const { target, detach } = mountEditor(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelector("p"), "paragraph");
    doc.querySelector("p").textContent = "Borrador uno";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    expect(host.calls.drafts).toHaveLength(0);
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(host.calls.drafts.length).toBeGreaterThanOrEqual(1);
    expect(host.calls.drafts.at(-1)).toContain("Borrador uno");

    doc.querySelector("p").textContent = "Borrador dos";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    window.dispatchEvent(new Event("beforeunload"));
    await settle();
    expect(host.calls.drafts.at(-1)).toContain("Borrador dos");

    const beforeDestroy = host.calls.drafts.length;
    doc.querySelector("p").textContent = "Borrador tres";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    detach();
    await settle();
    expect(host.calls.drafts.length).toBe(beforeDestroy + 1);
    expect(host.calls.drafts.at(-1)).toContain("Borrador tres");

    const restoredHost = createMemoryHost({
      file: fixtureFile("v3-text"),
      draft: JSON.stringify({
        version: 1,
        title: "",
        docJson: JSON.stringify({ version: 3, title: "Untitled Note", blocks: [{ id: "d1", type: "paragraph", children: [textRun("Recuperado")] }] }),
        meta: "{}",
        sourceVersion: 3,
      }),
    });
    const restored = mountEditor(restoredHost, {});
    const restoredDoc = await waitFor(() => restored.target.querySelector(".doc"), "restored editor");
    await waitFor(() => restoredDoc.textContent.includes("Recuperado"), "restored draft text");
    expect(restoredHost.calls.draftReads).toBeGreaterThanOrEqual(1);
  });

  it("uses host.lang for history timestamps and the host t/defaultFilename for untitled saves", async () => {
    setLang("es");
    const history = createFakeHistory({
      commits: [{ id: "c1", message: "Primera versión", time: 1700000000000, trailers: [] }],
      current: "c1",
      total: 1,
    });
    const host = createMemoryHost({ file: fixtureFile("v3-history"), features: { history: true }, history, lang: "en" });
    const { target } = mountEditor(host);
    await waitFor(() => target.querySelector(".doc"), "editor");
    target.querySelector('button[title="Checkpoints guardados en la nota"]').click();
    const panel = await waitFor(() => target.querySelector(".popover.history"), "history panel");
    expect(panel.textContent).toContain(formatHistoryTime(1700000000000, "en"));
    expect(panel.textContent).not.toContain(formatHistoryTime(1700000000000, "es"));

    const tHost = createMemoryHost({
      t: (text, params) => {
        if (text === "sin-titulo.carpi") return "borrador.carpi";
        return t(text, params);
      },
    });
    const savedT = mountEditor(tHost, {});
    await waitFor(() => savedT.target.querySelector(".doc"), "blank editor");
    await savedT.component.saveNow();
    expect(tHost.calls.saves[0].path).toBe("borrador.carpi");

    const hookHost = createMemoryHost({ defaultFilename: () => "elegida.carpi" });
    const savedHook = mountEditor(hookHost, {});
    await waitFor(() => savedHook.target.querySelector(".doc"), "blank hook editor");
    await savedHook.component.saveNow();
    expect(hookHost.calls.saves[0].path).toBe("elegida.carpi");
  });

  it("lets host.system.exportSelection rewrite copied markdown with the selected asset plan", async () => {
    const seen = [];
    const host = createMemoryHost({
      file: fixtureFile("v3-images"),
      exportSelection: (markdown, assets) => {
        seen.push({ markdown, assets });
        return markdown.replace("assets/01-foto.png", "capy://foto");
      },
    });
    const { target } = mountEditor(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelectorAll(".nchip").length === 2, "chips");
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(doc.querySelector("p"));
    selection.removeAllRanges();
    selection.addRange(range);
    const clipboard = { data: {}, setData(type, value) { this.data[type] = value; } };
    const copy = new Event("copy", { bubbles: true, cancelable: true });
    copy.clipboardData = clipboard;
    doc.dispatchEvent(copy);
    await settle();
    expect(seen).toHaveLength(1);
    expect(seen[0].markdown).toContain("assets/01-foto.png");
    expect(seen[0].assets.map((asset) => asset.exportName)).toEqual(["01-foto.png", "02-diagrama.jpg"]);
    expect(clipboard.data["text/plain"]).toContain("capy://foto");
  });

  describe("copy as export", () => {
    const LABEL = 'button[aria-label="Copiar como exportación"]';

    it("exports a note that was never saved, without saving it", async () => {
      const copyAsExport = vi.fn(async () => ({ folder: "/tmp/x" }));
      const host = createMemoryHost({ copyAsExport });
      const { target, component } = mountEditor(host);
      await waitFor(() => target.querySelector(".doc"), "editor");
      target.querySelector(LABEL).click();
      await waitFor(() => host.calls.notices.includes("No hay nada que copiar"), "empty notice");
      await component.insertFiles([{ name: "foto.png", bytes: new Uint8Array([1, 2, 3]) }]);
      await waitFor(() => target.querySelector(".nchip"), "chip");
      const press = new KeyboardEvent("keydown", { key: "C", code: "KeyC", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });
      target.querySelector(".doc").dispatchEvent(press);
      expect(press.defaultPrevented).toBe(true);
      await waitFor(() => host.calls.notices.some((text) => text.includes("/tmp/x")), "done notice");
      const [{ markdown, assetPrefix, assets }] = copyAsExport.mock.calls[0];
      expect(markdown).toBe(`![foto.png](${assetPrefix}01-foto.png)`);
      expect(assets).toEqual([{ stagedName: target.querySelector(".nchip").dataset.staged, exportName: "01-foto.png" }]);
      expect(host.calls.saves).toHaveLength(0);
      expect(component.isDirty()).toBe(true);
    });

    it("exports only what is selected", async () => {
      const copyAsExport = vi.fn(async () => ({ folder: "/tmp/x" }));
      const { target } = mountEditor(createMemoryHost({ file: fixtureFile("v3-images"), copyAsExport }));
      const doc = await waitFor(() => target.querySelector(".doc"), "editor");
      await waitFor(() => doc.querySelectorAll(".nchip").length === 2, "chips");
      const range = document.createRange();
      range.selectNode(doc.querySelector(".nchip"));
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      target.querySelector(LABEL).click();
      await waitFor(() => copyAsExport.mock.calls.length === 1, "export");
      expect(copyAsExport.mock.calls[0][0].assets.map(({ exportName }) => exportName)).toEqual(["01-foto.png"]);
    });

    it("reports a failure and is hidden when the host cannot do it", async () => {
      const failing = createMemoryHost({ file: fixtureFile("v3-text"), copyAsExport: async () => { throw new Error("sin espacio"); } });
      const { target } = mountEditor(failing);
      (await waitFor(() => target.querySelector(`${LABEL}:not(:disabled)`), "action")).click();
      await waitFor(() => failing.calls.notices.some((text) => text.includes("sin espacio")), "failure notice");
      const other = mountEditor(createMemoryHost({ file: fixtureFile("v3-text") }));
      await waitFor(() => other.target.querySelector(".doc"), "editor");
      expect(other.target.querySelector(LABEL)).toBeNull();
    });
  });

  describe("export as PDF and ZIP", () => {
    const button = (target, label) => target.querySelector(`button[aria-label="${label}"]:not(:disabled)`);

    it("prints and zips the current content without saving the note", async () => {
      const print = vi.fn(() => {
        expect(document.querySelectorAll(".cn-print .print-image")).toHaveLength(2);
      });
      const saveExport = vi.fn(async ({ name }) => ({ path: `/x/${name}` }));
      const host = createMemoryHost({ file: fixtureFile("v3-images"), print, saveExport });
      const { target } = mountEditor(host);
      await waitFor(() => target.querySelectorAll(".nchip").length === 2, "chips");
      (await waitFor(() => button(target, "Exportar como PDF"), "pdf")).click();
      await waitFor(() => print.mock.calls.length === 1, "print");
      window.dispatchEvent(new Event("afterprint"));
      expect(document.querySelector(".cn-print")).toBeNull();

      (await waitFor(() => button(target, "Exportar como ZIP"), "zip")).click();
      await waitFor(() => host.calls.notices.some((text) => text.includes("/x/")), "zip notice");
      const [{ name, bytes }] = saveExport.mock.calls[0];
      expect(name).toMatch(/\.zip$/);
      const listing = new TextDecoder("latin1").decode(bytes);
      for (const entry of ["nota.md", "assets/01-foto.png", "assets/02-diagrama.jpg"]) expect(listing).toContain(entry);
      expect(listing).not.toContain("doc.json");
      expect(host.calls.saves).toHaveLength(0);
    });

    it("says nothing when the dialog is cancelled, reports failures and hides what the host cannot do", async () => {
      const results = [async () => ({ cancelled: true }), async () => { throw new Error("sin espacio"); }];
      const saveExport = vi.fn(() => results.shift()());
      const host = createMemoryHost({ file: fixtureFile("v3-text"), saveExport });
      const { target } = mountEditor(host);
      (await waitFor(() => button(target, "Exportar como ZIP"), "zip")).click();
      const again = await waitFor(() => saveExport.mock.calls.length === 1 && button(target, "Exportar como ZIP"), "zip again");
      expect(host.calls.notices).toEqual([]);
      again.click();
      await waitFor(() => host.calls.notices.some((text) => text.includes("sin espacio")), "failure");
      expect(target.querySelector('[aria-label="Exportar como PDF"]')).toBeNull();
    });
  });

  it("insertFiles accepts a file array or a host drop descriptor {path,name,bytes}", async () => {
    const host = createMemoryHost();
    const changes = [];
    const { target, component } = mountEditor(host, { onDirtyChange: (value) => changes.push(value) });
    await waitFor(() => target.querySelector(".doc"), "editor");
    await component.insertFiles([{ path: "/tmp/foto.png", name: "foto.png", bytes: new Uint8Array([1, 2, 3, 4]) }]);
    await waitFor(() => target.querySelectorAll(".nchip").length === 1, "first chip");
    await component.insertFiles({ path: "/tmp/voz.opus", bytes: new Uint8Array([5, 6, 7, 8]) });
    await waitFor(() => target.querySelectorAll(".nchip").length === 2, "second chip");
    expect(host.calls.staged.map((call) => call.name)).toEqual(["foto.png", "voz.opus"]);
    expect(changes).toContain(true);
  });
});

function historyJumped(host) {
  return host.history.calls.jump.length > 0;
}

function placeCaretAt(node, offset) {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function typeSequence(doc, text) {
  for (const data of text) {
    const selection = window.getSelection();
    if (!selection?.rangeCount) throw new Error("no selection to type into");
    const before = new InputEvent("beforeinput", {
      inputType: "insertText",
      data,
      bubbles: true,
      cancelable: true,
    });
    doc.dispatchEvent(before);
    if (before.defaultPrevented) continue;
    const node = selection.anchorNode;
    const offset = selection.anchorOffset;
    if (node.nodeType === 3) {
      node.insertData(offset, data);
      placeCaretAt(node, offset + data.length);
    } else {
      const textNode = node.ownerDocument.createTextNode(data);
      node.insertBefore(textNode, node.childNodes[offset] ?? null);
      placeCaretAt(textNode, data.length);
    }
    const after = new InputEvent("input", { inputType: "insertText", data, bubbles: true });
    doc.dispatchEvent(after);
  }
}

function collectWindowErrors() {
  const errors = [];
  const listener = (event) => {
    errors.push(event.error ?? event.message ?? "unknown error");
  };
  window.addEventListener("error", listener);
  return {
    errors,
    messages: () => errors.map((error) => error?.message ?? String(error)),
    stop: () => window.removeEventListener("error", listener),
  };
}

describe("real input events (H1)", () => {
  it("typing one letter marks the note dirty, writes a draft and saves the text", async () => {
    const host = createMemoryHost({ file: fixtureFile("v3-text") });
    const changes = [];
    const { target, component } = mountEditor(host, { onDirtyChange: (value) => changes.push(value) });
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelector("p"), "paragraph");
    const paragraph = doc.querySelector("p");
    const original = paragraph.textContent;
    placeCaretAt(paragraph.firstChild, paragraph.firstChild.data.length);
    const capture = collectWindowErrors();
    try {
      typeSequence(doc, "X");
      await settle();
      expect(capture.messages()).toEqual([]);
      expect(changes).toContain(true);
      expect(component.isDirty()).toBe(true);
      document.dispatchEvent(new Event("visibilitychange"));
      await settle();
      expect(host.calls.drafts.length).toBeGreaterThanOrEqual(1);
      expect(host.drafts.peek()).toContain(`${original}X`);
      const saved = await component.saveNow();
      expect(saved.cancelled).toBe(false);
      const opened = coreOpen(host.savedBytes());
      expect(opened.markdown).toContain(`${original}X`);
    } finally {
      capture.stop();
    }
  });

  it("saves code blocks with <br> and mixed newlines", async () => {
    const host = createMemoryHost({ file: fixtureFile("v3-text") });
    const { target, component } = mountEditor(host, { clock: () => 1700000000000 });
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelector("p"), "paragraph");
    doc.innerHTML = "<pre>uno<br>dos</pre><pre>plano\ny mixto<br>final</pre>";
    const saved = await component.saveNow();
    expect(saved.cancelled).toBe(false);
    const opened = coreOpen(host.savedBytes());
    expect(opened.markdown).toContain("uno\ndos");
    expect(opened.markdown).toContain("plano\ny mixto\nfinal");
    const parsed = JSON.parse(opened.docJson);
    const codeTexts = parsed.blocks
      .filter((block) => block.type === "codeblock")
      .map((block) => block.children.map((run) => run.text ?? "").join(""));
    expect(codeTexts).toEqual(["uno\ndos", "plano\ny mixto\nfinal"]);
  });

  it("saves, reopens and saves a code block with newlines", async () => {
    const host = createMemoryHost({ file: fixtureFile("v3-text") });
    const first = mountEditor(host, { clock: () => 1700000000000 });
    const doc = await waitFor(() => first.target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelector("p"), "paragraph");
    doc.innerHTML = "<pre>uno<br>dos</pre><pre>tres\ncuatro</pre>";
    const saved = await first.component.saveNow();
    expect(saved.cancelled).toBe(false);
    const firstBytes = host.savedBytes();
    const opened = coreOpen(firstBytes);
    const codeOf = (json) => JSON.parse(json).blocks
      .filter((block) => block.type === "codeblock")
      .map((block) => block.children.map((run) => run.text ?? "").join(""));
    expect(codeOf(opened.docJson)).toEqual(["uno\ndos", "tres\ncuatro"]);
    expect(opened.markdown).toContain("uno\ndos");
    expect(opened.markdown).toContain("tres\ncuatro");

    const secondHost = createMemoryHost({ file: { path: "reabierta.carpi", bytes: firstBytes } });
    const second = mountEditor(secondHost, { clock: () => 1700000000000 });
    const reopened = await waitFor(() => second.target.querySelector(".doc"), "reopened editor");
    await waitFor(() => reopened.querySelectorAll("pre").length === 2, "reopened code blocks");
    const savedAgain = await second.component.saveNow();
    expect(savedAgain.cancelled).toBe(false);
    const reopenedOpened = coreOpen(secondHost.savedBytes());
    expect(codeOf(reopenedOpened.docJson)).toEqual(["uno\ndos", "tres\ncuatro"]);
    expect(reopenedOpened.markdown).toContain("uno\ndos");
    expect(reopenedOpened.markdown).toContain("tres\ncuatro");
  });

  it("typing then undo restores the previous text", async () => {
    const host = createMemoryHost({ file: fixtureFile("v3-text") });
    const { target } = mountEditor(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    await waitFor(() => doc.querySelector("p"), "paragraph");
    const original = doc.querySelector("p").textContent;
    placeCaretAt(doc.querySelector("p").firstChild, original.length);
    const capture = collectWindowErrors();
    try {
      typeSequence(doc, "X");
      await settle();
      expect(capture.messages()).toEqual([]);
      expect(doc.querySelector("p").textContent).toBe(`${original}X`);
      target.querySelector('.actions-bar button[title="Deshacer (Ctrl+Z)"]').click();
      await settle();
      expect(doc.querySelector("p").textContent).toBe(original);
    } finally {
      capture.stop();
    }
  });
});

describe("preferences in the editor", () => {
  afterEach(() => setLang("es"));

  async function withPreferences() {
    let text = null;
    const preferences = createPreferences({ read: async () => text, write: async (next) => { text = next; } });
    await preferences.load();
    const stop = followLanguage(preferences, { systemLang: () => "es" });
    const host = { ...createMemoryHost({ file: fixtureFile("v3-text") }), preferences };
    const { target } = mountEditor(host);
    const doc = await waitFor(() => target.querySelector(".doc p") && target.querySelector(".doc"), "editor");
    return { preferences, target, doc, stop };
  }

  it("has no preferences button when the host has no preferences", async () => {
    const { target } = mountEditor(createMemoryHost({ file: fixtureFile("v3-text") }));
    await waitFor(() => target.querySelector(".doc p"), "editor");
    expect(target.querySelector('button[title="Preferencias"]')).toBeNull();
  });

  it("opens and closes the dialog", async () => {
    const { target, stop } = await withPreferences();
    target.querySelector('button[title="Preferencias"]').click();
    const dialog = await waitFor(() => target.querySelector('[role="dialog"][aria-label="Preferencias"]'), "dialog");
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await waitFor(() => !target.querySelector('[role="dialog"]'), "closed dialog");
    stop();
  });

  it("changes the language of an open note without touching its content, its state or its undo history", async () => {
    const { preferences, target, doc, stop } = await withPreferences();
    const paragraph = doc.querySelector("p");
    paragraph.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: "o" }));
    paragraph.append(" cambio");
    paragraph.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "o" }));
    await settle();
    const html = doc.innerHTML;
    expect(target.querySelector('button[title="Guardar (Ctrl+S)"]')).not.toBeNull();
    expect(target.querySelector('button[title="Deshacer (Ctrl+Z)"]').disabled).toBe(false);
    await preferences.set("language", "en");
    await settle();
    expect(target.querySelector('button[title="Save (Ctrl+S)"]')).not.toBeNull();
    expect(target.querySelector('button[title="Undo (Ctrl+Z)"]').disabled).toBe(false);
    expect(target.querySelector(".doc")).toBe(doc);
    expect(doc.querySelector("p")).toBe(paragraph);
    expect(doc.innerHTML).toBe(html);
    stop();
  });

  it("translates the labels drawn inside the note", async () => {
    let text = null;
    const preferences = createPreferences({ read: async () => text, write: async (next) => { text = next; } });
    await preferences.load();
    const stop = followLanguage(preferences, { systemLang: () => "es" });
    const { target } = mountEditor({ ...createMemoryHost({ file: fixtureFile("v3-images") }), preferences });
    const chip = await waitFor(() => target.querySelector(".doc .nchip"), "chip");
    expect(chip.dataset.kind).toBe("Imagen");
    await preferences.set("language", "en");
    await settle();
    expect(chip.dataset.kind).toBe("Image");
    stop();
  });
});

describe("remapped shortcuts in the editor", () => {
  async function withShortcuts(shortcuts, options = {}) {
    let text = JSON.stringify({ shortcuts });
    const preferences = createPreferences({ read: async () => text, write: async (next) => { text = next; } });
    await preferences.load();
    const host = { ...createMemoryHost({ file: fixtureFile("v3-text"), ...options }), preferences };
    const { target } = mountEditor(host);
    const doc = await waitFor(() => target.querySelector(".doc p") && target.querySelector(".doc"), "editor");
    const paragraph = doc.querySelector("p");
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    const press = (key, code, extra = {}) => {
      const event = new KeyboardEvent("keydown", { key, code, ctrlKey: true, bubbles: true, cancelable: true, ...extra });
      paragraph.dispatchEvent(event);
      flushSync();
      return event;
    };
    return { host, preferences, target, doc, paragraph, press };
  }

  it("answers to the new combination, shows it and frees the old one", async () => {
    const { press, doc, target } = await withShortcuts({ bold: "Mod+J" });
    expect(target.querySelector('button[title="Negrita (Ctrl+J)"]')).not.toBeNull();
    const before = doc.querySelectorAll("b, strong").length;
    // The browser would apply its own bold: the old combination must do nothing at all.
    expect(press("b", "KeyB").defaultPrevented).toBe(true);
    expect(doc.querySelectorAll("b, strong").length).toBe(before);
    document.execCommand = vi.fn(() => true);
    try {
      press("j", "KeyJ");
      expect(document.execCommand).toHaveBeenCalledWith("bold", false, null);
    } finally {
      delete document.execCommand;
    }
  });

  it("applies a change at once and shows no key when there is none", async () => {
    const { preferences, target, press, doc } = await withShortcuts({});
    expect(target.querySelector('button[title="Itálica (Ctrl+I)"]')).not.toBeNull();
    await preferences.set("shortcuts", { italic: "" });
    await settle();
    expect(target.querySelector('button[title="Itálica"]')).not.toBeNull();
    press("i", "KeyI");
    expect(doc.querySelector("p").querySelector("i, em")).toBeNull();
    expect(target.querySelector('button[title="Guardar (Ctrl+S)"]')).not.toBeNull();
  });

  it("toggles the attachments, the history and the preferences only with an assigned key", async () => {
    const { press, target } = await withShortcuts({ attachments: "Mod+Alt+A", preferences: "F6" });
    press("a", "KeyA", { altKey: true });
    await waitFor(() => target.querySelector('button.on[title^="Imágenes y textos pegados"]'), "attachments");
    press("F6", "F6", { ctrlKey: false });
    await waitFor(() => target.querySelector('[role="dialog"][aria-label="Preferencias"]'), "preferences");
  });

  it("leaves save as and open to the host", async () => {
    const { press } = await withShortcuts({});
    expect(press("o", "KeyO").defaultPrevented).toBe(false);
    expect(press("S", "KeyS", { shiftKey: true }).defaultPrevented).toBe(false);
  });
});

describe("untitled note titles from the note path", () => {
  const TEXT = "Texto sin título";

  function untitledNote() {
    return storedZip([
      ["meta.json", JSON.stringify({ version: 3, title: "" })],
      ["doc.json", JSON.stringify({
        version: 3,
        title: "",
        blocks: [{ id: "p1", type: "paragraph", children: [textRun(TEXT)] }],
      })],
      ["note.md", TEXT],
    ]);
  }

  it.each([
    ["C:\\Users\\ana\\nota.carpi", "nota"],
    ["\\\\?\\C:\\Users\\ana\\nota.carpi", "nota"],
    ["/home/ana/nota.carpi", "nota"],
  ])("takes the title of an untitled note from %s without storing the path", async (path, expected) => {
    const host = createMemoryHost({ file: { path, bytes: untitledNote() } });
    const { target, component } = mountEditor(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor");
    const title = await waitFor(() => target.querySelector("input.title"), "title field");
    expect(title.value).toBe(expected);
    await waitFor(() => doc.querySelector("p"), "paragraph");
    doc.querySelector("p").textContent = "Cambio";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    const saved = await component.saveNow();
    expect(saved.cancelled).toBe(false);
    const opened = coreOpen(host.savedBytes());
    expect(opened.title).toBe(expected);
    expect(opened.markdown).not.toContain("Users");
    expect(opened.docJson).not.toContain("Users");
    expect(opened.meta).not.toContain("Users");
  });
});

