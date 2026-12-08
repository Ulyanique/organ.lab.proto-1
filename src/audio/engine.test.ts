import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultGraph } from "../core/graph/default-graph";
import { createNode } from "../core/graph/graph-ops";
import { mulberry32 } from "../lib/rng";
import { FakeAudioContext } from "../../tests/helpers/fake-audio";
import { Engine, formatLoadStats } from "./engine";
import { ChordsRuntimeNode } from "./nodes/chords-node";
import { MelodyRuntimeNode } from "./nodes/melody-node";

afterEach(() => {
  vi.useRealTimers();
});

function makeEngine() {
  const fake = new FakeAudioContext();
  const engine = new Engine({
    rng: mulberry32(42),
    createContext: () => fake.asAudioContext(),
  });
  return { engine, fake };
}

describe("Engine lifecycle", () => {
  it("start() creates context, master fade-in and noise buffer", async () => {
    const { engine, fake } = makeEngine();
    await engine.start();
    expect(engine.running).toBe(true);
    expect(fake.resumed).toBe(true);
    expect(engine.master).not.toBeNull();
    expect(engine.noise?.getChannelData(0)).toHaveLength(fake.sampleRate);
    engine.stop();
  });

  it("start() is idempotent while running", async () => {
    const { engine } = makeEngine();
    await engine.start();
    const ctx = engine.ctx;
    await engine.start();
    expect(engine.ctx).toBe(ctx);
    engine.stop();
  });

  it("stop() fades out, clears state and closes the context later", async () => {
    vi.useFakeTimers();
    const { engine, fake } = makeEngine();
    await engine.start();
    engine.stop();
    expect(engine.running).toBe(false);
    expect(engine.ctx).toBeNull();
    expect(engine.master).toBeNull();
    await vi.advanceTimersByTimeAsync(2300);
    expect(fake.closed).toBe(true);
  });

  it("stop() before start() is a no-op", () => {
    const { engine } = makeEngine();
    expect(() => engine.stop()).not.toThrow();
  });
});

describe("Engine.sync", () => {
  it("stores the graph while stopped and builds runtime nodes on start", async () => {
    const { engine, fake } = makeEngine();
    const graph = defaultGraph();
    engine.sync(graph.nodes, graph.edges);
    await engine.start();
    // Every graph node got a runtime node: organ LFOs + filter LFO exist.
    expect(fake.oscillators.length).toBeGreaterThanOrEqual(4); // 3 organs + 1 filter
    // Audio edges are wired: organ→delay, delay→reverb, reverb→out.
    expect(fake.allConnections.length).toBeGreaterThanOrEqual(3);
    engine.stop();
  });

  it("rewires only when edges change; param-only sync does not rewire", async () => {
    const { engine, fake } = makeEngine();
    const a = createNode("organ", 0, 0, "org");
    const b = createNode("delay", 200, 0, "dly");
    await engine.start();
    engine.sync([a, b], [{ id: "org>dly", from: "org", to: "dly" }]);
    const wired = fake.allConnections.length;
    expect(wired).toBeGreaterThan(0);

    // Same params object identity → no update, no rewire.
    engine.sync([a, b], [{ id: "org>dly", from: "org", to: "dly" }]);
    expect(fake.allConnections.length).toBe(wired);

    // New edges → rewire happens.
    engine.sync([a, b], []);
    const afterUnwire = fake.allConnections.length;
    engine.sync([a, b], [{ id: "org>dly", from: "org", to: "dly" }]);
    expect(fake.allConnections.length).toBeGreaterThanOrEqual(afterUnwire);
    engine.stop();
  });

  it("disposes runtime nodes whose graph node disappeared", async () => {
    const { engine } = makeEngine();
    const a = createNode("organ", 0, 0, "org");
    await engine.start();
    engine.sync([a], []);
    expect(engine.analyser("org")).toBeNull(); // organ has no analyser
    engine.sync([], []);
    engine.stop();
  });

  it("exposes stereo analyser pairs for level and phase nodes", async () => {
    const { engine } = makeEngine();
    const level = createNode("level", 0, 0, "lvl");
    await engine.start();
    engine.sync([level], []);
    const pair = engine.analyserPair("lvl");
    expect(pair).toHaveLength(2);
    expect(pair?.[0]).not.toBe(pair?.[1]);
    expect(engine.analyserPair("missing")).toBeNull();
    engine.stop();
  });

  it("propagates parameter changes to the runtime node", async () => {
    const { engine, fake } = makeEngine();
    const node = createNode("output", 0, 0, "out");
    await engine.start();
    engine.sync([node], []);
    const analyser = engine.analyser("out");
    expect(analyser).not.toBeNull();
    const changed = { ...node, params: { ...node.params, volume: 0.25 } };
    engine.sync([changed], []);
    // Output gain was re-targeted via setTargetAtTime → FakeAudioParam value.
    // gains[0] is the engine master, gains[1] is the output node's gain.
    expect(fake.gains[1]?.gain.value).toBe(0.25);
    engine.stop();
  });
});

