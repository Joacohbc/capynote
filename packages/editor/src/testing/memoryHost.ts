// In-memory NoteHost for component and host-boundary tests. It only moves bytes and records calls.
import { getLang, t as packageT } from "@/i18n.ts";
import type {
  CheckpointRequest,
  ClipboardImage,
  ConfirmRequest,
  DraftAsset,
  HistoryCommit,
  HistoryStatus,
  JumpedNote,
  Language,
  NoteHost,
  NoteHostAction,
  NoteHostDrafts,
  NoteHostFeatures,
  NoteHostHistory,
  NoteHostSystem,
  NoteFile,
  PickedFile,
  SaveRequest,
  SaveResult,
  StagedAsset,
  Translate,
} from "@/host.ts";

type BytesInput = Uint8Array | ArrayBuffer | ArrayLike<number> | null | undefined;
type ConfirmHandler = (request: ConfirmRequest) => boolean | Promise<boolean>;
type ClipboardWriteImage = (image: Uint8Array | Blob | Promise<Blob>) => Promise<void>;

export interface FakeHistoryCalls {
  status: number;
  checkpoint: CheckpointRequest[];
  jump: string[];
}

export interface FakeHistory extends NoteHostHistory {
  calls: FakeHistoryCalls;
  state: HistoryStatus;
}

