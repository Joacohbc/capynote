// Vite plugin that gives every package its own `@/`: the folder of the app for its files and the
// sources of the editor for the files of the editor, so both can use the same absolute imports.
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const EDITOR_SRC = fileURLToPath(new URL("../src/", import.meta.url));

export function packageAlias(appSrc) {
  return {
    name: "carpinote-package-alias",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!source.startsWith("@/")) return null;
      const isEditorFile = importer?.replaceAll("\\", "/").includes("/packages/editor/");
      return this.resolve(join(isEditorFile ? EDITOR_SRC : appSrc, source.slice(2)), importer, { ...options, skipSelf: true });
    },
  };
}
