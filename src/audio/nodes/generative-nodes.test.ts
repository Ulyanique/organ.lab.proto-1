import { describe, expect, it } from "vitest";
import { createNode } from "../../core/graph/graph-ops";
import { makeStubEngine, type StubEngine } from "../../../tests/helpers/fake-audio";
import type { ScaleLike } from "../types";
import { ChordsRuntimeNode } from "./chords-node";
import { MelodyRuntimeNode } from "./melody-node";
import { PedalRuntimeNode } from "./pedal-node";

function fakeScale(): ScaleLike {
  return {
    chordDeg: 2,
    phrasePos: 0,
    intensity: 0.55,
    section: "exposition",
    sectionIntensity: 0.55,
    sectionPos: 0,
    midi: (degree: number) => 48 + degree,
    label: () => "C ФРИГИЙСКИЙ",
  };
}

describe("ChordsRuntimeNode.tick", () => {
  it("emits a triad on the first tick and schedules the chord degree", () => {
    const eng = makeStubEngine(7);
    eng.scaleResult = fakeScale();
    const rt = new ChordsRuntimeNode(eng, createNode("chords", 0, 0, "ch"));
    rt.tick(1);
    // Default voicing = triads + octave root → 4 notes at the first chord.
    expect(eng.emits.length).toBe(4);
    expect(eng.emits[0]?.ev.midi).toBe(48 + 7 * 1); // degree 0 + octave base
    expect(eng.notifies.some((n) => n.msg.startsWith("I ·"))).toBe(true);
    // chordDeg update was scheduled via eng.at()
    expect(eng.scheduled.length).toBe(1);
    eng.scheduled.forEach(({ fn }) => fn());
    expect(eng.scaleResult?.chordDeg).toBe(0);
  });

  it("waits silently when no scale is connected", () => {
    const eng = makeStubEngine(7);
    const rt = new ChordsRuntimeNode(eng, createNode("chords", 0, 0, "ch"));
    rt.tick(100);
    expect(eng.emits).toEqual([]);
  });
});

describe("MelodyRuntimeNode.tick", () => {
  it("emits notes within the scale and notifies with note names", () => {
    const eng = makeStubEngine(31);
    eng.scaleResult = fakeScale();
    const rt = new MelodyRuntimeNode(eng, createNode("melody", 0, 0, "mel"));
    rt.tick(30);
    expect(eng.emits.length).toBeGreaterThan(0);
    for (const { ev } of eng.emits) {
      expect(ev.midi).toBeGreaterThanOrEqual(48);
      expect(ev.vel).toBeGreaterThan(0);
      expect(ev.dur).toBeGreaterThan(0);
    }
    expect(eng.notifies.length).toBeGreaterThan(0);
  });

  it("pick() stays within ±4 degrees of the current position", () => {
    const eng = makeStubEngine(3);
    const rt = new MelodyRuntimeNode(eng, createNode("melody", 0, 0, "mel"));
    for (let i = 0; i < 50; i++) {
      const before = rt.pos;
      const next = rt.pick(0);
      expect(Math.abs(next - before)).toBeLessThanOrEqual(4);
    }
  });
});

describe("generative form, voice leading and motif (release 4)", () => {
  it("chords: every emitted chord is voiced in ascending order (led, not stacked)", () => {
    const eng = makeStubEngine(7);
    eng.scaleResult = fakeScale();
    const rt = new ChordsRuntimeNode(eng, createNode("chords", 0, 0, "ch"));
    rt.tick(120);
    expect(eng.emits.length).toBeGreaterThanOrEqual(12);
    for (let i = 0; i + 4 <= eng.emits.length; i += 4) {
      const group = eng.emits.slice(i, i + 4).map((e) => e.ev.midi);
      expect(group).toEqual([...group].sort((a, b) => a - b));
    }
  });

  it("chords: with form=1 the 8th chord of a phrase resolves to I", () => {
    const eng = makeStubEngine(7);
    eng.scaleResult = fakeScale();
    const node = createNode("chords", 0, 0, "ch");
    node.params = { ...node.params, form: 1 };
    const rt = new ChordsRuntimeNode(eng, node);
    rt.tick(300);
    const romans = eng.notifies
      .map((n) => n.msg.split(" ")[0])
      .filter((r): r is string => Boolean(r));
    expect(romans.length).toBeGreaterThanOrEqual(16);
    // Each 8-chord phrase resolves to I within its last two slots (the
    // cadence may land on slot 6 when the walk reaches V early).
    expect(romans.slice(6, 8)).toContain("I");
    expect(romans.slice(14, 16)).toContain("I");
  });

  it("melody: motif state is built and the run is deterministic per seed", () => {
    const run = () => {
      const eng = makeStubEngine(31);
      eng.scaleResult = fakeScale();
      const node = createNode("melody", 0, 0, "mel");
      node.params = { ...node.params, motif: 1, rest: 0 };
      const rt = new MelodyRuntimeNode(eng, node);
      rt.tick(90);
      expect(rt.motifSteps.length).toBeGreaterThanOrEqual(5);
      return eng.emits.map((e) => e.ev.midi);
    };
    const seq = run();
    expect(seq.length).toBeGreaterThan(5);
    expect(run()).toEqual(seq);
  });
});