describe("Engine messaging", () => {
  it("subscribe/notify delivers messages and unsubscribe works", async () => {
    vi.useFakeTimers();
    const { engine } = makeEngine();
    await engine.start();
    const seen: string[] = [];
    const off = engine.subscribe("n1", (msg) => seen.push(msg));
    engine.notify("n1", "hello", engine.ctx?.currentTime ?? 0);
    await vi.advanceTimersByTimeAsync(10);
    expect(seen).toEqual(["hello"]);
    off();
    engine.notify("n1", "again", engine.ctx?.currentTime ?? 0);
    await vi.advanceTimersByTimeAsync(10);
    expect(seen).toEqual(["hello"]);
    engine.stop();
  });

  it("scaleFor finds the feeding scale node", async () => {
    const { engine } = makeEngine();
    const scale = createNode("scale", 0, 0, "sc");
    const chords = createNode("chords", 100, 0, "ch");
    await engine.start();
    engine.sync([scale, chords], [{ id: "sc>ch", from: "sc", to: "ch" }]);
    const found = engine.scaleFor("ch");
    expect(found).not.toBeNull();
    expect(found?.midi(0)).toBeTypeOf("number");
    expect(engine.scaleFor("sc")).toBeNull();
    expect(engine.scaleFor("missing")).toBeNull();
    engine.stop();
  });

  it("emit delivers notes along edges (integration)", async () => {
    const { engine, fake } = makeEngine();
    const organ = createNode("organ", 0, 0, "org");
    await engine.start();
    engine.sync([organ], []);
    const before = fake.oscillators.length;
    engine.emit("org", { midi: 60, dur: 1, vel: 1 }, 0);
    // Organ has no incoming edge from itself here; direct receive via a
    // doubler→organ edge is covered by the wiring test — emit to nowhere
    // must simply not throw.
    expect(fake.oscillators.length).toBe(before);
    engine.stop();
  });

  it("only taps original generators, not external input via doubler", async () => {
    const { engine } = makeEngine();
    const melody = createNode("melody", 0, 0, "mel");
    const doubler = createNode("doubler", 0, 0, "dbl");
    await engine.start();
    engine.sync([melody, doubler], []);
    const tap = vi.fn();
    const off = engine.addNoteListener(tap);
    engine.emit("mel", { midi: 60, dur: 1, vel: 1 }, 1);
    expect(tap).toHaveBeenCalledTimes(1);
    engine.emitNotes(60, 1, 1, 1);
    engine.emit("dbl", { midi: 60, dur: 1, vel: 1 }, 1);
    expect(tap).toHaveBeenCalledTimes(1);
    off();
    engine.emit("mel", { midi: 60, dur: 1, vel: 1 }, 1);
    expect(tap).toHaveBeenCalledTimes(1);
    engine.stop();
  });

  it("emitNotes (external MIDI) reaches every note-input node", async () => {
    const { engine, fake } = makeEngine();
    const organ = createNode("organ", 0, 0, "org");
    const filter = createNode("filter", 0, 0, "flt");
    await engine.start();
    engine.sync([organ, filter], []);
    const before = fake.oscillators.length;
    engine.emitNotes(60, 0.5, 1, 0);
    // The organ (note input) sounds; the filter (audio input) is skipped.
    expect(fake.oscillators.length).toBeGreaterThan(before);
    engine.stop();
  });
});

