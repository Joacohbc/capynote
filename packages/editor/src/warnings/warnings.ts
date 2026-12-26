// Warning details for open (inspect) and editing threshold crossings. Every warning is a
// confirmation the user must see; nothing here can mark a warning as silenced.
import type { Inspection, ThresholdWarning } from "carpinote-core-wasm";
import type { ConfirmRequest, Translate } from "@/host.ts";
import { formatBytes } from "@/assets/media.ts";
import { translateMessage } from "@/i18n.ts";

type InspectionInfo = Partial<Omit<Inspection, "largest">> & { largest?: Partial<Inspection["largest"]> };

const mb = (bytes: unknown): string => (Number(bytes) / (1024 * 1024)).toFixed(1);

export function thresholdDetail(warnings: readonly ThresholdWarning[] | null | undefined, translate: Translate): string {
  return (warnings ?? [])
    .map((warning) => {
      if (warning.key === "attachments") {
        return translate("Adjuntos: {n} (umbral {limit})", { n: warning.n, limit: warning.limit });
      }
      if (warning.key === "fileSize") {
        return translate("{name}: {mb} MB (umbral {limit} MB)", {
          name: warning.name,
          mb: mb(warning.bytes),
          limit: (warning.limit as number) / (1024 * 1024),
        });
      }
      if (warning.key === "noteSize") {
        return translate("Tamaño total: {mb} MB (umbral {limit} MB)", {
          mb: mb(warning.bytes),
          limit: (warning.limit as number) / (1024 * 1024),
        });
      }
      if (warning.key === "blocks") return translate("Bloques: {n} (umbral {limit})", { n: warning.n, limit: warning.limit });
      if (warning.key === "tableRows") return translate("Filas de tabla: {n} (umbral {limit})", { n: warning.n, limit: warning.limit });
      if (warning.key === "tableCols") return translate("Columnas de tabla: {n} (umbral {limit})", { n: warning.n, limit: warning.limit });
      if (warning.key === "chars") return translate("Caracteres: {n} (umbral {limit})", { n: warning.n, limit: warning.limit });
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

export function inspectDetail(info: InspectionInfo | null | undefined, translate: Translate): string {
  return [
    translate("Archivos: {n}", { n: info?.entries ?? 0 }),
    translate("Comprimido: {size}", { size: formatBytes(Number(info?.compressedBytes) || 0) }),
    translate("Descomprimido: {size}", { size: formatBytes(Number(info?.uncompressedBytes) || 0) }),
    info?.largest?.name
      ? translate("Archivo más grande: {name} ({size})", {
        name: info.largest.name,
        size: formatBytes(Number(info.largest.bytes) || 0),
      })
      : "",
    ...(info?.warnings ?? []).map((warning) => translateMessage(warning)),
  ]
    .filter(Boolean)
    .join("\n");
}

export function thresholdRequest(warnings: readonly ThresholdWarning[] | null | undefined, translate: Translate): ConfirmRequest {
  return {
    kind: "threshold",
    message: translate("La nota supera un umbral de aviso"),
    detail: thresholdDetail(warnings, translate),
    action: translate("Continuar"),
    cancel: translate("Cancelar"),
  };
}

export function inspectRequest(info: InspectionInfo | null | undefined, translate: Translate): ConfirmRequest {
  return {
    kind: "inspect",
    message: translate("La nota supera umbrales de aviso"),
    detail: inspectDetail(info, translate),
    action: translate("Abrir igual"),
    cancel: translate("Cancelar"),
  };
}
