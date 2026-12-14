import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        workbench: fileURLToPath(new URL("./index.html", import.meta.url)),
        sidepanel: fileURLToPath(new URL("./sidepanel.html", import.meta.url)),
        preview: fileURLToPath(new URL("./preview.html", import.meta.url)),
      },
    },
  },
  server: {
    port: 5174,
    strictPort: true,
  },
});
