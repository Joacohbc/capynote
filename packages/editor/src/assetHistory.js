// History of a single attachment: which checkpoints belong to it and how to read it from one.
import { forEachRawChip, hydrateDocJson, isReadOnlyVersion, listImageChips } from "@/doc.js";

const ASSET_TRAILER = "Asset";
const ASSET_PREFIX = "assets/";

export const assetTrailers = (chipId) => [{ key: ASSET_TRAILER, value: chipId }];

const belongsTo = (commit, chipId) => commit.trailers.some(({ key, value }) => key === ASSET_TRAILER && value === chipId);

/**
 * Checkpoints of an attachment, newest first. The one before its first edit goes last, because it
 * holds the attachment as it was until then.
 */
export function assetCommits(commits, chipId) {
  const oldest = commits.findLastIndex((commit) => belongsTo(commit, chipId));
  return commits.filter((commit, index) => belongsTo(commit, chipId) || (oldest >= 0 && index === oldest + 1));
}

function assetNamesOf(doc, chipId) {
  const names = new Set();
  forEachRawChip(doc?.blocks, (chip) => {
    if (String(chip.id) !== chipId) return;
    for (const file of [chip, ...(Array.isArray(chip.files) ? chip.files : [])]) {
      const path = file?.archivePath;
      if (typeof path === "string" && path.startsWith(ASSET_PREFIX)) names.add(path.slice(ASSET_PREFIX.length));
    }
  });
  return [...names];
}

/**
 * Image of a chip as it was in a checkpoint, with its files staged by the host. Null when the
 * checkpoint does not have it or a newer version wrote it.
 */
export async function readAssetVersion(history, commitId, chipId) {
  const docJson = await history.readDoc(commitId);
  if (!docJson || isReadOnlyVersion(docJson)) return null;
  const doc = JSON.parse(docJson);
  const names = assetNamesOf(doc, chipId);
  if (!names.length) return null;
  const staged = await history.stageAssets(commitId, names);
  const lookup = new Map(staged.map(({ name, stagedName, sizeBytes }) => (
    [ASSET_PREFIX + name, { assetName: name, stagedName, relPath: stagedName, sizeBytes }]
  )));
  const chip = listImageChips(hydrateDocJson(doc, lookup).blocks).find(({ id }) => id === chipId);
  return chip ? { image: chip.image, staged } : null;
}
