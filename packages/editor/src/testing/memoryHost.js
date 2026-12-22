// In-memory NoteHost for component and host-boundary tests. It only moves bytes and records calls.
import { getLang, t as packageT } from "@/i18n.ts";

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
    images: [],
    saves: [],
    staged: [],
    reads: [],
    picks: [],
    notices: [],
    confirms: [],
    written: [],
    opened: [],
    drafts: [],
    draftReads: 0,
    draftAssets: 0,
    openCancelled: 0,
  };
  const draftWrites = [];
  const draftStore = options.draftStore ?? null;
  let draftValue = draftStore ? draftStore.snapshot : (options.draft ?? null);
  const draftAssets = draftStore ? draftStore.assets : new Map();
  const readDraft = () => (draftStore ? draftStore.snapshot : draftValue);
  const writeDraft = (value) => {
    if (draftStore) draftStore.snapshot = value;
    else draftValue = value;
  };
  const drafts = options.drafts ?? {
    writes: draftWrites,
    async write(snapshot, assets = []) {
      draftWrites.push(snapshot);
      calls.drafts.push(snapshot);
      if (snapshot == null) {
        writeDraft(null);
        draftAssets.clear();
        return;
      }
      for (const asset of Array.isArray(assets) ? assets : []) {
        const key = asset?.key;
        if (!key) continue;
        let bytes = asset.bytes instanceof Uint8Array ? asset.bytes : null;
        if (!bytes && typeof asset.stagedName === "string") bytes = staged.get(asset.stagedName) ?? null;
        if (!bytes) bytes = staged.get(key) ?? null;
        if (!bytes) continue;
        draftAssets.set(key, bytes);
        calls.draftAssets += 1;
      }
      writeDraft(String(snapshot));
    },
    async read() {
      calls.draftReads += 1;
      return readDraft();
    },
    async restoreAsset({ key } = {}) {
      const bytes = draftAssets.get(key);
      if (!bytes) return null;
      const result = await host.bytes.stageAsset({ name: key, bytes });
      return { stagedName: result.stagedName, sizeBytes: result.sizeBytes ?? bytes.byteLength };
    },
    peek() {
      return readDraft();
    },
  };
  const features = {
    history: false,
    clipboardImage: false,
    clipboardImageWrite: false,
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
      async saveFile({ path, bytes, suggestedName }) {
        if (options.cancelSave) return { cancelled: true };
        const savedPath = path ?? suggestedName ?? "nota.capynote";
        const version = options.savedVersion ?? { mtimeMs: 2000 + calls.saves.length + 1, hash: "f".repeat(40) };
        const saved = { path: savedPath, bytes, version };
        calls.saves.push(saved);
        currentFile = { path: savedPath, bytes };
        return { path: savedPath, version };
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
        async writeImage(image) {
          calls.images.push(image);
          if (options.writeImageError) throw options.writeImageError;
          await image;
        },
        async readImage() {
          return clipboardImage;
        },
      },
      t: options.t ?? packageT,
      lang: options.lang ?? getLang(),
      notice(message) {
        calls.notices.push(String(message));
      },
      async confirm(request) {
        calls.confirms.push(request);
        if (confirmHandler) return confirmHandler(request);
        return confirmResult;
      },
      async openUrl(url) {
        calls.opened.push(url);
      },
      async openCancelled() {
        calls.openCancelled += 1;
      },
    },
    lang: options.lang ?? getLang(),
    drafts,
    features,
    actions: options.actions ?? [],
  };
  if (typeof options.drafts === "object" && !host.drafts) host.drafts = options.drafts;
  if (options.defaultFilename) host.system.defaultFilename = options.defaultFilename;
  if (options.exportSelection) host.system.exportSelection = options.exportSelection;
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
