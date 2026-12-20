// In-memory NoteHost for component and host-boundary tests. It only moves bytes and records calls.
import { t as packageT } from "@/i18n.js";

export function createFakeHistory(initial = {}) {
  const state = {
    commits: [
      { id: "c1", message: "Primera versión", time: 1700000000000, trailers: [] },
    ],
    current: "c1",
    undo: null,
    redo: null,
    total: 1,
    ...initial,
  };
  const calls = { status: 0, checkpoint: [], jump: [] };
  const history = {
    calls,
    state,
    async status() {
      calls.status += 1;
      return state;
    },
    async checkpoint(request) {
      calls.checkpoint.push(request);
      const id = `c${state.commits.length + 1}`;
      const commit = { id, message: request.message, time: request.clockMs ?? Date.now(), trailers: [] };
      state.commits = [...state.commits, commit];
      state.current = id;
      state.total = state.commits.length;
      return state;
    },
    async jump(id) {
      calls.jump.push(id);
      return {
        markdown: "# Restaurada\n",
        docJson: JSON.stringify({ version: 3, title: "Restaurada", blocks: [{ id: "r1", type: "paragraph", children: [] }] }),
        meta: JSON.stringify({ version: 3, title: "Restaurada" }),
        title: "Restaurada",
        sourceVersion: 3,
        assets: [],
      };
    },
  };
  return history;
}

export function createMemoryHost(options = {}) {
  let currentFile = options.file ? {
    path: options.file.path ?? "nota.capynote",
    bytes: toBytes(options.file.bytes),
  } : null;
  let seq = 0;
  const staged = new Map();
  const pickQueue = [];
  let clipboardText = options.clipboardText ?? "";
  let clipboardImage = options.clipboardImage ?? null;
  let confirmResult = options.confirmResult ?? true;
  let confirmHandler = options.confirmHandler ?? null;
  const calls = {
    open: 0,
    saves: [],
    staged: [],
    reads: [],
    picks: [],
    notices: [],
    confirms: [],
    written: [],
  };
  const features = {
    history: false,
    clipboardImage: false,
    nativeConfirm: false,
    ...(options.features ?? {}),
  };
  const host = {
    calls,
    staged,
    queuePick(files) {
      pickQueue.push(Array.isArray(files) ? files : [files]);
    },
    setFile(file) {
      currentFile = file ? { path: file.path ?? "nota.capynote", bytes: toBytes(file.bytes) } : null;
    },
    savedBytes() {
      return calls.saves[calls.saves.length - 1]?.bytes ?? null;
    },
    setConfirm(result) {
      confirmResult = result;
      confirmHandler = null;
    },
    setConfirmHandler(handler) {
      confirmHandler = handler;
    },
    setClipboardImage(image) {
      clipboardImage = image;
    },
    bytes: {
      async openFile() {
        calls.open += 1;
        return currentFile ? { path: currentFile.path, bytes: currentFile.bytes } : null;
      },
      async saveFile({ path, bytes }) {
        const saved = { path, bytes };
        calls.saves.push(saved);
        currentFile = { path, bytes };
        return { path };
      },
      async stageAsset({ name, bytes, blob }) {
        const data = blob ? new Uint8Array(await blob.arrayBuffer()) : toBytes(bytes);
        seq += 1;
        const stagedName = `staged-${seq}-${name}`;
        staged.set(stagedName, data);
        calls.staged.push({ name, bytes: data, stagedName });
        return { stagedName, sizeBytes: data.byteLength };
      },
      async readAsset(stagedName) {
        calls.reads.push(stagedName);
        const bytes = staged.get(stagedName);
        if (!bytes) throw new Error(`no se encontró ${stagedName}`);
        return bytes;
      },
      async pickFile(pickOptions) {
        calls.picks.push(pickOptions);
        const next = pickQueue.shift() ?? [];
        return next.map((file) => ({ name: file.name, bytes: toBytes(file.bytes) }));
      },
    },
    system: {
      clipboard: {
        async readText() {
          return clipboardText;
        },
        async writeText(text) {
          clipboardText = String(text);
          calls.written.push(clipboardText);
        },
        async readImage() {
          return clipboardImage;
        },
      },
      t: options.t ?? packageT,
      notice(message) {
        calls.notices.push(String(message));
      },
      async confirm(request) {
        calls.confirms.push(request);
        if (confirmHandler) return confirmHandler(request);
        return confirmResult;
      },
    },
    features,
    actions: options.actions ?? [],
  };
  if (options.history || features.history) {
    host.history = options.history ?? createFakeHistory();
  }
  return host;
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return new Uint8Array(value ?? []);
}
