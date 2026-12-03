import { cpSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

function copyPdfjsAssets() {
  return {
    name: "copy-pdfjs-assets",
    closeBundle() {
      const srcRoot = resolve(__dirname, "node_modules/pdfjs-dist");
      const dstRoot = resolve(__dirname, "dist/pdfjs");
      for (const dir of ["cmaps", "iccs", "standard_fonts", "wasm"]) {
        const src = resolve(srcRoot, dir);
        if (existsSync(src)) {
          cpSync(src, resolve(dstRoot, dir), { recursive: true });
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), copyPdfjsAssets()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:18180",
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          katex: ["katex"],
          react: ["react", "react-dom"],
        },
      },
    },
  },
});