export function createFakeHistory(initial: Partial<HistoryStatus> = {}): FakeHistory {
  const state: HistoryStatus = {
    commits: [
      { id: "c1", message: "Primera versión", time: 1700000000000, trailers: [] },
    ],
    current: "c1",
    undo: null,
    redo: null,
    total: 1,
    ...initial,
  };
  const calls: FakeHistoryCalls = { status: 0, checkpoint: [], jump: [] };
  const history: FakeHistory = {
    calls,
    state,
    async status() {
      calls.status += 1;
      return state;
    },
    async checkpoint(request: CheckpointRequest) {
      calls.checkpoint.push(request);
      const id = `c${state.commits.length + 1}`;
      const commit: HistoryCommit = { id, message: request.message, time: request.clockMs ?? Date.now(), trailers: [] };
      state.commits = [...state.commits, commit];
      state.current = id;
      state.total = state.commits.length;
      return state;
    },
    async jump(id: string): Promise<JumpedNote> {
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

export interface MemoryHostDraftStore {
  snapshot: string | null;
  assets: Map<string, Uint8Array>;
}

export interface MemoryHostDrafts extends NoteHostDrafts {
  writes: (string | null)[];
  write(snapshot: string | null, assets?: DraftAsset[]): Promise<void>;
  read(): Promise<string | null>;
  restoreAsset(descriptor: { key: string; name?: string }): Promise<StagedAsset | null>;
  peek(): string | null;
}

export interface MemoryHostSavedFile {
  path: string;
  bytes: Uint8Array;
  version: unknown;
}

export interface MemoryHostStagedFile {
  name: string;
  bytes: Uint8Array;
  stagedName: string;
}

export interface MemoryHostCalls {
  open: number;
  images: Parameters<ClipboardWriteImage>[0][];
  saves: MemoryHostSavedFile[];
  staged: MemoryHostStagedFile[];
  reads: string[];
  picks: (Record<string, unknown> | undefined)[];
  notices: string[];
  confirms: ConfirmRequest[];
  written: string[];
  opened: string[];
  drafts: (string | null)[];
  draftReads: number;
  draftAssets: number;
  openCancelled: number;
}

export interface MemoryHost extends NoteHost {
  calls: MemoryHostCalls;
  staged: Map<string, Uint8Array>;
  queuePick(files: PickedFile | PickedFile[]): void;
  setFile(file: NoteFile | null): void;
  savedBytes(): Uint8Array | null;
  setConfirm(result: boolean): void;
  setConfirmHandler(handler: ConfirmHandler | null): void;
  setClipboardImage(image: ClipboardImage | null): void;
  drafts: MemoryHostDrafts;
}

export interface MemoryHostOptions {
  file?: NoteFile | null;
  clipboardText?: string;
  clipboardImage?: ClipboardImage | null;
  confirmResult?: boolean;
  confirmHandler?: ConfirmHandler | null;
  features?: Partial<NoteHostFeatures>;
  history?: NoteHostHistory | null;
  drafts?: MemoryHostDrafts;
  draft?: string | null;
  draftStore?: MemoryHostDraftStore | null;
  actions?: NoteHostAction[];
  lang?: Language;
  t?: Translate;
  defaultFilename?: NoteHostSystem["defaultFilename"];
  exportSelection?: NoteHostSystem["exportSelection"];
  copyAsExport?: NoteHostSystem["copyAsExport"];
  saveExport?: NoteHostSystem["saveExport"];
  print?: NoteHostSystem["print"];
  cancelSave?: boolean;
  savedVersion?: unknown;
  writeImageError?: unknown;
}

export function createMemoryHost(options: MemoryHostOptions = {}): MemoryHost {
  let currentFile: { path: string; bytes: Uint8Array } | null = options.file ? {
    path: options.file.path ?? "nota.capynote",
    bytes: toBytes(options.file.bytes),
  } : null;
  let seq = 0;
  const staged = new Map<string, Uint8Array>();
  const pickQueue: PickedFile[][] = [];
  let clipboardText = options.clipboardText ?? "";
  let clipboardImage = options.clipboardImage ?? null;
  let confirmResult = options.confirmResult ?? true;
  let confirmHandler: ConfirmHandler | null = options.confirmHandler ?? null;
  const calls: MemoryHostCalls = {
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
  const draftWrites: (string | null)[] = [];
  const draftStore: MemoryHostDraftStore | null = options.draftStore ?? null;
  let draftValue: string | null = draftStore ? draftStore.snapshot : (options.draft ?? null);
  const draftAssets: Map<string, Uint8Array> = draftStore ? draftStore.assets : new Map<string, Uint8Array>();
  const readDraft = (): string | null => (draftStore ? draftStore.snapshot : draftValue);
  const writeDraft = (value: string | null): void => {
    if (draftStore) draftStore.snapshot = value;
    else draftValue = value;
  };
  const drafts: MemoryHostDrafts = options.drafts ?? {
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
    async restoreAsset({ key }: { key?: string; name?: string } = {}) {
      const bytes = draftAssets.get(key as string);
      if (!bytes) return null;
      const result = await host.bytes.stageAsset({ name: key as string, bytes });
      return { stagedName: result.stagedName, sizeBytes: result.sizeBytes ?? bytes.byteLength };
    },
    peek() {
      return readDraft();
    },
  };
  const features: NoteHostFeatures = {
    history: false,
    clipboardImage: false,
    clipboardImageWrite: false,
    nativeConfirm: false,
    ...(options.features ?? {}),
  };
  const host: MemoryHost = {
    calls,
    staged,
    queuePick(files: PickedFile | PickedFile[]) {
      pickQueue.push(Array.isArray(files) ? files : [files]);
    },
    setFile(file: NoteFile | null) {
      currentFile = file ? { path: file.path ?? "nota.capynote", bytes: toBytes(file.bytes) } : null;
    },
    savedBytes(): Uint8Array | null {
      return calls.saves[calls.saves.length - 1]?.bytes ?? null;
    },
    setConfirm(result: boolean) {
      confirmResult = result;
      confirmHandler = null;
    },
    setConfirmHandler(handler: ConfirmHandler | null) {
      confirmHandler = handler;
    },
    setClipboardImage(image: ClipboardImage | null) {
      clipboardImage = image;
    },
    bytes: {
      async openFile() {
        calls.open += 1;
        return currentFile ? { path: currentFile.path, bytes: currentFile.bytes } : null;
      },
      async saveFile({ path, bytes, suggestedName }: SaveRequest): Promise<SaveResult> {
        if (options.cancelSave) return { cancelled: true };
        const savedPath = path ?? suggestedName ?? "nota.capynote";
        const version = options.savedVersion ?? { mtimeMs: 2000 + calls.saves.length + 1, hash: "f".repeat(40) };
        const saved: MemoryHostSavedFile = { path: savedPath, bytes, version };
        calls.saves.push(saved);
        currentFile = { path: savedPath, bytes };
        return { path: savedPath, version };
      },
      async stageAsset({ name, bytes, blob }: PickedFile): Promise<StagedAsset> {
        const data = blob ? new Uint8Array(await blob.arrayBuffer()) : toBytes(bytes);
        seq += 1;
        const stagedName = `staged-${seq}-${name}`;
        staged.set(stagedName, data);
        calls.staged.push({ name, bytes: data, stagedName });
        return { stagedName, sizeBytes: data.byteLength };
      },
      async readAsset(stagedName: string): Promise<Uint8Array> {
        calls.reads.push(stagedName);
        const bytes = staged.get(stagedName);
        if (!bytes) throw new Error(`no se encontró ${stagedName}`);
        return bytes;
      },
      async pickFile(pickOptions?: Record<string, unknown>) {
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
        async writeText(text: string) {
          clipboardText = String(text);
          calls.written.push(clipboardText);
        },
        async writeImage(image: Parameters<ClipboardWriteImage>[0]) {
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
      notice(message: string) {
        calls.notices.push(String(message));
      },
      async confirm(request: ConfirmRequest) {
        calls.confirms.push(request);
        if (confirmHandler) return confirmHandler(request);
        return confirmResult;
      },
      async openUrl(url: string) {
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
  if (options.copyAsExport) host.system.copyAsExport = options.copyAsExport;
  if (options.saveExport) host.system.saveExport = options.saveExport;
  if (options.print) host.system.print = options.print;
  if (options.history || features.history) {
    host.history = options.history ?? createFakeHistory();
  }
  return host;
}

function toBytes(value: BytesInput): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return new Uint8Array(value ?? []);
}
