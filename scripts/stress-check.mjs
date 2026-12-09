/**
 * Stress harness for the audio engine (ROADMAP 0.4).
 *
 * Builds a synthetic patch of `count` nodes in the same shape as the factory
 * patch (scales fan out into generators, generators feed effects, effects
 * feed one output) so the engine sees realistic fan-in/fan-out rather than
 * `count` isolated nodes.
 *
 * Two modes:
 * - node (default): the real `Engine` on top of `FakeAudioContext`. Measures
 *   engine logic — sync, rewiring, scheduling — without browser rendering.
 *   Fast enough to be a CI gate.
 * - browser (`--browser`): loads the production build in Chromium via
 *   `scripts/browser-check.mjs`'s launcher, seeds the graph through
 *   localStorage, presses ПУСК and samples heap + frame timing. This is the
 *   only honest way to see the cost of talking to a real WebAudio graph.
 *
 * Reports JSON to stdout and writes `artifacts/stress/<mode>.json`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";

const root = fileURLToPath(new URL("..", import.meta.url));
const browser = process.argv.includes("--browser");

/* ---------------------------------- node --------------------------------- */

/**
 * Load a TypeScript module from a plain .mjs script: esbuild is already a
 * Vite dependency, so bundle the entry to a temp file instead of adding a
 * loader dependency. Keeps the harness dependency-free and in sync with src.
 */
async function loadTs(entry) {
  const { build } = await import("esbuild");
  const outfile = join("/tmp", `stress-${entry.replace(/\W+/g, "-")}.mjs`);
  await build({
    entryPoints: [join(root, entry)],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
    external: ["vitest"],
    outfile,
    logLevel: "silent",
  });
  return import(outfile);
}

async function runNode(count) {
  // The engine schedules through `window.*` (browser app); give Node the
  // timers it expects so the same code path runs unmodified.
  if (typeof globalThis.window === "undefined") {
    // Bind, don't wrap: `(fn, ms) => setInterval(fn, ms)` reads as an
    // implied eval to the linter and loses the extra `setInterval` arguments.
    globalThis.window = {
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };
  }
  const { Engine } = await loadTs("src/audio/engine.ts");
  const { FakeAudioContext } = await loadTs("tests/helpers/fake-audio.ts");

  const fake = new FakeAudioContext();
  const engine = new Engine({
    rng: () => 0.5,
    createContext: () => fake.asAudioContext(),
  });

  const { buildStressGraph } = await loadTs("src/audio/stress-graph.ts");
  const graph = buildStressGraph(count);
  engine.sync(graph.nodes, graph.edges);

  const t0 = performance.now();
  await engine.start();
  const startMs = performance.now() - t0;

  // Warm up (JIT + first-touch caches) so the first patch is not penalised.
  for (let i = 0; i < 5; i++) {
    engine.sync(graph.nodes, graph.edges);
    engine["tick"]();
  }

  // One scheduling tick costs what a 200 ms interval costs in production.
  const tick = () => {
    const t = performance.now();
    // Access the private tick through the public surface: a sync of an
    // unchanged graph plus the interval callback is not exposed, so call the
    // method directly (harness only).
    engine["tick"]();
    return performance.now() - t;
  };

  const tickSamples = [];
  for (let i = 0; i < 50; i++) tickSamples.push(tick());
  tickSamples.sort((a, b) => a - b);

  // Dragging one node = one sync per pointermove. Measure the real path:
  // a single node's params change, whole graph pushed in (what useEngineSync
  // does), repeated for `samples` distinct nodes.
  const samples = Math.min(20, graph.nodes.length);
  const tParam = performance.now();
  for (let i = 0; i < samples; i++) {
    const target = graph.nodes[i];
    engine.sync(
      graph.nodes.map((n) =>
        n.id === target.id ? { ...n, params: { ...n.params, level: 0.5 + i * 0.01 } } : n,
      ),
      graph.edges,
    );
  }
  const paramSweepMs = performance.now() - tParam;

  const tStop = performance.now();
  engine.stop();
  const stopMs = performance.now() - tStop;

  return {
    mode: "node",
    nodes: graph.nodes.length,
    edges: graph.edges.length,
    startMs: round(startMs),
    tickMedianMs: round(tickSamples[Math.floor(tickSamples.length / 2)]),
    tickP95Ms: round(tickSamples[Math.floor(tickSamples.length * 0.95)]),
    paramSyncMs: round(paramSweepMs / samples),
    paramSyncSamples: samples,
    stopMs: round(stopMs),
    // Audio-graph shape: oscillators/gains created, and how many node-to-node
    // connections the engine actually wired (the fake keeps these per node).
    oscNodes: fake.oscillators.length,
    gainNodes: fake.gains.length,
    wiredConnections: fake.gains.reduce((n, g) => n + g.connections.length, 0),
  };
}

