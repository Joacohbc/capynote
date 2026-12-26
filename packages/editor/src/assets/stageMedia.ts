// Staging of a new attachment: the host keeps its bytes and the asset store its name and size.
import { extensionOf } from "@/assets/media.ts";
import { mediaOf } from "@/document/formatLimits.ts";
import { readImageDimensionsFromBytes } from "@/document/imageSize.ts";
import type { AssetStore } from "@/assets/assetStore.ts";
import type { StageFileInput, StagedMediaFile } from "@/editor/types.ts";
import type { NoteHost } from "@/host.ts";

const HEAD_BYTES = 65536;

function isBlobLike(value: Blob | undefined): value is Blob {
  return Boolean(value)
    && typeof value === "object"
    && typeof value.slice === "function"
    && typeof value.arrayBuffer === "function"
    && typeof value.size === "number";
}

async function headBytesOf({ bytes, blob, headBytes }: { bytes?: Uint8Array; blob?: Blob; headBytes?: Uint8Array }): Promise<Uint8Array> {
  if (headBytes instanceof Uint8Array) return headBytes;
  if (bytes instanceof Uint8Array) return bytes.subarray(0, HEAD_BYTES);
  if (isBlobLike(blob)) return new Uint8Array(await blob.slice(0, HEAD_BYTES).arrayBuffer());
  return new Uint8Array();
}

/** Hands a new attachment to the host and reads its size in pixels from its first bytes. */
export async function stageMedia(
  { name, bytes, blob, sizeBytes: declaredSize, headBytes }: StageFileInput & { headBytes?: Uint8Array },
  { bytes: hostBytes, assetStore, noticeFor }: { bytes: NoteHost["bytes"]; assetStore: AssetStore; noticeFor: (name: string) => Promise<void> },
): Promise<StagedMediaFile> {
  const payload = isBlobLike(blob) ? { blob } : { bytes };
  const staged = await hostBytes.stageAsset({ name, ...payload });
  const stagedName = typeof staged === "string" ? staged : staged?.stagedName;
  if (!stagedName) throw new Error("el host no devolvió stagedName");
  const fallbackSize = Number(declaredSize) || bytes?.byteLength || (isBlobLike(blob) ? blob.size : 0);
  const sizeBytes = Number(typeof staged === "object" ? staged?.sizeBytes : undefined) || fallbackSize;
  assetStore.addStaged({ stagedName, assetName: name, sizeBytes });
  await noticeFor(name);
  const dims = mediaOf(name) === "image"
    ? readImageDimensionsFromBytes(await headBytesOf({ bytes, blob, headBytes }), extensionOf(name))
    : { width: 0, height: 0 };
  return { stagedName, sizeBytes, dims };
}
