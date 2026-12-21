import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Manifest V3 wants fixed file names: the side panel page, and the service worker at background.js.
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: {
        sidepanel: resolve(import.meta.dirname, "sidepanel.html"),
        background: resolve(import.meta.dirname, "src/background.ts"),
        // A content script is a classic script: content.js must stand alone, importing nothing.
        content: resolve(import.meta.dirname, "src/content.ts"),
        // FR-T1.11: the page-world script, also a classic script that must stand alone.
        zone: resolve(import.meta.dirname, "src/zone-main.ts"),
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