describe("scale coordination (release 5)", () => {
  it("chords publish the phrase position of each sounding chord", () => {
    const eng = makeStubEngine(7);
    eng.scaleResult = fakeScale();
    const rt = new ChordsRuntimeNode(eng, createNode("chords", 0, 0, "ch"));
    rt.tick(200);
    const chords = eng.scheduled.length;
    expect(chords).toBeGreaterThanOrEqual(8);
    eng.scheduled.forEach(({ fn }) => fn());
    expect(eng.scaleResult?.phrasePos).toBe((chords - 1) % 8);
  });

  it("intensity scales chord velocity (arcVel 0.70 → 1.15)", () => {
    const firstVel = (intensity: number) => {
      const eng = makeStubEngine(7);
      const sc = fakeScale();
      sc.intensity = intensity;
      eng.scaleResult = sc;
      const rt = new ChordsRuntimeNode(eng, createNode("chords", 0, 0, "ch"));
      rt.tick(1);
      return eng.emits[0]?.ev.vel ?? 0;
    };
    expect(firstVel(1)).toBeGreaterThan(firstVel(0) * 1.5);
  });

  it("movement theme: the return reprises the stated theme exactly", () => {
    const eng = makeStubEngine(31);
    const sc = fakeScale();
    eng.scaleResult = sc;
    const node = createNode("melody", 0, 0, "mel");
    node.params = { ...node.params, rest: 0, rhythm: 1 };
    const rt = new MelodyRuntimeNode(eng, node);
    rt.tick(12);
    expect(rt.themeSteps.length).toBeGreaterThanOrEqual(5);
    expect(rt.motifSteps).toEqual(rt.themeSteps);
    // Section hops drive statement → transformation → exact reprise.
    sc.section = "development";
    rt.tick(26);
    expect(rt.motifSteps).not.toEqual(rt.themeSteps);
    sc.section = "calm";
    rt.tick(40);
    expect(rt.motifSteps).toEqual(rt.themeSteps);
    sc.section = "return";
    rt.tick(54);
    expect(rt.motifSteps).toEqual(rt.themeSteps);
    // A new movement after the return forgets the old theme.
    sc.section = "exposition";
    rt.tick(70);
    expect(rt.motifSteps).toEqual(rt.themeSteps);
  });

  it("melody refreshes its motif when the chord phrase wraps (cadence breath)", () => {
    const eng = makeStubEngine(31);
    const sc = fakeScale();
    sc.phrasePos = 5;
    eng.scaleResult = sc;
    const rt = new MelodyRuntimeNode(eng, createNode("melody", 0, 0, "mel"));
    rt.motifSteps = [0, 1, 2];
    rt.tick(6); // first notes under phrasePos 5
    sc.phrasePos = 0; // phrase wrapped
    rt.tick(30);
    expect(rt.motifSteps).not.toEqual([0, 1, 2]);
  });
});

describe("rhythmic cells (release 7)", () => {
  it("melody builds a rhythm cell and stays deterministic per seed", () => {
    const run = () => {
      const eng = makeStubEngine(31);
      eng.scaleResult = fakeScale();
      const node = createNode("melody", 0, 0, "mel");
      node.params = { ...node.params, rhythm: 1, rest: 0 };
      const rt = new MelodyRuntimeNode(eng, node);
      rt.tick(90);
      expect(rt.rhythmCell.length).toBeGreaterThanOrEqual(4);
      return eng.emits.map((e) => [e.t, e.ev.vel]);
    };
    expect(run()).toEqual(run());
  });

  it("with rhythm=1 gaps cluster on cell ratios, not uniformly", () => {
    const eng = makeStubEngine(31);
    eng.scaleResult = fakeScale();
    const node = createNode("melody", 0, 0, "mel");
    node.params = { ...node.params, rhythm: 1, rest: 0, pace: 1 };
    const rt = new MelodyRuntimeNode(eng, node);
    rt.tick(200);
    const times = eng.emits.map((e) => e.t);
    const gaps: number[] = [];
    for (let i = 1; i < times.length; i++)
      gaps.push((times[i] ?? 0) - (times[i - 1] ?? 0));
    expect(gaps.length).toBeGreaterThan(40);
    // Cell ratios {0.25..2}×density(≈0.9): most gaps land near 0.5/1/1.5/2 s.
    const near = gaps.filter((g) =>
      [0.45, 0.9, 1.35, 1.8].some((r) => Math.abs(g - r) / r < 0.18),
    ).length;
    expect(near / gaps.length).toBeGreaterThan(0.55);
  });
});

describe("PedalRuntimeNode.tick", () => {
  it("emits root+fifth drone notes by default", () => {
    const eng: StubEngine = makeStubEngine(13);
    eng.scaleResult = fakeScale();
    const node = createNode("pedal", 0, 0, "ped");
    node.params = { ...node.params, follow: 0 };
    const rt = new PedalRuntimeNode(eng, node);
    rt.tick(5);
    expect(eng.emits.length).toBeGreaterThanOrEqual(2);
    const midis = eng.emits.slice(0, 2).map((e) => e.ev.midi);
    expect(midis[0]).toBe(48 + 12); // root + octave
    expect(midis[1]).toBe(48 + 4 + 12); // fifth degree + octave
  });

  it("emits a single root when tone=root", () => {
    const eng = makeStubEngine(13);
    eng.scaleResult = fakeScale();
    const node = createNode("pedal", 0, 0, "ped");
    node.params = { ...node.params, tone: "root" };
    const rt = new PedalRuntimeNode(eng, node);
    rt.tick(5);
    expect(eng.emits).toHaveLength(1);
  });
});
