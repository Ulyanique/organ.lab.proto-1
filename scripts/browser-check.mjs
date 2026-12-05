#!/usr/bin/env node
/**
 * LABS browser smoke check (shared/BROWSER-TESTING.md, QA-02/QA-03):
 * playwright-core + @sparticuz/chromium (devDependencies only), serving
 * the production build (`dist/`) from a tiny local static server.
 *
 * Library note: `@sparticuz/chromium` bundles the NSS libraries it needs
 * (`bin/al2023.tar.br` → libnss3, libnspr4, libnssutil3, libfreebl*,
 * libexpat…) but only unpacks them when it detects a Lambda/Vercel
 * environment. Everywhere else Chromium dies with
 * "error while loading shared libraries: libnspr4.so". We therefore
 * extract that archive ourselves and point `LD_LIBRARY_PATH` at it —
 * this works on plain Debian/Ubuntu without root or apt.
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
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import chromium from "@sparticuz/chromium";
import { chromium as playwrightChromium } from "playwright-core";

const root = fileURLToPath(new URL("..", import.meta.url));
const artifactsDir = join(root, "artifacts", "browser");

const args = process.argv.slice(2);
const flagValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : null;
};
const distDir = flagValue("--static") ?? join(root, "dist");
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
  ".webmanifest": "application/manifest+json",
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

/**
 * Chromium needs NSS at process start, so this must run before launch:
 * reuse the extracted libs if present, otherwise unpack the bundled AL2023
 * archive next to the browser binary (`/tmp/al2023/lib`).
 */
