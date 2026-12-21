// Turns a chip's image bytes into the PNG that every system clipboard accepts.
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const FALLBACK_SIZE = { width: 1024, height: 768 };

function isPng(bytes) {
  return PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

function loadImage(doc, url) {
  return new Promise((resolve, reject) => {
    const img = doc.createElement("img");
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("the image could not be decoded"));
    img.src = url;
  });
}

/**
 * Returns PNG bytes unchanged and draws anything else on a canvas. SVG is only ever loaded through
 * an `<img>`, so its scripts and external references stay inert.
 */
export async function toPngBlob({ bytes, type, width = 0, height = 0 }, env = {}) {
  const doc = env.document ?? globalThis.document;
  const urls = env.URL ?? globalThis.URL;
  if (isPng(bytes)) return new Blob([bytes], { type: "image/png" });
  const url = urls.createObjectURL(new Blob([bytes], { type }));
  try {
    const img = await loadImage(doc, url);
    // An SVG without intrinsic size reports zero in some engines.
    const natural = img.naturalWidth > 0 && img.naturalHeight > 0;
    const known = width > 0 && height > 0 ? { width, height } : FALLBACK_SIZE;
    const size = natural ? { width: img.naturalWidth, height: img.naturalHeight } : known;
    const canvas = doc.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    canvas.getContext("2d").drawImage(img, 0, 0, size.width, size.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("the image could not be encoded as PNG");
    return blob;
  } finally {
    urls.revokeObjectURL(url);
  }
}
