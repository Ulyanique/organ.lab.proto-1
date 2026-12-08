import { describe, expect, it } from "vitest";
import { createNode } from "../../core/graph/graph-ops";
import { SCALES } from "../../core/music/theory";
import { makeStubEngine } from "../../../tests/helpers/fake-audio";
import { ScaleRuntimeNode } from "./scale-node";

describe("ScaleRuntimeNode", () => {
  it("maps degrees through the selected scale and root", () => {
    const eng = makeStubEngine();
    const node = createNode("scale", 0, 0, "s");
    node.params = { ...node.params, root: "2", mode: "phrygian" }; // D
    const rt = new ScaleRuntimeNode(eng, node);
    expect(rt.midi(0)).toBe(38); // D2
    expect(rt.midi(1)).toBe(39); // Eb2
    expect(rt.midi(7)).toBe(50); // D3
    expect(rt.label()).toBe("D ФРИГИЙСКИЙ");
    expect(eng.notifies).toContainEqual(
      expect.objectContaining({ id: "s", msg: "D ФРИГИЙСКИЙ" }),
    );
  });

  it("remaps scheduled MIDI pitches to the current scale, omitting chromatic notes", () => {
    const eng = makeStubEngine();
    const node = createNode("scale", 0, 0, "s");
    const rt = new ScaleRuntimeNode(eng, node);
    rt.scheduleHarmony("ch", 1, {
      degree: 0,
      rootMidi: 60,
      phrasePos: 3,
      voices: Array.from({ length: 128 }, (_, midi) => ({
        degree: 0,
        midi,
        start: 1,
        end: 10,
      })),
    });
    for (const [mode, def] of Object.entries(SCALES)) {
      for (let root = 0; root < 12; root++) {
        rt.update({ ...node.params, root: String(root), mode });
        const expected = Array.from({ length: 128 }, (_, midi) => {
          const interval = (((midi - root) % 12) + 12) % 12;
          const degree = def.iv.indexOf(interval);
          return degree < 0 ? null : degree + 7 * ((midi - 36 - root - interval) / 12);
        }).filter((degree) => degree !== null);
        const harmony = rt.harmonyAt(2);
        expect(harmony?.tones).toEqual(expected);
        const rootInterval = (((60 - root) % 12) + 12) % 12;
        const rootDegree = def.iv.indexOf(rootInterval);
        expect(harmony?.degree).toBe(
          rootDegree < 0 ? null : rootDegree + 7 * ((60 - 36 - root - rootInterval) / 12),
        );
        expect(harmony?.phrasePos).toBe(3);
      }
    }
    expect(rt.harmonyAt(10)?.tones).toEqual([]);
  });

  it("uses the effective drifted tonic when remapping older scheduled pitches", () => {
    const eng = makeStubEngine();
    const node = createNode("scale", 0, 0, "s");
    node.params = { ...node.params, root: "0", mode: "phrygian" };
    const rt = new ScaleRuntimeNode(eng, node);
    rt.scheduleHarmony("ch", 1, {
      degree: 0,
      rootMidi: 60,
      phrasePos: 0,
      voices: [60, 63, 67].map((midi, degree) => ({ degree, midi, start: 1, end: 5 })),
    });
    expect(rt.harmonyAt(2)?.tones).toEqual([14, 16, 18]);
    rt.shift = 2; // C → D: held C, Eb and G become degrees VII, II, IV
    expect(rt.harmonyAt(2)).toEqual({ degree: 13, phrasePos: 0, tones: [13, 15, 17] });
  });

  it("resets the drift shift when the root changes", () => {
    const eng = makeStubEngine();
    const node = createNode("scale", 0, 0, "s");
    const rt = new ScaleRuntimeNode(eng, node);
    rt.shift = 5;
    rt.update({ ...node.params, root: "0" });
    expect(rt.shift).toBe(0);
    expect(rt.pc).toBe(0);
  });

  it("falls back to phrygian for unknown modes", () => {
    const eng = makeStubEngine();
    const node = createNode("scale", 0, 0, "s");
    const rt = new ScaleRuntimeNode(eng, node);
    rt.update({ ...node.params, mode: "nope" });
    expect(rt.modeKey).toBe("phrygian");
  });

  it("drifts on tick after nextDrift when drift > 0, and returns to root", () => {
    const eng = makeStubEngine(123);
    const node = createNode("scale", 0, 0, "s");
    node.params = { ...node.params, drift: 1 };
    const rt = new ScaleRuntimeNode(eng, node);
    rt.nextDrift = 0; // due immediately (fake ctx currentTime = 0)
    const before = rt.shift;
    rt.tick();
    // With drift = 1 the node either returns to 0 or moves by a drift step.
    expect([0, 1, 5, 7, 10, 11]).toContain(rt.shift);
    expect(rt.nextDrift).toBeGreaterThan(0);
    void before;
  });

  it("arc=0 pins intensity to neutral; arc>0 lets it wander within [0.05, 1]", () => {
    const eng = makeStubEngine(9);
    const node = createNode("scale", 0, 0, "s");
    // The free-arc invariant is measured with the movement plan off (R20).
    node.params = { ...node.params, arc: 0, movement: 0 };
    const rt = new ScaleRuntimeNode(eng, node);
    rt.nextArc = 0;
    for (let t = 10; t <= 200; t += 10) {
      eng.fakeCtx.currentTime = t;
      rt.tick();
    }
    expect(rt.intensity).toBeCloseTo(0.55);

    const eng2 = makeStubEngine(9);
    const node2 = createNode("scale", 0, 0, "s");
    node2.params = { ...node2.params, arc: 1, movement: 0 };
    const rt2 = new ScaleRuntimeNode(eng2, node2);
    rt2.nextArc = 0;
    for (let t = 10; t <= 400; t += 10) {
      eng2.fakeCtx.currentTime = t;
      rt2.tick();
      expect(rt2.intensity).toBeGreaterThanOrEqual(0.05);
      expect(rt2.intensity).toBeLessThanOrEqual(1);
    }
    expect(Math.abs(rt2.intensity - 0.55)).toBeGreaterThan(0.02);
  });

  it("movement sections advance the plan and publish the section", () => {
    const eng = makeStubEngine(21);
    const node = createNode("scale", 0, 0, "s");
    const rt = new ScaleRuntimeNode(eng, node);
    expect(rt.section).toBe("exposition");
    expect(rt.sectionPos).toBe(0);
    rt.sectionEndsAt = eng.fakeCtx.currentTime; // due right now
    eng.fakeCtx.currentTime = 5;
    rt.tick();
    expect(rt.section).toBe("development");
    expect(rt.sectionIntensity).toBeGreaterThan(0.6);
    expect(eng.notifies.some((n) => n.msg.includes("РАЗРАБОТКА"))).toBe(true);
  });

  it("movement=0 restores the free-arc behaviour and hides the plan", () => {
    const eng = makeStubEngine(22);
    const node = createNode("scale", 0, 0, "s");
    node.params = { ...node.params, movement: 0 };
    const rt = new ScaleRuntimeNode(eng, node);
    eng.fakeCtx.currentTime = 40;
    rt.tick();
    expect(rt.section).toBe("exposition");
    expect(rt.sectionPos).toBe(0);
    expect(rt.intensity).toBeCloseTo(0.55, 1);
  });

  it("does not drift before nextDrift", () => {
    const eng = makeStubEngine();
    const node = createNode("scale", 0, 0, "s");
    const rt = new ScaleRuntimeNode(eng, node);
    rt.nextDrift = 1e9;
    rt.tick();
    expect(rt.shift).toBe(0);
  });
});
