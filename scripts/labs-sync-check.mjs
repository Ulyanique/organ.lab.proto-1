#!/usr/bin/env node
/**
 * LABS sync check: verifies the vendored canon in `docs/labs/standards/`
 * against the pinned `manifest.json` (sha256 per file).
 *
 *   node scripts/labs-sync-check.mjs           report only (exit 0)
 *   node scripts/labs-sync-check.mjs --strict  exit 1 on drift/missing
 *
 * DRIFT means the local copy differs from the pinned manifest — usually
 * because Drive moved ahead of the pin (see docs/labs/SYNC-STATUS.md).
 * The manifest itself is canon: never edit its hashes locally; refresh
 * by re-vendoring from Drive `arena.ai/LABS` and updating the pin.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const strict = process.argv.includes("--strict");
const root = fileURLToPath(new URL("..", import.meta.url));
const standardsDir = join(root, "docs", "labs", "standards");
const manifestPath = join(standardsDir, "manifest.json");

if (!existsSync(manifestPath)) {
  console.error(`labs-sync-check: manifest not found at ${relative(root, manifestPath)}`);
  process.exit(2);
}

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const pinned = manifest.files ?? {};
console.log(
  `LABS standards pin: v${manifest.version} (${Object.keys(pinned).length} files)`,
);

let ok = 0;
let drift = 0;
let missing = 0;
const seen = new Set();

for (const [name, want] of Object.entries(pinned)) {
  seen.add(name);
  const filePath = join(standardsDir, name);
  if (!existsSync(filePath)) {
    console.log(`MISSING  ${name}`);
    missing++;
    continue;
  }
  const got = createHash("sha256").update(readFileSync(filePath)).digest("hex");
  if (got === want) {
    ok++;
  } else {
    console.log(`DRIFT    ${name}`);
    drift++;
  }
}

// Local files the manifest does not know about (informational only).
function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else {
      const rel = relative(standardsDir, full).split("\\").join("/");
      if (rel !== "manifest.json" && !seen.has(rel))
        console.log(`EXTRA    ${rel} (not in pin)`);
    }
  }
}
walk(standardsDir);

console.log(
  `\nOK=${ok} DRIFT=${drift} MISSING=${missing} TOTAL=${Object.keys(pinned).length}`,
);
if (drift > 0) {
  console.log(
    "Drift = vendored copy differs from the pinned manifest. If Drive is newer,\n" +
      "re-vendor and bump the pin (docs/labs/SYNC-STATUS.md); do not edit hashes by hand.",
  );
}
process.exit(strict && (drift > 0 || missing > 0) ? 1 : 0);
