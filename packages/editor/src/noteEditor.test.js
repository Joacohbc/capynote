// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flushSync, mount, tick, unmount } from "svelte";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import ChipView from "@/ChipView.svelte";
import { defaultCore, initCore, open as coreOpen, bundleBytes } from "@/core.js";
import { t } from "@/i18n.js";
import NoteEditor from "@/NoteEditor.svelte";
import { createFakeHistory, createMemoryHost } from "@/testing/memoryHost.js";

const packageDir = join(import.meta.dirname, "..");
const fixturesDir = join(packageDir, "../../crates/capynote-core/tests/fixtures");
const wasmBytes = readFileSync(join(packageDir, "../core-wasm/pkg/capynote_core_wasm_bg.wasm"));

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

function fixtureFile(caseName, path = `${caseName}.capynote`) {
  return {
    path,
    bytes: new Uint8Array(readFileSync(join(fixturesDir, caseName, "expected.capynote"))),
  };
}

function mountEditor(host, props = {}) {
  const target = document.createElement("div");
  document.body.appendChild(target);
  const component = mount(NoteEditor, { target, props: { host, ...props } });
  mounted.push({ component, target });
  return { target, component };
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

describe("NoteEditor with a memory NoteHost", () => {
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

    const secondHost = createMemoryHost({ file: { path: "v3-text.capynote", bytes: first } });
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
    const host = createMemoryHost({ file: { path: "futura.capynote", bytes: v5 } });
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
