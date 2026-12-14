import { copyFile, mkdir } from "node:fs/promises";
import { build } from "esbuild";

await mkdir("dist", { recursive: true });

await build({
  entryPoints: ["src/background/index.ts"],
  bundle: true,
  outfile: "dist/background.js",
  format: "iife",
  target: "chrome120",
  platform: "browser",
  sourcemap: false,
});

await build({
  entryPoints: ["src/content/index.ts"],
  bundle: true,
  outfile: "dist/content.js",
  format: "iife",
  target: "chrome120",
  platform: "browser",
  sourcemap: false,
});

await build({
  entryPoints: ["src/page-hook.ts"],
  bundle: true,
  outfile: "dist/page-hook.js",
  format: "iife",
  target: "chrome120",
  platform: "browser",
  sourcemap: false,
});

await copyFile("public/manifest.json", "dist/manifest.json");
console.log("FitProof extension built to dist/");
