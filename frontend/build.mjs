#!/usr/bin/env node
/**
 * Bundle the ES-module frontend with esbuild.
 *
 * Each page keeps one entry point; shared code is split into hashed chunks
 * automatically. The vendored KaTeX build is UMD, so it is left external and
 * copied verbatim into dist/vendor/ instead of being bundled — its dynamic
 * import in js/math.js resolves relative to the chunk that imports it.
 * theme-init.js, display-init.js and motion.js stay unbundled classic
 * scripts: the first two must run before first paint, and motion.js is
 * already deferred by its position at the end of <body>.
 *
 * Run: npm run build (from frontend/). The built files are committed so the
 * app still runs with plain `uvicorn` and no build step; rebuild after
 * editing anything under js/.
 */
import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const root = path.dirname(fileURLToPath(import.meta.url));
const outdir = path.join(root, "dist");

const entries = [
  "js/app.js",
  "js/chat.js",
  "js/chats.js",
  "js/compare.js",
  "js/dashboard.js",
  "js/images-page.js",
  "js/landing.js",
  "js/settings.js",
  "js/whats-new.js",
];

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });

await esbuild.build({
  entryPoints: entries.map((entry) => path.join(root, entry)),
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  sourcemap: true,
  legalComments: "none",
  outdir,
  entryNames: "[name]",
  chunkNames: "chunk-[hash]",
  external: ["./vendor/katex/katex.min.js"],
  logLevel: "info",
});

/* Vendored KaTeX, copied verbatim (see header comment). */
await mkdir(path.join(outdir, "vendor", "katex"), { recursive: true });
await cp(
  path.join(root, "js", "vendor", "katex", "katex.min.js"),
  path.join(outdir, "vendor", "katex", "katex.min.js"),
);

console.log("Built frontend/dist/");
