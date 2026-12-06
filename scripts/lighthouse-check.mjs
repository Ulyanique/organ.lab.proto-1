#!/usr/bin/env node
/**
 * Lighthouse gate for the production build (ROADMAP 0.4).
 *
 * Lighthouse is a devDependency (~60 packages) and is deliberately *not* part
 * of `npm run check`: it needs a real Chromium and takes ~20 s, so it lives in
 * its own CI job and a separate npm script.
 *
 * Serves `dist/` locally, runs Lighthouse with `lighthouse.config.cjs`,
 * prints the scores, and exits non-zero when an assertion fails.
 */
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import { execFileSync, spawn } from "node:child_process";

const root = fileURLToPath(new URL("..", import.meta.url));
const distDir = join(root, "dist");
const reportsDir = join(root, "artifacts", "lighthouse");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

/** Chromium for Lighthouse: reuse the NSS libs bundled in @sparticuz/chromium. */
async function chromiumPath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const chromium = (await import("@sparticuz/chromium")).default;
  const libDir = join("/tmp", "al2023", "lib");
  if (!existsSync(join(libDir, "libnspr4.so"))) {
    mkdirSync(libDir, { recursive: true });
    const archive = join(root, "node_modules/@sparticuz/chromium/bin/al2023.tar.br");
    const tarPath = join("/tmp", "al2023.tar");
    const { writeFileSync } = await import("node:fs");
    writeFileSync(tarPath, brotliDecompressSync(readFileSync(archive)));
    execFileSync("tar", ["-xf", tarPath, "-C", join("/tmp", "al2023")], {
      stdio: "ignore",
    });
  }
  process.env.LD_LIBRARY_PATH = [libDir, process.env.LD_LIBRARY_PATH ?? ""]
    .filter(Boolean)
    .join(":");
  return chromium.executablePath();
}

/** Wait for Chromium to publish its devtools port in `DevToolsActivePort`. */
async function waitForDebugPort(profileDir, timeoutMs = 15000) {
  const portFile = join(profileDir, "DevToolsActivePort");
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (existsSync(portFile)) {
      const port = Number(readFileSync(portFile, "utf8").split("\n")[0]);
      if (port > 0) return port;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return null;
}

/** Chromium flags: the packaged build needs no-sandbox in containers. */
function chromiumArgs() {
  return ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"];
}

function startServer() {
  const server = createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    const rel = urlPath === "/" ? "index.html" : urlPath.slice(1);
    let filePath = join(distDir, rel);
    if (!existsSync(filePath)) filePath = join(distDir, "index.html");
    res.writeHead(200, {
      "content-type": MIME[extname(filePath)] ?? "application/octet-stream",
    });
    res.end(readFileSync(filePath));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, url: `http://127.0.0.1:${server.address().port}/` });
    });
  });
}

