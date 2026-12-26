// Drafts of a note: what is stored while it has unsaved changes, when it is written and how it is
// read back. The host keeps them; an old draft or one with missing attachments is never restored.
import { listImageChips } from "@/document/blocks.ts";
import { hydrateDocJson, serializeDocJson } from "@/document/docJson.ts";
import { collectPayloadAssets } from "@/document/payload.ts";
import type { AssetStore } from "@/assets/assetStore.ts";
import type { ChipImage, Fields, NoteDoc } from "@/document/model.ts";
import type { DraftAsset, NoteHost, NoteHostDrafts, StagedAsset } from "@/host.ts";

const DRAFT_DELAY_MS = 700;

export interface DraftPayload {
  snapshot: string;
  hostAssets: DraftAsset[];
}

interface DraftsHook {
  write?: (snapshot: string | null, assets?: DraftAsset[]) => void | Promise<void> | undefined;
  read?: () => Promise<string | null> | undefined;
  restoreAsset?: NoteHostDrafts["restoreAsset"];
}

/** Where an attachment of a draft was, as `buildDraft` wrote it. */
interface DraftDescriptor {
  exportName: string;
  kind: string;
  assetName: string;
  sizeBytes: number;
  key?: string;
  archivePath?: string;
  index?: number;
}

interface DraftSource {
  title: string;
  meta: Fields;
  sourceVersion: number;
  fileVersion: unknown;
  assetStore: AssetStore | null;
}

interface DraftWriterOptions {
  hook: () => DraftsHook | null;
  build: () => DraftPayload | null;
  isReadOnly: () => boolean;
  isDiscarded: () => boolean;
}

/** Draft storage of the host, whichever of its two forms it has. */
export function draftsHookOf(host: NoteHost): DraftsHook | null {
  if (host?.drafts && (typeof host.drafts.write === "function" || typeof host.drafts.read === "function")) {
    return host.drafts;
  }
  const legacy = host?.system?.draft;
  if (legacy) {
    return {
      write: (snapshot: string | null) => legacy.save?.(snapshot),
      read: () => legacy.load?.(),
    };
  }
  return null;
}

/** What a draft stores: the note as text and where each of its attachments can be found again. */
export function buildDraft(doc: Partial<NoteDoc>, { title, meta, sourceVersion, fileVersion, assetStore }: DraftSource): DraftPayload {
  const descriptors: DraftDescriptor[] = [];
  const hostAssets: DraftAsset[] = [];
  for (const asset of collectPayloadAssets(doc)) {
    const record = assetStore?.recordOf(asset.stagedName);
    if (!record) continue;
    if (record.kind === "archive") {
      descriptors.push({
        exportName: asset.exportName,
        kind: "archive",
        assetName: record.name,
        archivePath: record.archivePath ?? `assets/${record.name}`,
        index: record.index,
        sizeBytes: record.sizeBytes,
      });
      continue;
    }
    const key = record.kind === "memory"
      ? (record.hostStagedName ?? record.stagedName)
      : (record.stagedName ?? asset.stagedName);
    if (!key) continue;
    descriptors.push({
      exportName: asset.exportName,
      kind: "host",
      assetName: record.name,
      key,
      sizeBytes: record.sizeBytes,
    });
    hostAssets.push({
      key,
      name: record.name,
      sizeBytes: record.sizeBytes,
      ...(record.kind === "memory" && !record.hostStagedName && record.bytes ? { bytes: record.bytes } : {}),
    });
  }
  const snapshot = JSON.stringify({
    version: 2,
    title,
    docJson: serializeDocJson(doc),
    meta: JSON.stringify(meta ?? {}),
    sourceVersion,
    fileVersion,
    assets: descriptors,
  });
  return { snapshot, hostAssets };
}

/** Writes drafts one at a time and in order: a write that a newer one replaces is skipped. */
export function createDraftWriter({ hook, build, isReadOnly, isDiscarded }: DraftWriterOptions) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let isPending = false;
  let lastSeq = 0;
  let chain = Promise.resolve();

  function stopTimer(): void {
    clearTimeout(timer as ReturnType<typeof setTimeout>);
    timer = null;
  }

  function enqueue(snapshot: string | null, hostAssets: DraftAsset[] | null = null): Promise<void> {
    const seq = ++lastSeq;
    const run = async (): Promise<void> => {
      if (seq !== lastSeq) return;
      const drafts = hook();
      if (!drafts?.write || isDiscarded() && snapshot !== null) return;
      try {
        await drafts.write(snapshot, snapshot === null ? undefined : hostAssets ?? undefined);
      } catch {}
    };
    chain = chain.then(run, run);
    return chain;
  }

  async function write(data: DraftPayload | null = null): Promise<void> {
    stopTimer();
    const drafts = hook();
    if (!drafts?.write) return;
    isPending = false;
    const payload = data ?? build();
    if (!payload) return;
    await enqueue(payload.snapshot, payload.hostAssets);
  }

  async function clear(): Promise<void> {
    stopTimer();
    isPending = false;
    const drafts = hook();
    if (!drafts?.write) return;
    await enqueue(null, null);
  }

  function schedule(): void {
    const drafts = hook();
    if (!drafts?.write || isReadOnly() || isDiscarded()) return;
    isPending = true;
    stopTimer();
    timer = setTimeout(() => { void write(); }, DRAFT_DELAY_MS);
  }

  function flushPending(): void {
    if (isDiscarded() || !isPending) return;
    void write();
  }

  return {
    get isPending(): boolean { return isPending; },
    schedule,
    write,
    clear,
    flushPending,
    stopTimer,
    cancel(): void {
      isPending = false;
      stopTimer();
    },
  };
}

