// Size of an image, read from its first bytes.
import type { Name } from "@/document/model.ts";

export function fitImageDimensions(width: unknown, height: unknown, maxW = 560, maxH = 340) {
  const w = Number(width) > 0 ? Number(width) : maxW;
  const h = Number(height) > 0 ? Number(height) : maxH;
  const scale = Math.min(1, maxW / w, maxH / h);
  return { w: Math.max(48, Math.round(w * scale)), h: Math.max(48, Math.round(h * scale)) };
}

function readU16BE(b: Uint8Array, off: number) { return (b[off] << 8) | b[off + 1]; }
function readU16LE(b: Uint8Array, off: number) { return b[off] | (b[off + 1] << 8); }
function readU32BE(b: Uint8Array, off: number) { return ((b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]) >>> 0; }
function readU32LE(b: Uint8Array, off: number) { return (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0; }

export function readImageDimensionsFromBytes(bytes: Uint8Array | null | undefined, ext: Name) {
  const fallback = { width: 640, height: 400 };
  if (!bytes || bytes.length < 16) return fallback;
  const lower = String(ext ?? "").toLowerCase();

  if (lower === "png" && bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    const w = readU32BE(bytes, 16);
    const h = readU32BE(bytes, 20);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  if (lower === "gif" && bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49) {
    const w = readU16LE(bytes, 6);
    const h = readU16LE(bytes, 8);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  if (lower === "bmp" && bytes.length >= 26 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    const w = readU32LE(bytes, 18);
    const h = Math.abs(readU32LE(bytes, 22) | 0);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  if (lower === "webp" && bytes.length >= 30 && bytes[0] === 0x52 && bytes[8] === 0x57) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk === "VP8X" && bytes.length >= 30) {
      const w = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const h = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      if (w > 0 && h > 0) return { width: w, height: h };
    }
    if (chunk === "VP8 " && bytes.length >= 30) {
      const w = readU16LE(bytes, 26) & 0x3fff;
      const h = readU16LE(bytes, 28) & 0x3fff;
      if (w > 0 && h > 0) return { width: w, height: h };
    }
    if (chunk === "VP8L" && bytes.length >= 25) {
      const bits = readU32LE(bytes, 21);
      const w = (bits & 0x3fff) + 1;
      const h = ((bits >> 14) & 0x3fff) + 1;
      if (w > 0 && h > 0) return { width: w, height: h };
    }
  }
  if ((lower === "jpg" || lower === "jpeg") && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) { i += 1; continue; }
      const marker = bytes[i + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        const h = readU16BE(bytes, i + 5);
        const w = readU16BE(bytes, i + 7);
        if (w > 0 && h > 0) return { width: w, height: h };
        break;
      }
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x00) { i += 2; continue; }
      const segLen = readU16BE(bytes, i + 2);
      if (segLen < 2) break;
      i += 2 + segLen;
    }
  }
  if (lower === "svg") {
    let txt = "";
    const limit = Math.min(bytes.length, 4096);
    for (let i = 0; i < limit; i++) txt += String.fromCharCode(bytes[i]);
    const vb = /\bviewBox\s*=\s*["']\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(txt);
    if (vb) {
      const w = parseFloat(vb[1]);
      const h = parseFloat(vb[2]);
      if (w > 0 && h > 0) return { width: Math.round(w), height: Math.round(h) };
    }
    const wm = /\bwidth\s*=\s*["']\s*([\d.]+)/i.exec(txt);
    const hm = /\bheight\s*=\s*["']\s*([\d.]+)/i.exec(txt);
    if (wm && hm) {
      const w = parseFloat(wm[1]);
      const h = parseFloat(hm[1]);
      if (w > 0 && h > 0) return { width: Math.round(w), height: Math.round(h) };
    }
  }
  return fallback;
}