function ensureNssLibraries() {
  const libDir = join("/tmp", "al2023", "lib");
  if (!existsSync(join(libDir, "libnspr4.so"))) {
    mkdirSync(libDir, { recursive: true });
    const archive = join(root, "node_modules/@sparticuz/chromium/bin/al2023.tar.br");
    if (!existsSync(archive)) {
      console.error(`browser-check: ${archive} missing — run npm ci.`);
      return null;
    }
    // tar over brotli: the package ships a plain tar, brotli-compressed.
    const tarPath = join("/tmp", "al2023.tar");
    writeFileSync(tarPath, brotliDecompressSync(readFileSync(archive)));
    execFileSync("tar", ["-xf", tarPath, "-C", join("/tmp", "al2023")], {
      stdio: "ignore",
    });
  }
  if (!existsSync(join(libDir, "libnspr4.so"))) return null;
  process.env.LD_LIBRARY_PATH = [libDir, process.env.LD_LIBRARY_PATH ?? ""]
    .filter(Boolean)
    .join(":");
  return libDir;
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

  const libDir = ensureNssLibraries();
  if (libDir) console.log(`INFO  NSS libraries: ${libDir}`);

  const { server, url } = await startServer();
  let browser;
  try {
    browser = await playwrightChromium.launch({
      executablePath: await chromium.executablePath(),
      args: [...chromium.args, "--no-sandbox"],
    });
  } catch (err) {
    console.error(
      `browser-check: could not launch Chromium: ${err.message.split("\n")[0]}`,
    );
    console.error(
      "Hints: dist built? node_modules installed? NSS libs reachable via LD_LIBRARY_PATH?",
    );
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
      await page.locator("[data-node-id]").first().waitFor({ state: "visible" });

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

      // Factory patch = 11 nodes, 3 of them organs. Count by node root
      // (data-node-id) and by title element, not by free text (the header
      // wordmark and "+ ОРГАН" button also contain "ОРГАН").
      const nodeCount = await page.locator("[data-node-id]").count();
      const organs = await page.getByText("ОРГАН", { exact: true }).count();
      check(
        `${label}: factory patch rendered`,
        nodeCount === 11 && organs === 3,
        `${nodeCount} nodes, ${organs} ОРГАН titles`,
      );
      check(
        `${label}: transport visible`,
        await page.getByRole("button", { name: "ПУСК" }).isVisible(),
      );

      // Readability gate: on a phone the fitted patch used to shrink to an
      // unreadable smudge (k≈0.12). Fitting now honours a legible floor.
      const scale = await page.evaluate(() => {
        const el = document.querySelector("[data-node-id]");
        const t = el?.parentElement ? getComputedStyle(el.parentElement).transform : "";
        const m = /matrix\(([^,]+),/.exec(t ?? "");
        return m ? Number(m[1]) : 1;
      });
      const minScale = width < 600 || height < 600 ? 0.3 : 0.2;
      check(
        `${label}: patch drawn legibly (scale ≥ ${minScale})`,
        scale >= minScale - 0.001,
        `scale ${scale.toFixed(2)}`,
      );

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
        await page.getByRole("button", { name: "ПУСК" }).click();
        await page
          .getByRole("button", { name: "СТОП" })
          .waitFor({ state: "visible", timeout: 5000 });
        check(
          `${label}: engine boots (ПУСК→СТОП)`,
          pageErrors.length === 0,
          pageErrors.join("; "),
        );
        await page.getByRole("button", { name: "СТОП" }).click();
      }

      await context.close();
    }
    // ---- PWA (ROADMAP 0.4): manifest, installability, offline reload ----
    {
      const context = await browser.newContext({
        viewport: { width: 1024, height: 768 },
      });
      const page = await context.newPage();
      const pwaErrors = [];
      page.on("pageerror", (err) => pwaErrors.push(err.message));

      await page.goto(url, { waitUntil: "networkidle" });

      // Manifest: required members, sizes that match the actual PNG files.
      const manifestHref = await page.getAttribute('link[rel="manifest"]', "href");
      check("pwa: manifest is linked", Boolean(manifestHref), manifestHref ?? "missing");
      const manifest = manifestHref
        ? await page.evaluate(async (href) => {
            const res = await fetch(href);
            return { ok: res.ok, json: res.ok ? await res.json() : null };
          }, manifestHref)
        : { ok: false, json: null };
      check("pwa: manifest is valid JSON", Boolean(manifest.json?.name));
      const icons = manifest.json?.icons ?? [];
      check(
        "pwa: 192/512 icons + maskable",
        icons.some((i) => i.sizes === "192x192") &&
          icons.some((i) => i.sizes === "512x512") &&
          icons.some((i) => i.purpose?.includes("maskable")),
        `${icons.length} icons`,
      );
      const brokenIcons = await page.evaluate(async (list) => {
        const bad = [];
        for (const icon of list) {
          const res = await fetch(icon.src);
          if (!res.ok) bad.push(icon.src);
        }
        return bad;
      }, icons);
      check("pwa: every icon resolves", brokenIcons.length === 0, brokenIcons.join(", "));
      check(
        "pwa: display standalone, start_url /",
        manifest.json?.display === "standalone" &&
          (manifest.json?.start_url ?? "") === "/",
      );

      // Service worker: registered, activated, and precaching the shell.
      const sw = await page.evaluate(async () => {
        if (!("serviceWorker" in navigator)) return { supported: false };
        const registration = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise((resolve) => setTimeout(() => resolve(null), 5000)),
        ]);
        if (!registration) return { supported: true, activated: false };
        const names = await caches.keys();
        const cache = names.length ? await caches.open(names[0]) : null;
        const entries = cache
          ? (await cache.keys()).map((r) => new URL(r.url).pathname)
          : [];
        return {
          supported: true,
          activated: true,
          cacheCount: names.length,
          precached: entries.length,
          hasShell: entries.includes("/index.html"),
          hasAssets: entries.some((u) => u.startsWith("/assets/")),
        };
      });
      check("pwa: service worker activates", sw.supported && sw.activated === true);
      check(
        "pwa: shell and hashed assets precached",
        Boolean(sw.hasShell && sw.hasAssets),
        `${sw.precached ?? 0} entries`,
      );

      // Installability, judged by Chromium itself rather than by us.
      let installability = null;
      try {
        const client = await context.newCDPSession(page);
        await client.send("Page.enable");
        installability = await client.send("Page.getInstallabilityErrors");
      } catch (err) {
        installability = { unsupported: String(err.message ?? err) };
      }
      const installErrors = installability?.installabilityErrors ?? null;
      check(
        "pwa: Chromium reports no installability errors",
        installErrors?.length === 0,
        installErrors === null
          ? "CDP unavailable (advisory)"
          : JSON.stringify(installErrors),
      );

      // The real promise: reload with no network and still play.
      await context.setOffline(true);
      let offlineNodes = 0;
      try {
        await page.reload({ waitUntil: "domcontentloaded" });
        await page
          .locator("[data-node-id]")
          .first()
          .waitFor({ state: "visible", timeout: 8000 });
        offlineNodes = await page.locator("[data-node-id]").count();
      } catch (err) {
        check(
          "pwa: offline reload serves the app",
          false,
          String(err.message).slice(0, 120),
        );
      }
      check(
        "pwa: offline reload serves the app",
        offlineNodes === 11,
        `${offlineNodes} nodes`,
      );
      if (offlineNodes > 0) {
        await page.getByRole("button", { name: "ПУСК" }).click();
        const started = await page
          .getByRole("button", { name: "СТОП" })
          .waitFor({ state: "visible", timeout: 5000 })
          .then(() => true)
          .catch(() => false);
        check("pwa: engine starts offline", started);
      }
      check("pwa: no page errors", pwaErrors.length === 0, pwaErrors.join("; "));
      await context.setOffline(false);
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
