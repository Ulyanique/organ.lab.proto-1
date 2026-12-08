#!/usr/bin/env node
/** Real OfflineAudioContext regression for voice stealing; not a realtime/dropout test. */
import { fileURLToPath } from "node:url";
import chromium from "@sparticuz/chromium";
import { chromium as playwrightChromium } from "playwright-core";
import { createServer } from "vite";
import { ensureNssLibraries } from "./chromium-nss.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
ensureNssLibraries(root);
const server = await createServer({
  root,
  configFile: false,
  appType: "custom",
  optimizeDeps: { noDiscovery: true },
  server: { host: "127.0.0.1", port: 0 },
});
server.middlewares.use((req, res, next) => {
  if (req.url !== "/") return next();
  res.setHeader("Content-Type", "text/html");
  res.end("<!doctype html><title>Organ voice test</title>");
});
let browser;
try {
  await server.listen();
  const address = server.httpServer.address();
  browser = await playwrightChromium.launch({
    executablePath: await chromium.executablePath(),
    args: [...chromium.args, "--no-sandbox"],
  });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${address.port}/`);
  const results = await page.evaluate(async () => {
    const { OrganRuntimeNode } = await import("/src/audio/nodes/organ-node.ts");
    const { createNode } = await import("/src/core/graph/graph-ops.ts");
    const render = async (notes, rate) => {
      const ctx = new OfflineAudioContext(2, rate * 2, rate);
      const node = createNode("organ", 0, 0, "o");
      node.params = {
        ...node.params,
        reg: "bourdon",
        temper: "equal",
        pitch: 440,
        voices: 4,
        quality: "std",
        attack: 0.02,
        release: 1,
        chorus: 0,
        chiff: 0,
        wind: 0,
        body: 0,
        rotor: 0,
        room: 0,
        trem: 0,
        width: 0,
        pedal: 0,
      };
      const engine = {
        ctx,
        master: null,
        noise: null,
        rng: () => 0.5,
        notify() {},
        emit() {},
        at() {},
        scaleFor() {
          return null;
        },
      };
      const organ = new OrganRuntimeNode(engine, node);
      organ.audioOut.connect(ctx.destination);
      for (const midi of notes) organ.receive({ midi, dur: 1.5, vel: 0.4 }, 0.3);
      return (await ctx.startRendering()).getChannelData(0);
    };
    // One-second DFT in a narrow band around each fundamental; the organ's
    // pressure model detunes pipes slightly, so compare nearby frequencies.
    const peak = (audio, rate, frequency) => {
      let best = 0;
      for (let delta = -3; delta <= 3; delta++) {
        const w = (2 * Math.PI * (frequency + delta)) / rate;
        let re = 0,
          im = 0;
        for (let n = 0; n < rate; n++) {
          const sample = audio[Math.floor(rate * 0.5) + n];
          re += sample * Math.cos(w * n);
          im += sample * Math.sin(w * n);
        }
        best = Math.max(best, Math.hypot(re, im) / rate);
      }
      return best;
    };
    const surviving = [62, 64, 65, 67];
    const out = [];
    for (const rate of [44100, 48000]) {
      const reference = await render(surviving, rate);
      const crowded = await render([60, ...surviving], rate);
      for (const midi of surviving) {
        const hz = 440 * 2 ** ((midi - 69) / 12);
        const base = peak(reference, rate, hz);
        const actual = peak(crowded, rate, hz);
        out.push({ rate, midi, base, actual, ratio: actual / base });
      }
    }
    return out;
  });
  for (const result of results) {
    const pass = result.base > 0.00001 && result.ratio > 0.3;
    console.log(
      `${pass ? "PASS" : "FAIL"} ${result.rate} Hz MIDI ${result.midi}: retained ${(result.ratio * 100).toFixed(1)}% of reference spectral peak`,
    );
    if (!pass) process.exitCode = 1;
  }
} finally {
  await browser?.close();
  await server.close();
}
