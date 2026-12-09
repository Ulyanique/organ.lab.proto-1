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
 * factory patch rendered AND fully on screen, transport present, context
 * menu opens (right click, and long press on the touch profiles) and closes
 * on Escape, overflow `⋯` present when the bar is folded.
 * The two phone viewports run as touch devices (`hasTouch`, `isMobile`) and
 * gate the LABS coarse-pointer rule: every visible control ≥ 44×44 CSS px.
 * Screenshots land in `artifacts/browser/` for eyeball review and are
 * NOT committed (canon rule). Optional pixel baseline:
 *   --save-baseline <dir>   write PNGs to <dir> (commit-worthy only with
 *                           the environment recorded, see docs/browser-testing.md)
 *   --baseline <dir>        byte-compare against <dir> (same-env only)
 *
 * Exit: 0 pass, 1 check failures, 2 infrastructure problem.
 */
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import chromium from "@sparticuz/chromium";
import { chromium as playwrightChromium } from "playwright-core";
import { ensureNssLibraries } from "./chromium-nss.mjs";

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

/**
 * `touch` profiles emulate a phone: `hasTouch` makes `(pointer: coarse)`
 * match, which is what the LABS 44 px rule and the layout key off.
 */
const VIEWPORTS = [
  [360, 780, true],
  [780, 360, true],
  [768, 1024, false],
  [1024, 768, false],
  [1440, 900, false],
  [1920, 1080, false],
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

  const libDir = ensureNssLibraries(root);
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
    for (const [width, height, touch] of VIEWPORTS) {
      const label = `${width}×${height}${touch ? " touch" : ""}`;
      const context = await browser.newContext({
        viewport: { width, height },
        hasTouch: touch,
        isMobile: touch,
      });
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

      // Factory patch = 12 nodes, 3 of them organs. Count by node root
      // (data-node-id) and by title element, not by free text (the header
      // wordmark and "+ ОРГАН" button also contain "ОРГАН").
      const nodeCount = await page.locator("[data-node-id]").count();
      const organs = await page.getByText("ОРГАН", { exact: true }).count();
      check(
        `${label}: factory patch rendered`,
        nodeCount === 12 && organs === 3,
        `${nodeCount} nodes, ${organs} ОРГАН titles`,
      );
      check(
        `${label}: transport visible`,
        await page.getByRole("button", { name: "ПУСК" }).isVisible(),
      );

      // Fit gate: the whole patch must be on screen. On a phone the factory
      // patch is ~5× the viewport, so the fit goes below the interactive
      // zoom floor (FIT_MIN_SCALE) rather than cropping the last nodes —
      // the old floor left ВЫХОД half off-screen.
      const fit = await page.evaluate(() => {
        const layer = document.querySelector("[data-node-id]")?.parentElement;
        const t = layer ? getComputedStyle(layer).transform : "";
        const m = /matrix\(([^,]+),/.exec(t ?? "");
        const rects = [...document.querySelectorAll("[data-node-id]")].map((el) =>
          el.getBoundingClientRect(),
        );
        return {
          k: m ? Number(m[1]) : 1,
          minX: Math.min(...rects.map((r) => r.left)),
          maxX: Math.max(...rects.map((r) => r.right)),
          minY: Math.min(...rects.map((r) => r.top)),
          maxY: Math.max(...rects.map((r) => r.bottom)),
          vw: window.innerWidth,
          vh: window.innerHeight,
        };
      });
      const onScreen =
        fit.minX >= -0.5 &&
        fit.minY >= -0.5 &&
        fit.maxX <= fit.vw + 0.5 &&
        fit.maxY <= fit.vh + 0.5;
      check(
        `${label}: whole patch on screen`,
        onScreen,
        `x ${fit.minX.toFixed(0)}..${fit.maxX.toFixed(0)} of ${fit.vw}, y ${fit.minY.toFixed(0)}..${fit.maxY.toFixed(0)} of ${fit.vh}`,
      );
      check(
        `${label}: patch scale above the fit floor`,
        fit.k >= 0.05 - 0.001,
        `scale ${fit.k.toFixed(3)}`,
      );

      // Context menu: right click on a node (mouse) / long press (touch).
      // Press the header strip, not the centre: on a phone the fitted node is
      // ~35 px tall and its centre lands on a parameter control, whose own
      // pointer handler (correctly) stops the press from starting a drag.
      let cdp = null;
      if (touch) {
        // In very short landscape the overview shrinks controls below a
        // usable touch target; zoom before interacting with an individual node.
        if (fit.k < 0.1) {
          for (let i = 0; i < 7; i++)
            await page.getByRole("button", { name: "Увеличить" }).click();
        }
        const box = await page.locator("[data-node-id]").first().boundingBox();
        cdp = await context.newCDPSession(page);
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [
            { x: box.x + box.width * 0.25, y: box.y + Math.min(4, box.width * 0.05) },
          ],
        });
        const opened = await page
          .getByRole("menu")
          .waitFor({ state: "visible", timeout: 3000 })
          .then(() => true)
          .catch(() => false);
        check(`${label}: long press opens the node menu`, opened);
      } else {
        await page.locator("[data-node-id]").first().click({ button: "right" });
        check(
          `${label}: right click opens the node menu`,
          await page.getByRole("menu").isVisible(),
        );
      }
      // Measure before the touch ends: releasing a long press may dismiss it.
      const menuBox = await page
        .getByRole("menu")
        .boundingBox({ timeout: 1000 })
        .catch(() => null);
      check(
        `${label}: menu fits the viewport`,
        !!menuBox &&
          menuBox.x >= 0 &&
          menuBox.y >= 0 &&
          menuBox.x + menuBox.width <= width + 0.5 &&
          menuBox.y + menuBox.height <= height + 0.5,
        menuBox ? `${Math.round(menuBox.width)}×${Math.round(menuBox.height)}` : "no box",
      );
      if (cdp)
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.keyboard.press("Escape");
      check(
        `${label}: Escape closes the menu`,
        (await page.getByRole("menu").count()) === 0,
      );

      // On compact screens everything that does not fit folds into `⋯`.
      if (width < 1024) {
        check(
          `${label}: overflow menu button present`,
          await page.getByRole("button", { name: "Ещё" }).isVisible(),
        );
      }

      if (touch) {
        // LABS coarse-pointer rule, gated on the touch profiles only.
        const smallTargets = await page.evaluate(() =>
          [...document.querySelectorAll("header button, footer button, .tbtn")]
            .map((el) => ({ el, r: el.getBoundingClientRect() }))
            .filter(({ r }) => r.width > 0 && r.height > 0)
            .filter(({ r }) => r.width < 43.5 || r.height < 43.5)
            .map(
              ({ el, r }) =>
                `${el.textContent.trim().slice(0, 10) || el.tagName} ${Math.round(r.width)}×${Math.round(r.height)}`,
            ),
        );
        check(
          `${label}: touch targets ≥ 44×44`,
          smallTargets.length === 0,
          smallTargets.join(", "),
        );
      }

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
    // Measure real rendered boxes, not just the estimated world geometry.
    {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      const page = await context.newPage();
      await page.goto(url, { waitUntil: "networkidle" });
      for (const [preset, count] of [
        ["factory", 12],
        ["timbre", 9],
        ["minimal", 4],
      ]) {
        await page.getByLabel("Фабричный пресет").selectOption(preset);
        await page.waitForFunction(
          (expected) => document.querySelectorAll("[data-node-id]").length === expected,
          count,
        );
        const overlaps = await page.evaluate(() => {
          const boxes = [...document.querySelectorAll("[data-node-id]")].map((el) => ({
            id: el.getAttribute("data-node-id"),
            rect: el.getBoundingClientRect(),
          }));
          return boxes.flatMap((a, i) =>
            boxes
              .slice(i + 1)
              .filter(
                (b) =>
                  a.rect.left < b.rect.right - 0.1 &&
                  b.rect.left < a.rect.right - 0.1 &&
                  a.rect.top < b.rect.bottom - 0.1 &&
                  b.rect.top < a.rect.bottom - 0.1,
              )
              .map((b) => `${a.id}/${b.id}`),
          );
        });
        check(
          `preset ${preset}: rendered nodes do not overlap`,
          overlaps.length === 0,
          overlaps.join(", "),
        );
      }
      // An existing saved layout is loaded verbatim, including old overlaps.
      const legacy = JSON.parse(
        readFileSync(join(root, "tests/fixtures/graph-v2-factory.json"), "utf8"),
      );
      await page.evaluate((graph) => {
        localStorage.setItem(
          "organum.graph.v3",
          JSON.stringify({ version: 3, savedAt: "2026-01-01T00:00:00.000Z", graph }),
        );
      }, legacy);
      await page.reload({ waitUntil: "networkidle" });
      const positions = await page.locator("[data-node-id]").evaluateAll((nodes) =>
        nodes.map((node) => ({
          id: node.getAttribute("data-node-id"),
          x: parseFloat(node.style.left),
          y: parseFloat(node.style.top),
        })),
      );
      check(
        "saved factory layout retains its old positions",
        legacy.nodes.every((node) =>
          positions.some((p) => p.id === node.id && p.x === node.x && p.y === node.y),
        ),
      );
      await context.close();
    }
    // Protected autosave must survive reload/edit until explicit consent.
    for (const [width, height] of [
      [360, 780],
      [780, 360],
    ]) {
      const context = await browser.newContext({
        viewport: { width, height },
        hasTouch: true,
        isMobile: true,
        acceptDownloads: true,
      });
      const page = await context.newPage();
      const original = JSON.stringify({
        version: 4,
        graph: { nodes: [], edges: [] },
        extra: "recovery",
      });
      await page.addInitScript(
        (raw) => localStorage.setItem("organum.graph.v3", raw),
        original,
      );
      await page.goto(url, { waitUntil: "load" });
      const alert = page.getByRole("alert");
      await alert.waitFor({ state: "visible" });
      await page.waitForTimeout(450); // exceed the 300 ms persistence debounce
      check(
        `${width}×${height}: protected autosave remains unchanged`,
        (await page.evaluate(() => localStorage.getItem("organum.graph.v3"))) ===
          original,
      );
      const [bounds, canvas] = await Promise.all([
        alert.boundingBox(),
        page.getByRole("main").boundingBox(),
      ]);
      check(
        `${width}×${height}: recovery controls fit without hiding canvas`,
        !!bounds &&
          bounds.x >= 0 &&
          bounds.x + bounds.width <= width + 0.5 &&
          !!canvas &&
          canvas.height >= 100,
      );
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Скачать исходник" }).click(),
      ]);
      check(
        `${width}×${height}: recovery download preserves original bytes`,
        readFileSync(await download.path(), "utf8") === original,
      );
      page.once("dialog", (dialog) => void dialog.dismiss());
      await page.getByRole("button", { name: "Заменить сохранение" }).click();
      check(
        `${width}×${height}: declining replacement keeps data`,
        (await page.evaluate(() => localStorage.getItem("organum.graph.v3"))) ===
          original,
      );
      page.once("dialog", (dialog) => void dialog.accept());
      await page.getByRole("button", { name: "Заменить сохранение" }).click();
      await alert.waitFor({ state: "hidden" });
      check(
        `${width}×${height}: confirmed replacement saves v3`,
        await page.evaluate(
          () => JSON.parse(localStorage.getItem("organum.graph.v3")).version === 3,
        ),
      );
      await context.close();
    }
    // Unscaled editor remains usable even when the whole patch is a thumbnail.
    for (const [width, height] of [
      [320, 720],
      [360, 780],
      [780, 360],
    ]) {
      const context = await browser.newContext({
        viewport: { width, height },
        hasTouch: true,
        isMobile: true,
      });
      const page = await context.newPage();
      await page.addInitScript(() =>
        localStorage.setItem(
          "organum.midi-map.v1",
          JSON.stringify({ "orgB:bright": 74 }),
        ),
      );
      await page.goto(url, { waitUntil: "load" });
      await page.getByRole("button", { name: "Ещё" }).tap();
      await page.getByRole("menuitem", { name: "Параметры нод" }).tap();
      const dialog = page.getByRole("dialog", { name: "Параметры нод" });
      await dialog.waitFor({ state: "visible" });
      const bounds = await dialog.boundingBox();
      check(
        `${width}×${height}: inspector stays within viewport`,
        !!bounds &&
          bounds.x >= 0 &&
          bounds.y >= 0 &&
          bounds.x + bounds.width <= width + 0.5 &&
          bounds.y + bounds.height <= height + 0.5,
      );
      check(
        `${width}×${height}: inspector initial focus is node picker`,
        await dialog.getByLabel("НОДА").evaluate((el) => el === document.activeElement),
      );
      await dialog.getByLabel("НОДА").selectOption("orgB");
      const sizes = await dialog.evaluate((el) => ({
        tooSmall: [...el.querySelectorAll("button, select, input")]
          .map((n) => n.getBoundingClientRect())
          .filter((r) => r.width < 43.5 || r.height < 43.5).length,
        overflow: el.scrollWidth > el.clientWidth + 1,
      }));
      await page.screenshot({
        path: join(artifactsDir, `inspector-${width}x${height}.png`),
      });
      check(
        `${width}×${height}: inspector controls have 44×44 targets without horizontal overflow`,
        sizes.tooSmall === 0 && !sizes.overflow,
        `small: ${sizes.tooSmall}`,
      );
      await dialog.getByRole("button", { name: "Снять MIDI-привязку: ТЕМБР" }).click();
      check(
        `${width}×${height}: MIDI mapping can be cleared by touch`,
        await page.evaluate(
          () =>
            !("orgB:bright" in JSON.parse(localStorage.getItem("organum.midi-map.v1"))),
        ),
      );
      await dialog.getByLabel("РЕГИСТР", { exact: true }).selectOption("reed");
      check(
        `${width}×${height}: editor updates the original node`,
        (await page
          .locator('[data-node-id="orgB"] select[aria-label="РЕГИСТР"]')
          .inputValue()) === "reed",
      );
      const lastControl = dialog.getByLabel("ГОЛОСА", { exact: true });
      await lastControl.scrollIntoViewIfNeeded();
      const visible = await lastControl.boundingBox();
      check(
        `${width}×${height}: long parameter list scrolls to last control`,
        !!visible && visible.y >= 0 && visible.y + visible.height <= height + 1,
      );
      await page.waitForTimeout(400);
      check(
        `${width}×${height}: inspector edit autosaves`,
        await page.evaluate(
          () =>
            JSON.parse(localStorage.getItem("organum.graph.v3")).graph.nodes.find(
              (n) => n.id === "orgB",
            ).params.reg === "reed",
        ),
      );
      await page.keyboard.press("Escape");
      check(
        `${width}×${height}: Escape closes editor and restores focus`,
        (await dialog.count()) === 0 &&
          (await page
            .getByRole("button", { name: "Ещё" })
            .evaluate((el) => el === document.activeElement)),
      );
      await context.close();
    }
    {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      const page = await context.newPage();
      await page.goto(url, { waitUntil: "load" });
      await page
        .locator('[data-node-id="orgB"]')
        .click({ button: "right", position: { x: 8, y: 6 } });
      await page.getByRole("menuitem", { name: "Параметры", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Параметры нод" });
      check(
        "inspector: node menu selects the exact node",
        (await dialog.getByLabel("НОДА").inputValue()) === "orgB",
      );
      for (let i = 0; i < 12; i++) await page.keyboard.press("Tab");
      check(
        "inspector: keyboard focus remains in the modal",
        await dialog.evaluate((el) => el.contains(document.activeElement)),
      );
      await page.keyboard.press("Escape");
      check(
        "inspector: focus returns to the selected node",
        await page
          .locator('[data-node-id="orgB"]')
          .evaluate((el) => el === document.activeElement),
      );
      await context.close();
    }
    // Actual touch/pen-style gestures: long holds must not fire the tap action.
    {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        hasTouch: true,
        isMobile: true,
      });
      const page = await context.newPage();
      await page.goto(url, { waitUntil: "load" });
      const cdp = await context.newCDPSession(page);
      const slider = page.locator('[data-node-id="scale"] input[type="range"]').first();
      const sliderBox = await slider.boundingBox();
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [
          { x: sliderBox.x + sliderBox.width / 2, y: sliderBox.y + sliderBox.height / 2 },
        ],
      });
      await page.waitForTimeout(650);
      check(
        "touch: holding a node slider does not open the node menu",
        (await page.getByRole("menu").count()) === 0,
      );
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      const help = page.getByRole("button", { name: "?", exact: true });
      const box = await help.boundingBox();
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
      });
      await page.getByRole("menu").waitFor({ state: "visible" });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.waitForTimeout(100);
      check(
        "touch: holding Help does not also open the help dialog",
        (await page.getByRole("dialog").count()) === 0,
      );
      if (await page.getByRole("menu").count()) await page.keyboard.press("Escape");
      await help.tap();
      check(
        "touch: a normal tap still opens Help",
        await page.getByRole("dialog").isVisible(),
      );
      await context.close();
    }
    // Two actual tabs with shared storage: an inactive tab cannot clobber a newer patch.
    {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        acceptDownloads: true,
      });
      const first = await context.newPage();
      await first.goto(url, { waitUntil: "load" });
      await first.waitForTimeout(500);
      const second = await context.newPage();
      await second.goto(url, { waitUntil: "load" });
      await second.waitForTimeout(500);
      check(
        "tabs: opening an identical patch causes no conflict",
        (await first.getByRole("alert").count()) === 0 &&
          (await second.getByRole("alert").count()) === 0,
      );
      await first.getByText("+ ОРГАН", { exact: true }).click();
      await second.getByRole("alert").waitFor({ state: "visible" });
      const external = await second.evaluate(() =>
        localStorage.getItem("organum.graph.v3"),
      );
      await second.getByText("+ ОРГАН", { exact: true }).click();
      await second.getByText("+ ОРГАН", { exact: true }).click();
      await second.waitForTimeout(450);
      check(
        "tabs: conflict blocks autosave but keeps both edits visible",
        (await second.evaluate(() => localStorage.getItem("organum.graph.v3"))) ===
          external && (await second.getByText("ОРГАН", { exact: true }).count()) === 5,
      );
      const [download] = await Promise.all([
        second.waitForEvent("download"),
        second.getByRole("button", { name: "Скачать исходник" }).click(),
      ]);
      check(
        "tabs: other tab's data can be backed up",
        readFileSync(await download.path(), "utf8") === external,
      );
      second.once("dialog", (dialog) => void dialog.dismiss());
      await second.getByRole("button", { name: "Заменить сохранение" }).click();
      check(
        "tabs: declining leaves the saved patch untouched",
        (await second.evaluate(() => localStorage.getItem("organum.graph.v3"))) ===
          external,
      );
      second.once("dialog", (dialog) => void dialog.accept());
      await second.getByRole("button", { name: "Заменить сохранение" }).click();
      await second.getByRole("alert").waitFor({ state: "hidden" });
      await first.getByRole("alert").waitFor({ state: "visible" });
      const replacement = await second.evaluate(() =>
        localStorage.getItem("organum.graph.v3"),
      );
      await first.close();
      check(
        "tabs: stale tab cannot overwrite on close",
        (await second.evaluate(() => localStorage.getItem("organum.graph.v3"))) ===
          replacement,
      );
      await context.close();
    }
    // End-to-end MIDI with a simulated Web MIDI device, including touch layout.
    {
      const context = await browser.newContext({
        viewport: { width: 360, height: 780 },
        hasTouch: true,
        isMobile: true,
      });
      const page = await context.newPage();
      await page.addInitScript(() => {
        const events = [];
        const output = {
          id: "synth",
          name: "Test synth",
          send: (bytes, time) => events.push({ bytes: Array.from(bytes), time }),
          clear: () => events.push({ clear: true }),
        };
        const access = {
          inputs: new Map(),
          outputs: new Map([[output.id, output]]),
          onstatechange: null,
        };
        Object.defineProperty(navigator, "requestMIDIAccess", {
          value: () => Promise.resolve(access),
          configurable: true,
        });
        window.__midiEvents = events;
      });
      await page.goto(url, { waitUntil: "networkidle" });
      await page.getByText("MIDI ВЫХ").click();
      await page.getByRole("button", { name: "ПОДКЛЮЧИТЬ MIDI" }).click();
      await page.getByLabel("MIDI-выход").selectOption("synth");
      await page.getByLabel("MIDI-канал выхода").selectOption("3");
      const bounds = await page.locator("details select").evaluateAll((els) =>
        els.map((el) => ({
          width: el.getBoundingClientRect().width,
          height: el.getBoundingClientRect().height,
          right: el.getBoundingClientRect().right,
        })),
      );
      check(
        "midi: touch controls fit and are at least 44×44",
        bounds.length === 2 &&
          bounds.every((b) => b.width >= 44 && b.height >= 44 && b.right <= 360),
      );
      await page.getByText("MIDI ВЫХ").click();
      await page.getByRole("button", { name: "ПУСК" }).click();
      await page.waitForFunction(
        () => window.__midiEvents.some((e) => e.bytes?.[0] === 0x92),
        null,
        { timeout: 10000 },
      );
      check(
        "midi: generator sends note-on and scheduled note-off on selected channel",
        await page.evaluate(
          () =>
            window.__midiEvents.some(
              (e) => e.bytes?.[0] === 0x92 && typeof e.time === "number",
            ) &&
            window.__midiEvents.some(
              (e) => e.bytes?.[0] === 0x82 && typeof e.time === "number",
            ),
        ),
      );
      await page.getByRole("button", { name: "СТОП" }).click();
      await page.waitForFunction(() =>
        window.__midiEvents.some((e) => e.bytes?.[0] === 0xb2 && e.bytes?.[1] === 123),
      );
      const events = await page.evaluate(() => window.__midiEvents);
      const allOff = events.findLastIndex(
        (e) => e.bytes?.[0] === 0xb2 && e.bytes?.[1] === 123,
      );
      check(
        "midi: stop clears queued messages before all-notes-off",
        allOff > 0 && events[allOff - 1].clear === true,
      );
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
        offlineNodes === 12,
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