async function main() {
  if (!existsSync(join(distDir, "index.html"))) {
    console.error(
      "lighthouse-check: dist/index.html missing — run `npm run build` first.",
    );
    process.exit(2);
  }
  mkdirSync(reportsDir, { recursive: true });

  const { default: lighthouse } = await import("lighthouse");
  const config = (await import("node:module")).createRequire(import.meta.url)(
    "../lighthouse.config.cjs",
  );

  const executablePath = await chromiumPath();
  console.log(`lighthouse-check: Chromium ${executablePath}`);

  // Launch Chromium ourselves and let Lighthouse attach to its devtools
  // port. `chromePath` alone made Lighthouse look for a debugger on a fixed
  // port instead of launching; Playwright's Browser does not expose the CDP
  // endpoint, so we spawn the binary and read `DevToolsActivePort`.
  const profileDir = join("/tmp", `lh-profile-${process.pid}`);
  rmSync(profileDir, { recursive: true, force: true });
  const child = spawn(
    executablePath,
    [...chromiumArgs(), "--remote-debugging-port=0", `--user-data-dir=${profileDir}`],
    {
      stdio: "ignore",
    },
  );
  const debugPort = await waitForDebugPort(profileDir);
  if (!debugPort) {
    console.error("lighthouse-check: Chromium did not expose a devtools port.");
    child.kill("SIGKILL");
    process.exit(2);
  }

  const { server, url } = await startServer();
  let result;
  try {
    result = await lighthouse(url, {
      // `settings.preset: "desktop"` in the config file is ignored by the
      // Lighthouse API; the emulation has to be passed in the flags. Without
      // this the app was measured at 412×823 with DPR 1.75 — a phone view
      // this desktop-first instrument never targets.
      formFactor: "desktop",
      screenEmulation: {
        mobile: false,
        width: 1350,
        height: 940,
        deviceScaleFactor: 1,
        disabled: false,
      },
      throttling: {
        rttMs: 40,
        throughputKbps: 10240,
        cpuSlowdownMultiplier: 1,
        requestLatencyMs: 0,
        downloadThroughputKbps: 0,
        uploadThroughputKbps: 0,
      },
      port: debugPort,

      output: ["html", "json"],
      logLevel: "error",
      chromeFlags: ["--no-sandbox", "--headless", "--disable-gpu"],
      onlyCategories: config.ci.collect.settings.onlyCategories,
    });
  } catch (err) {
    console.error(`lighthouse-check: run failed — ${String(err.message).split("\n")[0]}`);
    console.error(
      "hint: set CHROME_PATH to a Chrome/Chromium binary if the bundled one fails",
    );
    server.close();
    process.exit(2);
  }
  server.close();

  if (!result) {
    console.error("lighthouse-check: Lighthouse returned no result.");
    process.exit(2);
  }

  const { lhr, report } = result;
  const [html, json] = Array.isArray(report) ? report : [report, null];
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(reportsDir, "report.html"), html);
  if (json) writeFileSync(join(reportsDir, "report.json"), json);

  const score = (id) => Math.round((lhr.categories[id]?.score ?? 0) * 100);
  const perf = score("performance");
  const a11y = score("accessibility");
  console.log(`\nPerformance    ${perf}`);
  console.log(`Accessibility  ${a11y}`);

  for (const id of [
    "first-contentful-paint",
    "largest-contentful-paint",
    "total-blocking-time",
    "cumulative-layout-shift",
    "speed-index",
  ]) {
    const audit = lhr.audits[id];
    if (audit)
      console.log(
        `  ${id.padEnd(28)} ${audit.displayValue ?? audit.numericValue ?? "—"}`,
      );
  }

  // Accessibility misses are actionable: print the failing audits by name.
  const a11yFailing = Object.values(lhr.audits).filter(
    (a) =>
      a.score !== null &&
      a.score < 1 &&
      lhr.categories.accessibility.auditRefs.some((r) => r.id === a.id),
  );
  if (a11yFailing.length) {
    console.log("\nAccessibility audits below 100:");
    for (const a of a11yFailing) console.log(`  · ${a.id}: ${a.title}`);
  }

  const assertions = config.ci.assert.assertions;
  const failures = [];
  const check = (label, ok, detail) => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
    if (!ok) failures.push(label);
  };
  check(
    `performance ≥ ${assertions["categories:performance"][1].minScore * 100}`,
    perf >= assertions["categories:performance"][1].minScore * 100,
    `${perf}`,
  );
  check(
    `accessibility ≥ ${assertions["categories:accessibility"][1].minScore * 100}`,
    a11y >= assertions["categories:accessibility"][1].minScore * 100,
    `${a11y}`,
  );
  // Warnings from the config are reported, not failed: they document conscious
  // trade-offs (see lighthouse.config.cjs).
  for (const [id, [level]] of Object.entries(assertions)) {
    if (level !== "warn" || !id.includes(":")) continue;
    if (lhr.audits[id] && lhr.audits[id].score === 0)
      console.log(`WARN  ${id}: deliberate trade-off, see config`);
  }
  const tbt = lhr.audits["total-blocking-time"]?.numericValue ?? 0;
  check(
    "total blocking time ≤ 300 ms",
    tbt <= assertions["total-blocking-time"][1].maxNumericValue,
    `${Math.round(tbt)} ms`,
  );
  const cls = lhr.audits["cumulative-layout-shift"]?.numericValue ?? 0;
  check(
    "cumulative layout shift ≤ 0.1",
    cls <= assertions["cumulative-layout-shift"][1].maxNumericValue,
    cls.toFixed(3),
  );

  console.log(`\nReports: artifacts/lighthouse/`);
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(`lighthouse-check: ${err.message}`);
  process.exit(2);
});
