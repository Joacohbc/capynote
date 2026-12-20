import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

const fromRoot = (path) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [svelte()],
  resolve: {
    alias: {
      "@/": fromRoot("./src/"),
    },
  },
  build: {
    target: "es2022",
    lib: {
      entry: fromRoot("./src/index.js"),
      formats: ["es"],
      fileName: "capynote-editor",
    },
    outDir: "dist",
    emptyOutDir: true,
  },
  test: {
    environment: "happy-dom",
  },
});
