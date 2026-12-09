#!/usr/bin/env node
/**
 * Cross-engine production smoke. Firefox and WebKit use Playwright-managed
 * browsers; Chromium uses the bundled @sparticuz/chromium as in browser-check.
 * A silent analyser branch checks the actual factory patch's live audio output.
 * Playwright WebKit/Firefox are not branded Safari or a physical device.
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import chromiumBinary from "@sparticuz/chromium";
import { chromium, firefox, webkit } from "playwright-core";
import { ensureNssLibraries } from "./chromium-nss.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dist = resolve(root, "dist");
const engines = { chromium, firefox, webkit };
const engineName = process.argv[2] ?? "chromium";
if (!Object.hasOwn(engines, engineName)) {
  console.error("Usage: node scripts/cross-browser-check.mjs chromium|firefox|webkit");
  process.exit(2);
}

const mime = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};
const server = createServer((req, res) => {
  void (async () => {
    try {
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      const file = resolve(dist, `.${path === "/" ? "/index.html" : path}`);
      if (!file.startsWith(dist + sep)) {
        res.writeHead(403).end();
        return;
      }
      const data = await readFile(file);
      res.writeHead(200, {
        "content-type": mime[extname(file)] ?? "application/octet-stream",
      });
      res.end(data);
    } catch {
      res.writeHead(404).end();
    }
  })();
});

let browser;
let context;
try {
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const { port } = server.address();
  if (engineName === "chromium") ensureNssLibraries(root);
  const options =
    engineName === "chromium"
      ? {
          executablePath: await chromiumBinary.executablePath(),
          args: [...chromiumBinary.args, "--no-sandbox"],
        }
      : {};
  browser = await engines[engineName].launch(options);
  console.log(`INFO ${engineName} ${browser.version()}`);
  context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  await page.addInitScript(() => {
    // Observe the master feeding destination, without changing the audible path.
    const original = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (destination, ...args) {
      const result = original.call(this, destination, ...args);
      if (destination === this.context.destination && !window.__organumAudioProbe) {
        const analyser = this.context.createAnalyser();
        analyser.fftSize = 2048;
        const silent = this.context.createGain();
        silent.gain.value = 0;
        original.call(this, analyser);
        original.call(analyser, silent);
        original.call(silent, destination);
        window.__organumAudioProbe = { analyser, context: this.context };
      }
      return result;
    };
  });
  const check = (label, ok, detail = "") => {
    console.log(
      `${ok ? "PASS" : "FAIL"} ${engineName}: ${label}${detail ? ` — ${detail}` : ""}`,
    );
    if (!ok) throw new Error(label);
  };
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" });
  await page
    .locator("[data-node-id]")
    .first()
    .waitFor({ state: "visible", timeout: 10000 });
  check("factory patch rendered", (await page.locator("[data-node-id]").count()) === 12);
  await page.getByRole("button", { name: "ПУСК" }).click();
  await page
    .getByRole("button", { name: "СТОП" })
    .waitFor({ state: "visible", timeout: 10000 });
  check("transport starts", true);
  // Exercise the reverb debounce after a quick stop, then restart for audio.
  await page.getByRole("button", { name: "СТОП" }).click();
  await page
    .getByRole("button", { name: "ПУСК" })
    .waitFor({ state: "visible", timeout: 10000 });
  await page.waitForTimeout(400);
  check("quick stop leaves no async errors", errors.length === 0, errors.join("; "));
  await page.evaluate(() => {
    window.__organumAudioProbe = null;
  });
  await page.getByRole("button", { name: "ПУСК" }).click();
  await page
    .getByRole("button", { name: "СТОП" })
    .waitFor({ state: "visible", timeout: 10000 });
  await page.waitForFunction(
    () => {
      const probe = window.__organumAudioProbe;
      if (!probe || probe.context.state !== "running") return false;
      const data = new Float32Array(probe.analyser.fftSize);
      probe.analyser.getFloatTimeDomainData(data);
      return data.some((sample) => Math.abs(sample) > 1e-6);
    },
    null,
    { timeout: 20000, polling: 200 },
  );
  const audio = await page.evaluate(() => ({
    state: window.__organumAudioProbe.context.state,
    sampleRate: window.__organumAudioProbe.context.sampleRate,
  }));
  check(
    "real-time factory patch emits non-silent Web Audio",
    true,
    `${audio.state}, ${audio.sampleRate} Hz`,
  );
  // Change scale while the chord bed is sounding; the engine must remain live.
  const scale = page.locator('[data-node-id="scale"]');
  await scale.getByLabel("ТОНИКА", { exact: true }).selectOption("0");
  await scale.getByLabel("ЛАД", { exact: true }).selectOption("aeolian");
  await page.waitForFunction(
    () => {
      const saved = JSON.parse(localStorage.getItem("organum.graph.v3") ?? "null");
      const scale = saved?.graph?.nodes?.find((node) => node.id === "scale");
      return scale?.params?.root === "0" && scale?.params?.mode === "aeolian";
    },
    null,
    { timeout: 10000 },
  );
  check(
    "key and mode can change during playback without stopping Web Audio",
    await page.evaluate(() => window.__organumAudioProbe?.context.state === "running"),
  );
  await page.getByRole("button", { name: "СТОП" }).click();
  await page
    .getByRole("button", { name: "ПУСК" })
    .waitFor({ state: "visible", timeout: 10000 });
  check("transport stops", true);
  await page.locator('[data-palette-add="filter"]').click();
  check("graph edit", (await page.locator("[data-node-id]").count()) === 13);
  await page.waitForFunction(
    () => {
      try {
        return (
          JSON.parse(localStorage.getItem("organum.graph.v3") ?? "null")?.graph?.nodes
            ?.length === 13
        );
      } catch {
        return false;
      }
    },
    null,
    { timeout: 10000 },
  );
  await page.reload({ waitUntil: "load" });
  await page
    .locator("[data-node-id]")
    .first()
    .waitFor({ state: "visible", timeout: 10000 });
  check("graph survives reload", (await page.locator("[data-node-id]").count()) === 13);
  // Isolate the real melody path: chords and pedal may run, but cannot
  // reach an organ. With rests disabled a non-silent master then proves the
  // melody → organ → effects path produces audio, not merely the chord bed.
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("organum.graph.v3"));
    saved.graph.edges = saved.graph.edges.filter(
      (edge) => edge.from !== "chords" && edge.from !== "pedal",
    );
    const melody = saved.graph.nodes.find((node) => node.id === "melody");
    Object.assign(melody.params, { rest: 0, pace: 1, range: 3, motif: 1 });
    localStorage.setItem("organum.graph.v3", JSON.stringify(saved));
  });
  await page.reload({ waitUntil: "load" });
  await page.getByRole("button", { name: "ПУСК" }).click();
  await page.waitForFunction(
    () => {
      const probe = window.__organumAudioProbe;
      if (!probe || probe.context.state !== "running") return false;
      const data = new Float32Array(probe.analyser.fftSize);
      probe.analyser.getFloatTimeDomainData(data);
      return data.some((sample) => Math.abs(sample) > 1e-6);
    },
    null,
    { timeout: 20000, polling: 200 },
  );
  check("isolated melody path emits non-silent Web Audio", true);
  await page.getByRole("button", { name: "СТОП" }).click();
  check("no page errors", errors.length === 0, errors.join("; "));
} catch (error) {
  console.error(`cross-browser-check (${engineName}): ${error.message}`);
  process.exitCode = 1;
} finally {
  await context?.close();
  await browser?.close();
  await new Promise((resolveClose) => server.close(resolveClose));
}
