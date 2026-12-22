// Decodes a chip's image bytes and encodes the PNG that every system clipboard accepts.
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const FALLBACK_SIZE = { width: 1024, height: 768 };

interface ImageSource {
  bytes: Uint8Array;
  type?: string;
  width?: number;
  height?: number;
}

interface ImageEnv {
  document?: Document;
  URL?: Pick<typeof URL, "createObjectURL" | "revokeObjectURL">;
}

function isPng(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

function loadImage(doc: Document, url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = doc.createElement("img");
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("the image could not be decoded"));
    img.src = url;
  });
}

/**
 * Decodes image bytes to an element that can be drawn on a canvas. SVG is only ever loaded through
 * an `<img>`, so its scripts and external references stay inert.
 */
export async function decodeImage({ bytes, type, width = 0, height = 0 }: ImageSource, env: ImageEnv = {}) {
  const doc = env.document ?? globalThis.document;
  const urls = env.URL ?? globalThis.URL;
  const url = urls.createObjectURL(new Blob([bytes as BlobPart], { type }));
  try {
    const image = await loadImage(doc, url);
    // An SVG without intrinsic size reports zero in some engines.
    const natural = image.naturalWidth > 0 && image.naturalHeight > 0;
    const known = width > 0 && height > 0 ? { width, height } : FALLBACK_SIZE;
    const size = natural ? { width: image.naturalWidth, height: image.naturalHeight } : known;
    return { image, ...size };
  } finally {
    urls.revokeObjectURL(url);
  }
}

export async function encodeCanvas(canvas: HTMLCanvasElement, type: string = "image/png", quality: number | undefined = undefined): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  if (!blob) throw new Error("the image could not be encoded");
  return blob;
}

/** Returns PNG bytes unchanged and draws anything else on a canvas. */
export async function toPngBlob(source: ImageSource, env: ImageEnv = {}): Promise<Blob> {
  if (isPng(source.bytes)) return new Blob([source.bytes as BlobPart], { type: "image/png" });
  const { image, width, height } = await decodeImage(source, env);
  const canvas = (env.document ?? globalThis.document).createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  (canvas.getContext("2d") as CanvasRenderingContext2D).drawImage(image, 0, 0, width, height);
  return encodeCanvas(canvas);
}
