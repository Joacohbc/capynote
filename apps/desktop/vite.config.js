import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

const editorSrc = fileURLToPath(new URL("../../packages/editor/src/", import.meta.url));

export default defineConfig({
  root: "ui",
  plugins: [svelte()],
  resolve: {
    alias: {
      "@/": editorSrc,
    },
    conditions: ["browser"],
  },
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
  },
  build: {
    target: "es2022",
    outDir: "../dist",
    emptyOutDir: true,
  },
  test: {
    environment: "happy-dom",
  },
});