/* -------------------------------- browser -------------------------------- */

async function runBrowser(count) {
  const chromium = (await import("@sparticuz/chromium")).default;
  const { chromium: playwrightChromium } = await import("playwright-core");

  // Same NSS extraction as scripts/browser-check.mjs (see its header).
  const libDir = join("/tmp", "al2023", "lib");
  if (!existsSync(join(libDir, "libnspr4.so"))) {
    mkdirSync(libDir, { recursive: true });
    const archive = join(root, "node_modules/@sparticuz/chromium/bin/al2023.tar.br");
    const tarPath = join("/tmp", "al2023.tar");
    writeFileSync(tarPath, brotliDecompressSync(readFileSync(archive)));
    execFileSync("tar", ["-xf", tarPath, "-C", join("/tmp", "al2023")], {
      stdio: "ignore",
    });
  }
  process.env.LD_LIBRARY_PATH = [libDir, process.env.LD_LIBRARY_PATH ?? ""]
    .filter(Boolean)
    .join(":");

  const distDir = join(root, "dist");
  if (!existsSync(join(distDir, "index.html")))
    throw new Error("run `npm run build` first");
  const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
  const server = createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    let f = join(distDir, p === "/" ? "index.html" : p.slice(1));
    if (!existsSync(f)) f = join(distDir, "index.html");
    res.writeHead(200, {
      "content-type": MIME[f.slice(f.lastIndexOf("."))] ?? "application/octet-stream",
    });
    res.end(readFileSync(f));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/`;

  const browserInstance = await playwrightChromium.launch({
    executablePath: await chromium.executablePath(),
    // Precise memory info: without it, `usedJSHeapSize` is bucketised.
    args: [...chromium.args, "--no-sandbox", "--enable-precise-memory-info"],
  });

  try {
    const page = await browserInstance.newPage({
      viewport: { width: 1440, height: 900 },
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

    const { buildStressGraph } = await loadTs("src/audio/stress-graph.ts");
    const graph = buildStressGraph(count);
    // Seed through the documented v3 envelope (what the app itself writes).
    await page.addInitScript(
      ([envelope, key]) => {
        localStorage.setItem(key, JSON.stringify(envelope));
      },
      [{ version: 3, savedAt: new Date().toISOString(), graph }, "organum.graph.v3"],
    );
    await page.goto(url, { waitUntil: "networkidle" });
    await page.locator("[data-node-id]").first().waitFor({ state: "visible" });

    const nodeCount = await page.locator("[data-node-id]").count();

    // Frame pacing: a 60 Hz timer that records the gap between wake-ups, so
    // stalls (GC, long tasks) show up as large gaps. Runs while the engine
    // plays; sampled raw and summarised in-page to avoid transfer skew.
    // Main-thread health via Long Tasks (what Lighthouse TBT is built on):
    // headless throttles timers, so frame pacing lies, but a task blocking
    // the thread is a direct, honest signal.
    await page.evaluate(() => {
      globalThis.__long = [];
      globalThis.__heapTimeline = [];
      if ("PerformanceObserver" in window) {
        const po = new PerformanceObserver((list) => {
          for (const e of list.getEntries())
            globalThis.__long.push(Math.round(e.duration));
        });
        po.observe({ entryTypes: ["longtask"] });
        globalThis.__po = po;
      }
      globalThis.__heapTimer = setInterval(() => {
        globalThis.__heapTimeline.push(performance.memory?.usedJSHeapSize ?? 0);
      }, 500);
    });
    const heapBefore = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? 0);

    await page.getByRole("button", { name: "ПУСК" }).click();
    await page.getByRole("button", { name: "СТОП" }).waitFor({ state: "visible" });
    const t0 = Date.now();
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(1000);
      const heap = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? 0);
      console.log(`INFO  t+${i + 1}s heap ${(heap / 1048576).toFixed(2)} MB`);
    }
    const playMs = Date.now() - t0;

    const running = await page.evaluate(() => {
      clearInterval(globalThis.__heapTimer);
      globalThis.__po?.disconnect();
      const heap = globalThis.__heapTimeline;
      const distinct = new Set(heap).size;
      const longTasksAvailable =
        PerformanceObserver.supportedEntryTypes?.includes("longtask") ?? false;
      return {
        longTasks: longTasksAvailable ? globalThis.__long.length : null,
        longestMs:
          longTasksAvailable && globalThis.__long.length
            ? Math.max(...globalThis.__long)
            : null,
        totalBlockingMs: longTasksAvailable
          ? globalThis.__long.reduce((n, d) => n + Math.max(0, d - 50), 0)
          : null,
        heapStartMb: (heap[0] ?? 0) / 1048576,
        heapEndMb: (heap.at(-1) ?? 0) / 1048576,
        heapPeakMb: Math.max(...heap, 0) / 1048576,
        // A single distinct value across 12 samples means the browser is
        // bucketising the heap figure — report it as unreliable, not as zero
        // growth (the mistake this harness made in its first draft).
        heapReliable: distinct > 1,
        longTasksAvailable,
      };
    });

    await page.getByRole("button", { name: "СТОП" }).click();
    await page.waitForTimeout(2500);
    const heapAfter = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? 0);

    return {
      mode: "browser",
      nodes: graph.nodes.length,
      renderedNodes: nodeCount,
      playMs,
      longTasks: running.longTasks,
      longestTaskMs: running.longestMs,
      totalBlockingMs: round(running.totalBlockingMs),
      heapStartMb: round(running.heapStartMb),
      heapPeakMb: round(running.heapPeakMb),
      heapEndMb: round(running.heapEndMb),
      heapReliable: running.heapReliable,
      longTasksAvailable: running.longTasksAvailable,
      heapBeforeMb: round(heapBefore / 1048576),
      heapAfterStopMb: round(heapAfter / 1048576),
      errors: errors.slice(0, 5),
      note: "Browser metrics are advisory in headless/SwiftShader environments; treat node mode as the gate.",
    };
  } finally {
    await browserInstance.close();
    server.close();
  }
}

function round(n) {
  return Math.round(n * 100) / 100;
}

/* --------------------------------- main ---------------------------------- */

async function main() {
  if (browser) {
    const big = await runBrowser(100);
    report(big);
    return;
  }
  const results = [];
  for (const n of [10, 50, 100]) results.push(await runNode(n));
  results.forEach(report);
  const hundred = results.at(-1);
  // Budgets: a 200 ms tick at 100 nodes must be cheap, and start must not
  // freeze the UI. Numbers are generous vs. observed — they catch regressions.
  const checks = [
    ["tick < 5 ms at 100 nodes", hundred.tickMedianMs < 5],
    ["start < 500 ms at 100 nodes", hundred.startMs < 500],
    // A sync per pointermove must fit in a 16 ms frame with room to spare.
    ["param sync (drag frame) < 4 ms at 100 nodes", hundred.paramSyncMs < 4],
  ];
  mkdirSync(join(root, "artifacts", "stress"), { recursive: true });
  writeFileSync(
    join(root, "artifacts", "stress", "node.json"),
    JSON.stringify(results, null, 2),
  );
  for (const [label, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  const failed = checks.filter(([, ok]) => !ok).length;
  console.log(
    failed === 0
      ? "\nstress: all budgets met."
      : `\nstress: ${failed} budget(s) exceeded.`,
  );
  process.exitCode = failed === 0 ? 0 : 1;
}

function report(r) {
  console.log(JSON.stringify(r, null, 2));
}

main().catch((err) => {
  console.error(`stress: ${err.message}`);
  process.exitCode = 2;
});
