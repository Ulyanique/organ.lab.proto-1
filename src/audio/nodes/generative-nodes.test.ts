import { describe, expect, it, vi } from "vitest";
import { createNode } from "../../core/graph/graph-ops";
import { makeStubEngine, type StubEngine } from "../../../tests/helpers/fake-audio";
import type { ScaleLike } from "../types";
import { HarmonyTimeline } from "../harmony-timeline";
import { ChordsRuntimeNode } from "./chords-node";
import { MelodyRuntimeNode } from "./melody-node";
import { PedalRuntimeNode } from "./pedal-node";
import { ScaleRuntimeNode } from "./scale-node";

function fakeScale(): ScaleLike & { chordDeg: number; phrasePos: number } {
  const timeline = new HarmonyTimeline();
  return {
    chordDeg: 2,
    phrasePos: 0,
    intensity: 0.55,
    section: "exposition",
    sectionIntensity: 0.55,
    sectionPos: 0,
    midi: (degree: number) => 48 + degree,
    label: () => "C ФРИГИЙСКИЙ",
    harmonyAt(time) {
      return (
        timeline.at(time) ?? {
          degree: this.chordDeg,
          phrasePos: this.phrasePos,
          tones: [this.chordDeg, this.chordDeg + 2, this.chordDeg + 4],
        }
      );
    },
    scheduleHarmony(source, time, harmony) {
      timeline.schedule(source, time, harmony, 0);
    },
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
    expect(eng.scaleResult?.harmonyAt(0.6)?.degree).toBe(0);
    expect(eng.scaleResult?.harmonyAt(0.6)?.tones).toEqual([0]);
  });

  it("publishes exactly the emitted note starts and durations, including overlaps", () => {
    const eng = makeStubEngine(16);
    const sc = fakeScale();
    eng.scaleResult = sc;
    const node = createNode("chords", 0, 0, "ch");
    node.params = { ...node.params, length: 4, spread: 4, voicing: "sevenths" };
    const rt = new ChordsRuntimeNode(eng, node);
    rt.tick(30);
    expect(eng.emits.length).toBeGreaterThan(12);
    for (const emitted of eng.emits) {
      for (const time of [emitted.t, emitted.t + emitted.ev.dur]) {
        const expected = eng.emits
          .filter((note) => note.t <= time && time < note.t + note.ev.dur)
          .map((note) => note.ev.midi - 48 - 7)
          .sort((a, b) => a - b);
        const actual = [...(sc.harmonyAt(time)?.tones ?? [])].sort((a, b) => a - b);
        expect(actual).toEqual(expected);
      }
    }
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

  it("relates main note duration to the actual rhythmic slot and legato", () => {
    const run = (cell: number, rhythm: number, hold: number, intensity: number) => {
      const eng = makeStubEngine(3);
      eng.rng = () => 0.5;
      const sc = fakeScale();
      sc.intensity = intensity;
      eng.scaleResult = sc;
      const node = createNode("melody", 0, 0, "mel");
      node.params = { ...node.params, rest: 0, pace: 1, rhythm, hold };
      const rt = new MelodyRuntimeNode(eng, node);
      rt.motifSteps = [0];
      rt.rhythmCell = [cell];
      rt.tick(5.01);
      const note = eng.emits[0]!;
      return { duration: note.ev.dur, gap: rt.next - note.t };
    };
    for (const rhythm of [0, 0.5, 1]) {
      for (const cell of [0.25, 1, 2]) {
        for (const intensity of [0, 1]) {
          const short = run(cell, rhythm, 0.6, intensity);
          const long = run(cell, rhythm, 3, intensity);
          // rng=0.5 gives articulation 1.1; long legato can overlap.
          expect(short.duration / short.gap).toBeCloseTo(0.6 * 1.1);
          expect(long.duration / long.gap).toBeCloseTo(3 * 1.1);
          expect(long.duration).toBeGreaterThan(long.gap);
        }
      }
    }
    expect(run(0.25, 1, 1, 0.5).duration).toBeLessThan(run(2, 1, 1, 0.5).duration);
  });

  it.each(["phrase", "cadence", "both"])(
    "leaves a planned opening at a %s boundary without starting an answer there",
    (boundary) => {
      const eng = makeStubEngine(3);
      eng.rng = () => 0.25; // would start a countervoice in development
      const sc = fakeScale();
      sc.section = "development";
      eng.scaleResult = sc;
      const node = createNode("melody", 0, 0, "mel");
      node.params = { ...node.params, rest: 0, pace: 1, rhythm: 1, hold: 3 };
      const rt = new MelodyRuntimeNode(eng, node);
      rt.lastSection = "development";
      rt.lastMelodyPos = 2;
      rt.motifSteps = [0];
      rt.rhythmCell = [2];
      rt.count = boundary === "cadence" ? 0 : 4;
      rt.lastPhrasePos = boundary === "phrase" ? 0 : 7;
      vi.spyOn(rt, "refreshMotif").mockImplementation(() => {});
      rt.tick(5.01);
      expect(eng.emits).toHaveLength(1);
      const note = eng.emits[0]!;
      expect(note.ev.dur).toBeCloseTo((rt.next - note.t) * 0.75);
      expect(rt.next - (note.t + note.ev.dur)).toBeGreaterThan(0);
      expect(rt.lastMelodyPos).not.toBeNull();
    },
  );

  it("allows an answer on an ordinary development note, but does not lengthen a short phrase ending", () => {
    const eng = makeStubEngine(3);
    eng.rng = () => 0.25;
    const sc = fakeScale();
    sc.section = "development";
    eng.scaleResult = sc;
    const node = createNode("melody", 0, 0, "mel");
    node.params = { ...node.params, rest: 0, pace: 1, rhythm: 1, hold: 0.6 };
    const rt = new MelodyRuntimeNode(eng, node);
    rt.lastSection = "development";
    rt.lastMelodyPos = 2;
    rt.motifSteps = [0];
    rt.rhythmCell = [1, 1];
    rt.tick(5.01);
    expect(eng.emits).toHaveLength(2);
    expect(eng.emits[1]!.t).toBeGreaterThan(eng.emits[0]!.t);
    const duration = eng.emits[0]!.ev.dur;
    rt.count = 4;
    rt.counterCooldown = 0;
    const next = rt.next;
    rt.tick(next + 0.01);
    expect(eng.emits).toHaveLength(3);
    expect(eng.emits[2]!.ev.dur).toBeCloseTo(duration);
    expect(eng.emits[2]!.ev.dur).toBeLessThan((rt.next - next) * 0.75);
  });

  it("keeps counterpoint on ordinary notes and keeps complete event sequences seeded", () => {
    const run = () => {
      const eng = makeStubEngine(17);
      const sc = fakeScale();
      sc.section = "development";
      eng.scaleResult = sc;
      const node = createNode("melody", 0, 0, "mel");
      node.params = { ...node.params, rest: 0, pace: 1, rhythm: 1, hold: 2 };
      const rt = new MelodyRuntimeNode(eng, node);
      rt.tick(100);
      return eng.emits;
    };
    const events = run();
    expect(events.length).toBeGreaterThan(20);
    expect(events.some(({ ev }) => ev.vel < 0.4)).toBe(true);
    expect(run()).toEqual(events);
  });

  it("shapes actual melody events and tracks leaps across rests and range changes", () => {
    const eng = makeStubEngine(31);
    eng.scaleResult = fakeScale();
    const node = createNode("melody", 0, 0, "mel");
    node.params = { ...node.params, rest: 0, rhythm: 0, range: 8, pace: 1 };
    const rt = new MelodyRuntimeNode(eng, node);
    rt.phrase = 1000;
    rt.motifSteps = [0];
    vi.spyOn(rt, "pickWithMotif")
      .mockReturnValueOnce(4)
      .mockReturnValueOnce(8)
      .mockReturnValueOnce(10)
      .mockReturnValueOnce(8);
    const tickNote = () => rt.tick(rt.next + 0.001);
    tickNote();
    tickNote();
    expect(rt.lastMelodyInterval).toBe(4);
    rt.update({ ...node.params, rest: 0.9 });
    eng.rng = () => 0.1;
    tickNote(); // a rest must not erase the previous sounded leap
    expect(rt.lastMelodyInterval).toBe(4);
    expect(eng.emits).toHaveLength(2);
    rt.update(node.params);
    tickNote();
    expect(rt.lastMelodyPos).toBe(7); // contrary step after the leap
    expect(eng.emits[2]?.ev.midi).toBe(48 + 14 + 7);
    rt.update({ ...node.params, range: 3 });
    tickNote();
    expect(rt.lastMelodyPos).toBe(3);
    expect(rt.pos).toBe(3);
    expect(eng.emits[3]?.ev.midi).toBe(48 + 14 + 3);
  });

  it("settles cell starts toward the reported triad while preserving weak passing notes and motif", () => {
    const eng = makeStubEngine(31);
    const sc = fakeScale();
    sc.chordDeg = 0;
    eng.scaleResult = sc;
    const node = createNode("melody", 0, 0, "mel");
    node.params = { ...node.params, rest: 0, rhythm: 1, range: 8, pace: 1 };
    const rt = new MelodyRuntimeNode(eng, node);
    rt.phrase = 1000;
    rt.motifSteps = [0, 1, 2];
    rt.rhythmCell = [1, 1, 1];
    vi.spyOn(rt, "pickWithMotif").mockReturnValue(3);
    rt.tick(rt.next + 0.001);
    expect(rt.lastMelodyPos).toBe(2);
    rt.tick(rt.next + 0.001);
    expect(rt.lastMelodyPos).toBe(3);
    expect(rt.motifSteps).toEqual([0, 1, 2]);
  });

  it("chooses the planned voicing at each melody onset, even before it is sounding now", () => {
    const eng = makeStubEngine(31);
    const sc = fakeScale();
    sc.scheduleHarmony("ch", 5.1, {
      degree: 0,
      rootMidi: 48,
      phrasePos: 0,
      voices: [0, 3, 4, 7].map((degree) => ({
        degree,
        midi: 48 + degree,
        start: 5.1,
        end: 5.4,
      })),
    });
    sc.scheduleHarmony("ch", 5.4, {
      degree: 0,
      rootMidi: 48,
      phrasePos: 1,
      voices: [0, 2, 4, 7].map((degree) => ({
        degree,
        midi: 48 + degree,
        start: 5.4,
        end: 10,
      })),
    });
    eng.scaleResult = sc;
    const node = createNode("melody", 0, 0, "mel");
    node.params = { ...node.params, rest: 0, rhythm: 1, range: 8, pace: 1 };
    const rt = new MelodyRuntimeNode(eng, node);
    rt.phrase = 1000;
    rt.motifSteps = [0, 1];
    rt.rhythmCell = [1, 1];
    vi.spyOn(rt, "pickWithMotif").mockReturnValue(3);
    rt.next = 5.2;
    rt.tick(5.21);
    expect(eng.emits[0]?.ev.midi).toBe(48 + 14 + 3); // sus fourth
    rt.next = 5.5;
    rt.rhythmIdx = 0;
    rt.tick(5.51);
    expect(eng.emits[1]?.ev.midi).toBe(48 + 14 + 2); // triad third
  });

  it("follows voices as they enter, including a late note of the preceding chord", () => {
    const eng = makeStubEngine(31);
    const sc = fakeScale();
    sc.scheduleHarmony("ch", 5, {
      degree: 0,
      rootMidi: 48,
      phrasePos: 0,
      voices: [
        { degree: 0, midi: 48, start: 5, end: 10 },
        { degree: 3, midi: 51, start: 6, end: 10 },
      ],
    });
    sc.scheduleHarmony("ch", 5.5, {
      degree: 4,
      rootMidi: 52,
      phrasePos: 1,
      voices: [{ degree: 4, midi: 52, start: 5.5, end: 10 }],
    });
    eng.scaleResult = sc;
    const node = createNode("melody", 0, 0, "mel");
    node.params = { ...node.params, rest: 0, rhythm: 1, range: 8, pace: 1 };
    const rt = new MelodyRuntimeNode(eng, node);
    rt.phrase = 1000;
    rt.motifSteps = [0, 1];
    rt.rhythmCell = [1, 1];
    vi.spyOn(rt, "pickWithMotif").mockReturnValue(2);
    rt.next = 5.2;
    rt.tick(5.21);
    expect(eng.emits[0]?.ev.midi).toBe(48 + 14 + 2); // no chord tone within a step yet
    rt.next = 6.2;
    rt.rhythmIdx = 0;
    rt.tick(6.21);
    expect(eng.emits[1]?.ev.midi).toBe(48 + 14 + 3); // delayed prior chord voice has entered
  });

  it("follows held pitches rather than stale degrees after a key or mode change", () => {
    const eng = makeStubEngine(31);
    const scaleNode = createNode("scale", 0, 0, "sc");
    scaleNode.params = { ...scaleNode.params, root: "0", mode: "phrygian" };
    const sc = new ScaleRuntimeNode(eng, scaleNode);
    eng.scaleResult = sc;
    const chordNode = createNode("chords", 0, 0, "ch");
    chordNode.params = { ...chordNode.params, spread: 0 };
    new ChordsRuntimeNode(eng, chordNode).tick(1);
    expect(sc.harmonyAt(1)).toEqual({ degree: 0, phrasePos: 0, tones: [7, 9, 11, 14] });
    sc.update({ ...scaleNode.params, root: "2" }); // D phrygian
    expect(sc.harmonyAt(5)).toEqual({ degree: -1, phrasePos: 0, tones: [6, 8, 10, 13] });
    eng.emits.length = 0;
    const node = createNode("melody", 0, 0, "mel");
    node.params = { ...node.params, rest: 0, rhythm: 1, range: 8, pace: 1 };
    const melody = new MelodyRuntimeNode(eng, node);
    melody.motifSteps = [0, 1];
    melody.rhythmCell = [1, 1];
    vi.spyOn(melody, "pickWithMotif").mockReturnValue(2); // D phrygian F
    melody.tick(5.01);
    expect(eng.emits[0]?.ev.midi).toBe(63); // moves to held Eb, not old degree 2 (F)
    eng.emits.length = 0;
    const following = createNode("pedal", 0, 0, "following");
    following.params = { ...following.params, follow: 1, tone: "root" };
    const followingRt = new PedalRuntimeNode(eng, following);
    followingRt.next = 1;
    followingRt.tick(1.01);
    expect(eng.emits[0]?.ev.midi).toBe(48); // old C root remains in the same register
    sc.update({ ...scaleNode.params, root: "2", mode: "aeolian" });
    expect(sc.harmonyAt(5)?.tones).toEqual([6, 10, 13]); // held Eb is chromatic, not mislabelled
    sc.update({ ...scaleNode.params, root: "1", mode: "phrygian" });
    expect(sc.harmonyAt(5)).toEqual({ degree: null, phrasePos: 0, tones: [] });
    eng.emits.length = 0;
    const pedalNode = createNode("pedal", 0, 0, "ped");
    pedalNode.params = { ...pedalNode.params, follow: 1, tone: "root" };
    const pedal = new PedalRuntimeNode(eng, pedalNode);
    pedal.next = 1;
    pedal.tick(1.01);
    expect(eng.emits[0]?.ev.midi).toBe(49); // chromatic chord root: fall back to current tonic
  });

  it("keeps long seeded free and motif melodies in range without successive same-direction leaps", () => {
    for (const motif of [0, 1]) {
      for (const range of [3, 8, 14]) {
        for (let seed = 0; seed < 16; seed++) {
          const eng = makeStubEngine(seed);
          eng.scaleResult = fakeScale();
          const node = createNode("melody", 0, 0, "mel");
          node.params = { ...node.params, motif, range, rest: 0, pace: 1 };
          const rt = new MelodyRuntimeNode(eng, node);
          rt.tick(200);
          const notes = eng.emits.map(({ ev }) => ev.midi - 48 - 14);
          expect(notes.length).toBeGreaterThan(20);
          for (const note of notes) {
            expect(note).toBeGreaterThanOrEqual(0);
            expect(note).toBeLessThanOrEqual(range);
          }
          for (let i = 2; i < notes.length; i++) {
            const prev = (notes[i - 1] ?? 0) - (notes[i - 2] ?? 0);
            const next = (notes[i] ?? 0) - (notes[i - 1] ?? 0);
            if (Math.abs(prev) >= 3) {
              expect(prev * next).toBeLessThanOrEqual(0);
              expect(Math.abs(next)).toBeLessThanOrEqual(2);
            }
          }
        }
      }
    }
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
    const chords = eng.emits.length / 4;
    expect(chords).toBeGreaterThanOrEqual(8);
    const lastStart = eng.emits[(chords - 1) * 4]?.t ?? 0;
    expect(eng.scaleResult?.harmonyAt(lastStart)?.phrasePos).toBe((chords - 1) % 8);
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

  it("follows the chord planned at the pedal note's onset", () => {
    const eng = makeStubEngine(13);
    const sc = fakeScale();
    sc.chordDeg = 0;
    sc.scheduleHarmony("ch", 2, {
      degree: 4,
      rootMidi: 52,
      phrasePos: 6,
      voices: [4, 6, 8].map((degree) => ({
        degree,
        midi: 48 + degree,
        start: 2,
        end: 10,
      })),
    });
    eng.scaleResult = sc;
    const node = createNode("pedal", 0, 0, "ped");
    node.params = { ...node.params, follow: 1, tone: "root" };
    const rt = new PedalRuntimeNode(eng, node);
    rt.next = 1.9;
    rt.tick(1.91);
    rt.next = 2.1;
    rt.tick(2.11);
    expect(eng.emits.map((e) => e.ev.midi)).toEqual([60, 64]);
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