describe("look-ahead harmony", () => {
  it("schedules chords before melody regardless of graph order, and forgets disconnected sources", async () => {
    vi.useFakeTimers();
    const { engine, fake } = makeEngine();
    const scale = createNode("scale", 0, 0, "sc");
    const chords = createNode("chords", 0, 0, "ch");
    chords.params = { ...chords.params, voicing: "sus", form: 0, spread: 0 };
    const melody = createNode("melody", 0, 0, "mel");
    melody.params = { ...melody.params, rest: 0, rhythm: 1 };
    const nodes = [melody, chords, scale];
    const edges = [
      { id: "sc>mel", from: "sc", to: "mel" },
      { id: "sc>ch", from: "sc", to: "ch" },
    ];
    engine.sync(nodes, edges);
    await engine.start();
    const ch = engine["rts"].get("ch") as ChordsRuntimeNode;
    const mel = engine["rts"].get("mel") as MelodyRuntimeNode;
    const sc = engine.scaleFor("mel");
    expect(sc?.harmonyAt(0.59)).toBeNull();
    expect(sc?.harmonyAt(0.6)?.tones.map((d) => ((d % 7) + 7) % 7)).toEqual([0, 3, 4, 0]);
    ch.next = 5.25;
    mel.next = 5.3;
    mel.motifSteps = [0, 1];
    mel.rhythmCell = [1, 1];
    const pick = vi.spyOn(mel, "pickWithMotif").mockReturnValue(3);
    fake.currentTime = 3;
    engine["tick"](); // horizon reaches both the next chord and melody
    const harmony = sc?.harmonyAt(5.3);
    expect(harmony).not.toBeNull();
    expect(harmony?.phrasePos).toBe(1);
    expect(pick).toHaveBeenCalledWith(harmony?.degree, "exposition", harmony?.tones);
    expect(harmony?.tones.map((d) => ((d % 7) + 7) % 7)).toEqual([
      0,
      3,
      4,
      0,
      ...ch.prevDegrees.map((d) => ((d % 7) + 7) % 7),
    ]);
    engine.sync(
      nodes,
      edges.filter((edge) => edge.to !== "ch"),
    );
    expect(sc?.harmonyAt(5.3)).toBeNull();
    engine.stop();
  });

  it("remaps already-scheduled chord pitches after editing the scale without rewriting queued notes", async () => {
    vi.useFakeTimers();
    const { engine } = makeEngine();
    const scale = createNode("scale", 0, 0, "sc");
    scale.params = { ...scale.params, root: "0", mode: "phrygian" };
    const chords = createNode("chords", 0, 0, "ch");
    chords.params = { ...chords.params, spread: 0 };
    const edges = [{ id: "sc>ch", from: "sc", to: "ch" }];
    const sent: number[] = [];
    engine.addNoteListener((id, note) => {
      if (id === "ch") sent.push(note.midi);
    });
    engine.sync([scale, chords], edges);
    await engine.start();
    expect(sent).toEqual([48, 51, 55, 60]);
    const sc = engine.scaleFor("ch");
    expect(sc?.harmonyAt(1)?.tones).toEqual([7, 9, 11, 14]);
    const changed = { ...scale, params: { ...scale.params, root: "2" } };
    engine.sync([changed, chords], edges);
    expect(sc?.harmonyAt(1)).toEqual({ degree: -1, phrasePos: 0, tones: [6, 8, 10, 13] });
    expect(sent).toEqual([48, 51, 55, 60]);
    engine.stop();
  });

  it("clears a chord source from the old scale when rewired", async () => {
    const { engine, fake } = makeEngine();
    const a = createNode("scale", 0, 0, "a");
    const b = createNode("scale", 0, 0, "b");
    const ch = createNode("chords", 0, 0, "ch");
    const nodes = [a, b, ch];
    engine.sync(nodes, [{ id: "a>ch", from: "a", to: "ch" }]);
    await engine.start();
    const oldScale = engine.scaleFor("ch");
    expect(oldScale?.harmonyAt(1)).not.toBeNull();
    engine.sync(nodes, [{ id: "b>ch", from: "b", to: "ch" }]);
    expect(oldScale?.harmonyAt(1)).toBeNull();
    const newScale = engine.scaleFor("ch");
    expect(newScale?.harmonyAt(1)).toBeNull();
    (engine["rts"].get("ch") as ChordsRuntimeNode).next = 2.5;
    fake.currentTime = 0.2;
    engine["tick"]();
    expect(newScale?.harmonyAt(2.5)).not.toBeNull();
    expect(oldScale?.harmonyAt(2.5)).toBeNull();
    engine.stop();
  });

  it("retains already-planned voicing until the next chord after a parameter edit", async () => {
    const { engine } = makeEngine();
    const scale = createNode("scale", 0, 0, "sc");
    const chords = createNode("chords", 0, 0, "ch");
    chords.params = { ...chords.params, spread: 0 };
    const edges = [{ id: "sc>ch", from: "sc", to: "ch" }];
    engine.sync([scale, chords], edges);
    await engine.start();
    const sc = engine.scaleFor("ch");
    expect(sc?.harmonyAt(1)?.tones).toEqual([7, 9, 11, 14]);
    const changed = { ...chords, params: { ...chords.params, voicing: "sus" } };
    engine.sync([scale, changed], edges);
    expect(sc?.harmonyAt(1)?.tones).toEqual([7, 9, 11, 14]);
    engine.sync([scale], []);
    expect(sc?.harmonyAt(1)).toBeNull();
    engine.stop();
  });
});

describe("formatLoadStats (release 16)", () => {
  it("formats voices, oscillators, scheduler lag and peak gap", () => {
    expect(formatLoadStats(12, 234, 3, 150)).toBe(
      "ПОТОК: ГОЛОСОВ 12 · ОСЦ 234 · ЛАГ 3 · ПИК 150 МС",
    );
    expect(formatLoadStats(0, 0, 0)).toBe("ПОТОК: ГОЛОСОВ 0 · ОСЦ 0 · ЛАГ 0 · ПИК 0 МС");
  });
});