function rawChipRefCounts(docJson: string): { chips: number; files: number } {
  try {
    const parsed: Fields = JSON.parse(docJson);
    let chips = 0;
    let files = 0;
    const visitNodes = (nodes: unknown): void => {
      for (const node of Array.isArray(nodes) ? nodes : []) {
        if (node?.type === "chip" || node?.type === "image") {
          chips += 1;
          if (Array.isArray(node.files)) files += node.files.length;
        }
      }
    };
    for (const block of Array.isArray(parsed?.blocks) ? parsed.blocks : []) {
      if (block?.type === "table" && Array.isArray(block.rows)) {
        for (const row of block.rows) for (const cell of Array.isArray(row) ? row : []) visitNodes(cell);
      } else {
        visitNodes(block?.children ?? block?.runs);
      }
    }
    return { chips, files };
  } catch {
    return { chips: -1, files: -1 };
  }
}

export function parseDraft(raw: unknown): (Fields & { docJson: string }) | null {
  if (!raw || typeof raw !== "string") return null;
  let snapshot: Fields;
  try {
    snapshot = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!snapshot || typeof snapshot !== "object" || typeof snapshot.docJson !== "string") return null;
  return snapshot as Fields & { docJson: string };
}

/** Attachments of a draft by their name in the archive, or null when one can no longer be read. */
export async function draftAssetLookup(descriptors: readonly DraftDescriptor[], assetStore: AssetStore, host: NoteHost): Promise<Map<string, Partial<ChipImage>> | null> {
  const lookup = new Map<string, Partial<ChipImage>>();
  for (const descriptor of descriptors) {
    if (!descriptor || typeof descriptor.exportName !== "string") return null;
    let stagedName: string | null = null;
    let record: ReturnType<AssetStore["recordOf"]> = null;
    if (descriptor.kind === "archive") {
      const match = assetStore.resolveArchive({
        index: descriptor.index as number,
        assetName: descriptor.assetName,
        archivePath: descriptor.archivePath,
      });
      if (!match) return null;
      stagedName = match.stagedName;
      record = match.record;
    } else if (descriptor.kind === "host") {
      const key = descriptor.key;
      if (!key) return null;
      record = assetStore.recordOf(key);
      if (record) stagedName = key;
      if (!stagedName && typeof host?.drafts?.restoreAsset === "function") {
        let restored: StagedAsset | string | null = null;
        try { restored = await host.drafts.restoreAsset({ key, name: descriptor.assetName }); } catch {}
        const restoredName = typeof restored === "string" ? restored : restored?.stagedName;
        const sizeBytes = Number((restored as StagedAsset | null)?.sizeBytes) || Number(descriptor.sizeBytes) || 0;
        if (restoredName) {
          assetStore.addStaged({ stagedName: restoredName, assetName: descriptor.assetName, sizeBytes });
          stagedName = restoredName;
          record = assetStore.recordOf(stagedName);
        }
      }
      if (!stagedName && typeof host?.bytes?.readAsset === "function") {
        try {
          const bytes = await host.bytes.readAsset(key);
          if (typeof host.bytes.stageAsset === "function") {
            const staged = await host.bytes.stageAsset({ name: descriptor.assetName, bytes });
            const restoredName = typeof staged === "string" ? staged : staged?.stagedName;
            const sizeBytes = Number(staged?.sizeBytes) || bytes.byteLength;
            if (restoredName) {
              assetStore.addStaged({ stagedName: restoredName, assetName: descriptor.assetName, sizeBytes });
              stagedName = restoredName;
              record = assetStore.recordOf(stagedName);
            }
          } else {
            stagedName = key;
            record = assetStore.recordOf(stagedName as string);
          }
        } catch {}
      }
    }
    if (!stagedName) return null;
    const entry = {
      assetName: descriptor.assetName || record?.name || "file",
      stagedName,
      relPath: stagedName,
      width: 0,
      height: 0,
      sizeBytes: Number(descriptor.sizeBytes) || record?.sizeBytes || 0,
    };
    lookup.set(`assets/${descriptor.exportName}`, entry);
    if (descriptor.assetName && !lookup.has(descriptor.assetName)) lookup.set(descriptor.assetName, entry);
  }
  return lookup;
}

/** The note of a draft, or null when it cannot be read or lost some chip or file. */
export function hydrateDraft(docJson: string, lookup: Map<string, Partial<ChipImage>>): NoteDoc | null {
  let doc: NoteDoc;
  try {
    doc = hydrateDocJson(docJson, lookup);
  } catch {
    return null;
  }
  const expected = rawChipRefCounts(docJson);
  const chips = listImageChips(doc.blocks);
  const hydratedFiles = chips.reduce((total, chip) => total + (chip.image.files?.length ?? 0), 0);
  if (expected.chips >= 0 && (chips.length !== expected.chips || hydratedFiles !== expected.files)) return null;
  return doc;
}
