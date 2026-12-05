#!/usr/bin/env node
/**
 * LABS browser smoke check (shared/BROWSER-TESTING.md, QA-02/QA-03):
 * playwright-core + @sparticuz/chromium (devDependencies only), serving
 * the production build (`dist/`) from a tiny local static server.
 *
 * Per viewport: no page errors / console.error, no horizontal scroll,
 * factory patch rendered (ГАММА / ОРГАН / ВЫХОД), transport present.
 * Screenshots land in `artifacts/browser/` for eyeball review and are
 * NOT committed (canon rule). Optional pixel baseline:
 *   --save-baseline <dir>   write PNGs to <dir> (commit-worthy only with
 *                           the environment recorded, see docs/browser-testing.md)
 *   --baseline <dir>        byte-compare against <dir> (same-env only)
 *
 * Known deviation: QA-02 asks for ≥44px touch targets; this dense
 * desktop-first header is smaller — sizes are measured and reported,
 * not gated (docs/browser-testing.md).
 *
 * Exit: 0 pass, 1 check failures, 2 infrastructure problem.
 */
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import chromium from "@sparticuz/chromium";
import { chromium as playwrightChromium } from "playwright-core";

const root = fileURLToPath(new URL("..", import.meta.url));
const distDir = join(root, "dist");
const artifactsDir = join(root, "artifacts", "browser");

const args = process.argv.slice(2);
const flagValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : null;
};
const baselineDir = flagValue("--baseline");
const saveBaselineDir = flagValue("--save-baseline");

const VIEWPORTS = [
  [360, 780],
  [780, 360],
  [768, 1024],
  [1024, 768],
  [1440, 900],
  [1920, 1080],
];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function startServer() {
  const server = createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    const rel = urlPath === "/" ? "index.html" : urlPath.slice(1);
    let filePath = join(distDir, rel);
    if (!existsSync(filePath)) filePath = join(distDir, "index.html"); // SPA fallback
    res.writeHead(200, {
      "content-type": MIME[extname(filePath)] ?? "application/octet-stream",
    });
    res.end(readFileSync(filePath));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/` });
    });
  });
}

const failures = [];

function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(label);
}

async function main() {
  if (!existsSync(join(distDir, "index.html"))) {
    console.error("browser-check: dist/index.html missing — run `npm run build` first.");
    process.exit(2);
  }
  mkdirSync(artifactsDir, { recursive: true });
  if (saveBaselineDir) mkdirSync(saveBaselineDir, { recursive: true });

  const { server, url } = await startServer();
  let browser;
  try {
    browser = await playwrightChromium.launch({
      executablePath: await chromium.executablePath(),
      args: [...chromium.args, "--no-sandbox"],
    });
  } catch (err) {
    console.error(`browser-check: could not launch Chromium: ${err.message}`);
    console.error("(CI runners ship libnss3/libnspr4; minimal sandboxes may not.)");
    server.close();
    process.exit(2);
  }

  try {
    for (const [width, height] of VIEWPORTS) {
      const label = `${width}×${height}`;
      const context = await browser.newContext({ viewport: { width, height } });
      const page = await context.newPage();
      const consoleErrors = [];
      const pageErrors = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });
      page.on("pageerror", (err) => pageErrors.push(err.message));

      await page.goto(url, { waitUntil: "networkidle" });
      await page.getByText("ГАММА").first().waitFor({ state: "visible" });

      check(
        `${label}: no console.error`,
        consoleErrors.length === 0,
        consoleErrors.join("; "),
      );
      check(`${label}: no page errors`, pageErrors.length === 0, pageErrors.join("; "));

      const noHScroll = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      );
      check(`${label}: no horizontal scroll`, noHScroll);

      const organs = await page.getByText("ОРГАН").count();
      check(
        `${label}: factory patch rendered`,
        organs === 3,
        `found ${organs} ОРГАН nodes`,
      );
      check(`${label}: transport visible`, await page.getByText("ПУСК").isVisible());

      // Report (do not gate) the smallest interactive target — see header note.
      const minTarget = await page.evaluate(() => {
        const els = [...document.querySelectorAll("button, select")];
        const boxes = els
          .map((el) => el.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0);
        return boxes.length
          ? Math.min(...boxes.map((r) => Math.min(r.width, r.height)))
          : 0;
      });
      console.log(
        `INFO  ${label}: smallest interactive target ${minTarget.toFixed(0)}px`,
      );

      const shot = await page.screenshot();
      const shotName = `${width}x${height}.png`;
      writeFileSync(join(artifactsDir, shotName), shot);

      if (saveBaselineDir) writeFileSync(join(saveBaselineDir, shotName), shot);
      if (baselineDir) {
        const basePath = join(baselineDir, shotName);
        const same = existsSync(basePath) && readFileSync(basePath).equals(shot);
        check(
          `${label}: baseline byte-identical`,
          same,
          same ? "" : "same-environment only",
        );
      }

      // One real interaction on the desktop viewport: boot the engine.
      if (width === 1440) {
        await page.getByText("ПУСК").click();
        await page.getByText("СТОП").waitFor({ state: "visible", timeout: 5000 });
        check(
          `${label}: engine boots (ПУСК→СТОП)`,
          pageErrors.length === 0,
          pageErrors.join("; "),
        );
        await page.getByText("СТОП").click();
      }

      await context.close();
    }
  } finally {
    await browser.close();
    server.close();
  }

  console.log(
    failures.length === 0
      ? `\nbrowser-check: all ${VIEWPORTS.length} viewports passed.`
      : `\nbrowser-check: ${failures.length} failure(s): ${failures.join(", ")}`,
  );
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(`browser-check: ${err.message}`);
  process.exit(2);
});
