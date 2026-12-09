#!/usr/bin/env node
/**
 * Bundle budget gate (ROADMAP 0.4): total gzipped JS in `dist/assets/`
 * must stay under the budget (default 100 KB, override with
 * BUNDLE_BUDGET_KB). Run after `npm run build`; wired into CI quality job.
 * Exit: 0 within budget, 1 over budget / no build output.
 */
import { gzipSync } from "node:zlib";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const assetsDir = join(root, "dist", "assets");
const budgetKb = Number(process.env.BUNDLE_BUDGET_KB ?? 100);

if (!existsSync(assetsDir)) {
  console.error("check-bundle: dist/assets not found — run `npm run build` first.");
  process.exit(1);
}

const jsFiles = readdirSync(assetsDir).filter((f) => f.endsWith(".js"));
if (jsFiles.length === 0) {
  console.error("check-bundle: no JS assets in dist/assets.");
  process.exit(1);
}

let totalGzip = 0;
for (const file of jsFiles) {
  const bytes = readFileSync(join(assetsDir, file));
  const gz = gzipSync(bytes).length;
  totalGzip += gz;
  console.log(
    `${file}: ${(bytes.length / 1024).toFixed(1)} kB raw, ${(gz / 1024).toFixed(1)} kB gzip`,
  );
}

const totalKb = totalGzip / 1024;
const ok = totalKb <= budgetKb;
console.log(
  `\nTotal JS gzip: ${totalKb.toFixed(1)} kB (budget ${budgetKb} kB) — ${ok ? "OK" : "OVER BUDGET"}`,
);
process.exit(ok ? 0 : 1);
