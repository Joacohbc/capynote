import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { excalidrawOffline, packageAlias } from "carpinote-editor/vite";

const appSrc = fileURLToPath(new URL("./src/", import.meta.url));

export default defineConfig({
  plugins: [packageAlias(appSrc), excalidrawOffline({ inlineFonts: false }), svelte()],
  resolve: {
    conditions: ["browser"],
  },
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "es2022",
    outDir: "dist",
    emptyOutDir: true,
  },
  test: {
    environment: "happy-dom",
  },
});
