#!/usr/bin/env node
/**
 * Build step for the PWA service worker (ROADMAP 0.4).
 *
 * Copies `public/sw.js` into `dist/` with an injected precache manifest of
 * the build output, and adds the hash of the generated worker to a manifest
 * so the CI check can detect "sw.js changed but the app was not rebuilt".
 *
 * Runs after `vite build` (see the `build` scripts). Exit 0 always on a
 * normal build; failures are fatal.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const distDir = join(root, "dist");
const source = join(root, "public", "sw.js");

if (!existsSync(join(distDir, "index.html"))) {
  console.error("build-sw: dist/index.html missing — run `vite build` first.");
  process.exit(1);
}

/** Every file the app needs to boot offline. */
function walk(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}

// Precache the shell and every hashed asset, but never the worker itself or
// sourcemaps (dev-only, large, and useless offline).
const URLs = walk(distDir)
  .map((file) => "./" + relative(distDir, file).split("\\").join("/"))
  .filter((url) => !url.endsWith("/sw.js") && !url.endsWith(".map"))
  .sort();

const version = process.env.ORGANUM_BUILD_VERSION ?? String(Date.now());
const precacheLiteral = JSON.stringify(URLs);
const template = readFileSync(source, "utf8");
const worker = template
  .replace(
    'const VERSION = "__ORGANUM_VERSION__"',
    `const VERSION = ${JSON.stringify(version)}`,
  )
  .replace(
    'const PRECACHE = "__ORGANUM_PRECACHE__"',
    `const PRECACHE = ${precacheLiteral}`,
  );

writeFileSync(join(distDir, "sw.js"), worker);

const hash = createHash("sha256").update(worker).digest("hex").slice(0, 16);
writeFileSync(
  join(distDir, "sw-manifest.json"),
  JSON.stringify({ version, hash, files: URLs.length }, null, 2) + "\n",
);

const size = statSync(join(distDir, "sw.js")).size;
console.log(
  `build-sw: ${URLs.length} files precached, worker ${(size / 1024).toFixed(1)} kB, version ${version}`,
);
