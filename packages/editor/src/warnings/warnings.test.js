import { describe, expect, it } from "vitest";
import { setLang, t } from "@/i18n.ts";
import { inspectDetail, inspectRequest, thresholdDetail, thresholdRequest } from "@/warnings/warnings.ts";

describe("warnings", () => {
  it("formats each threshold crossing in Spanish and English", () => {
    const detail = thresholdDetail([
      { key: "attachments", n: 21, limit: 20 },
      { key: "fileSize", name: "clip.mp4", bytes: 52 * 1024 * 1024, limit: 50 * 1024 * 1024 },
      { key: "noteSize", bytes: 251 * 1024 * 1024, limit: 250 * 1024 * 1024 },
      { key: "blocks", n: 81, limit: 80 },
      { key: "tableRows", n: 26, limit: 25 },
      { key: "tableCols", n: 11, limit: 10 },
      { key: "chars", n: 200001, limit: 200000 },
    ], t);
    expect(detail).toContain("Adjuntos: 21 (umbral 20)");
    expect(detail).toContain("clip.mp4: 52.0 MB (umbral 50 MB)");
    expect(detail).toContain("Tamaño total: 251.0 MB (umbral 250 MB)");
    expect(detail).toContain("Filas de tabla: 26 (umbral 25)");
    expect(detail).toContain("Caracteres: 200001 (umbral 200000)");
  });

  it("formats inspect details with sizes, largest file and core warnings", () => {
    const detail = inspectDetail({
      entries: 5,
      compressedBytes: 2048,
      uncompressedBytes: 4096,
      largest: { name: "assets/01-foto.png", bytes: 3072 },
      warnings: ["La nota tiene una ratio de compresión superior a 100:1."],
    }, t);
    expect(detail).toContain("Archivos: 5");
    expect(detail).toContain("Comprimido: 2 KB");
    expect(detail).toContain("Descomprimido: 4 KB");
    expect(detail).toContain("Archivo más grande: assets/01-foto.png (3 KB)");
    expect(detail).toContain("ratio de compresión");
  });

  it("builds confirmations that cannot be silenced", () => {
    const threshold = thresholdRequest([{ key: "blocks", n: 81, limit: 80 }], t);
    expect(threshold).toMatchObject({
      message: "La nota supera un umbral de aviso",
      action: "Continuar",
      cancel: "Cancelar",
    });
    expect("silence" in threshold).toBe(false);
    expect("dontAskAgain" in threshold).toBe(false);
    const inspect = inspectRequest({ entries: 1, compressedBytes: 1, uncompressedBytes: 1, warnings: ["x"] }, t);
    expect(inspect.message).toBe("La nota supera umbrales de aviso");
    expect(inspect.action).toBe("Abrir igual");
  });

  it("translates core warnings in inspectDetail when the language is English", () => {
    setLang("en");
    try {
      const detail = inspectDetail({
        entries: 1,
        compressedBytes: 1,
        uncompressedBytes: 1,
        warnings: ["La nota tiene una ratio de compresión superior a 100:1."],
      }, t);
      expect(detail).toContain("The note has a compression ratio above 100:1.");
    } finally {
      setLang("es");
    }
  });
});
