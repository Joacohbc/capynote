// History of a single attachment: which checkpoints belong to it and how to read it from one.
import { listImageChips } from "@/document/blocks.ts";
import { forEachRawChip, hydrateDocJson, isReadOnlyVersion } from "@/document/docJson.ts";
import type { NoteHostHistory, HistoryCommit, Trailer } from "@/host.ts";
import type { ChipImage, Fields } from "@/document/model.ts";

const ASSET_TRAILER = "Asset";
const ASSET_PREFIX = "assets/";

export const assetTrailers = (chipId: string): Trailer[] => [{ key: ASSET_TRAILER, value: chipId }];

const belongsTo = (commit: HistoryCommit, chipId: string): boolean => commit.trailers.some(({ key, value }) => key === ASSET_TRAILER && value === chipId);

/**
 * Checkpoints of an attachment, newest first. The one before its first edit goes last, because it
 * holds the attachment as it was until then.
 */
export function assetCommits(commits: readonly HistoryCommit[], chipId: string): HistoryCommit[] {
  const oldest = commits.findLastIndex((commit) => belongsTo(commit, chipId));
  return commits.filter((commit, index) => belongsTo(commit, chipId) || (oldest >= 0 && index === oldest + 1));
}

function assetNamesOf(doc: unknown, chipId: string): string[] {
  const names = new Set<string>();
  forEachRawChip((doc as Fields | null | undefined)?.blocks, (chip) => {
    if (String(chip.id) !== chipId) return;
    for (const file of [chip, ...(Array.isArray(chip.files) ? chip.files : [])]) {
      const path: unknown = file?.archivePath;
      if (typeof path === "string" && path.startsWith(ASSET_PREFIX)) names.add(path.slice(ASSET_PREFIX.length));
    }
  });
  return [...names];
}

/**
 * Image of a chip as it was in a checkpoint, with its files staged by the host. Null when the
 * checkpoint does not have it or a newer version wrote it.
 */
export async function readAssetVersion(history: Required<Pick<NoteHostHistory, "readDoc" | "stageAssets">>, commitId: string, chipId: string) {
  const docJson = await history.readDoc(commitId);
  if (!docJson || isReadOnlyVersion(docJson)) return null;
  const doc: unknown = JSON.parse(docJson);
  const names = assetNamesOf(doc, chipId);
  if (!names.length) return null;
  const staged = await history.stageAssets(commitId, names);
  const lookup = new Map<string, Partial<ChipImage>>(staged.map(({ name, stagedName, sizeBytes }): [string, Partial<ChipImage>] => (
    [ASSET_PREFIX + name, { assetName: name, stagedName, relPath: stagedName, sizeBytes }]
  )));
  const chip = listImageChips(hydrateDocJson(doc, lookup).blocks).find(({ id }) => id === chipId);
  return chip ? { image: chip.image, staged } : null;
}
