// Vite plugin that keeps Excalidraw offline: local fonts, no CDN fallback, none of its own Mermaid parser
// (the editor imports a newer one),
// no glyph-subsetting WASM, no worker and no Liberation Sans (1.05 is GPL-2.0 and Excalidraw only
// uses it on its servers). Every rewrite fails loudly when a package upgrade
// changes the minified code it targets.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const EXCALIDRAW_CSS = join(dirname(require.resolve("@excalidraw/excalidraw")), "index.css");
const EXCALIDRAW = /\/@excalidraw\/excalidraw\//;
const PROD_JS = /\/@excalidraw\/excalidraw\/dist\/prod\/[^/]+\.js$/;
const SUBSET_SHARED = /\/@excalidraw\/excalidraw\/dist\/prod\/subset-shared\.chunk\.js$/;
const SUBSET_WORKER = /\/@excalidraw\/excalidraw\/dist\/prod\/subset-worker\.chunk\.js$/;
const LOCALE = /\/dist\/prod\/locales\/([\w-]+)\.js$/;
const KEEP_LOCALES = /^(en|es-ES|percentages)-/;
// Xiaolai draws Chinese, Japanese and Korean by hand and takes 12.7 MB: that text uses the font of the system.
const UNUSED_FONT = /\/(Liberation|Xiaolai)\//;
const FONT_LITERAL = /"(\.\/fonts\/[^"]+\.woff2)"/g;
const CSS_FONT = /url\((["']?)(\.\/fonts\/[^"')]+\.woff2)\1\)/g;
const FALLBACK_PUSH = /r\.push\(new URL\(n,jn\.ASSETS_FALLBACK_URL\)\),r/;
const FALLBACK_URL = /P\(jn,"ASSETS_FALLBACK_URL",`[^`]*`\+?[^)]*\)/;
const WORKER_BRANCH = /var Vd=typeof Worker<"u"/;

// Excalidraw shows the HTML of "iframe" elements, which any scene can carry, and offers no way to refuse.
const EMBEDDABLES = /renderEmbeddables\(\)\{(?=let )/;

const NO_MERMAID = "export const parseMermaidToExcalidraw = () => Promise.reject(new Error('disabled'))";

const SUBSET_SHARED_CODE = `
const Commands = { Subset: "SUBSET" };
const toBase64 = (data) => {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return \`data:font/woff2;base64,\${btoa(binary)}\`;
};
const subsetToBinary = async (data) => data;
const subsetToBase64 = async (data) => toBase64(data);
export { Commands, subsetToBase64, subsetToBinary, toBase64 };
`;

const SUBSET_WORKER_CODE = 'export const WorkerUrl = "";';

function cleanId(id) {
  return id.split("?")[0].replaceAll("\\", "/");
}

function countMatches(code, pattern) {
  return [...code.matchAll(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`))].length;
}

export function excalidrawOffline({ inlineFonts = false } = {}) {
  let counts = null;
  let command = "serve";

  function replaceOnce(code, pattern, replacement, key, id) {
    const found = countMatches(code, pattern);
    if (found !== 1) throw new Error(`excalidrawOffline: ${key} matched ${found} times in ${id}; expected exactly once`);
    counts[key] += found;
    return code.replace(pattern, replacement);
  }

  return {
    name: "carpinote-excalidraw-offline",
    enforce: "pre",
    configResolved(config) {
      command = config.command;
    },
    buildStart() {
      counts = { fallbackPush: 0, fallbackUrl: 0, workerBranch: 0, embeddables: 0, fonts: 0, cssFonts: 0 };
    },
    resolveId(id, importer) {
      if (id === "@excalidraw/mermaid-to-excalidraw" && EXCALIDRAW.test(cleanId(importer ?? ""))) return "\0carpinote-no-mermaid";
      if (id === "@excalidraw/excalidraw/index.css") return EXCALIDRAW_CSS;
      return null;
    },
    load(id) {
      if (id === "\0carpinote-no-mermaid") return NO_MERMAID;
      const normalized = cleanId(id);
      if (SUBSET_SHARED.test(normalized)) return SUBSET_SHARED_CODE;
      if (SUBSET_WORKER.test(normalized)) return SUBSET_WORKER_CODE;
      const locale = LOCALE.exec(normalized);
      if (locale && !KEEP_LOCALES.test(locale[1])) return "export default {};";
      return null;
    },
    transform(code, id) {
      const normalized = cleanId(id);
      if (normalized === EXCALIDRAW_CSS.replaceAll("\\", "/")) {
        return code.replace(CSS_FONT, (_match, quote, path) => {
          counts.cssFonts += 1;
          if (!inlineFonts) return `url(${quote}${path}?no-inline${quote})`;
          const bytes = readFileSync(join(dirname(normalized), path));
          return `url("data:font/woff2;base64,${bytes.toString("base64")}")`;
        });
      }
      if (!PROD_JS.test(normalized)) return null;
      let next = code;
      if (code.includes("ASSETS_FALLBACK_URL")) {
        next = replaceOnce(next, FALLBACK_PUSH, "r", "fallbackPush", normalized);
        next = replaceOnce(next, FALLBACK_URL, "0", "fallbackUrl", normalized);
        next = replaceOnce(next, WORKER_BRANCH, "var Vd=!1", "workerBranch", normalized);
      }
      if (code.includes("renderEmbeddables(){")) {
        next = replaceOnce(next, EMBEDDABLES, "renderEmbeddables(){return null;", "embeddables", normalized);
      }
      const imports = [];
      let fontIndex = 0;
      next = next.replace(FONT_LITERAL, (_match, path) => {
        counts.fonts += 1;
        if (UNUSED_FONT.test(path)) return '"local:"';
        const name = `__excalidrawFont${fontIndex++}`;
        imports.push(`import ${name} from ${JSON.stringify(`${path}${inlineFonts ? "?inline" : "?url&no-inline"}`)};`);
        return name;
      });
      return imports.length ? `${imports.join("")}${next}` : next;
    },
    buildEnd(error) {
      if (error || command !== "build" || !counts) return;
      for (const key of ["fallbackPush", "fallbackUrl", "workerBranch", "embeddables"]) {
        if (counts[key] !== 1) throw new Error(`excalidrawOffline: ${key} matched ${counts[key]} times in the build; expected exactly once`);
      }
      if (counts.fonts === 0) throw new Error("excalidrawOffline: no Excalidraw font literals were rewritten");
      if (counts.cssFonts === 0) throw new Error("excalidrawOffline: no Excalidraw CSS font urls were rewritten");
    },
  };
}
