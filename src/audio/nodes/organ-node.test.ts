import { describe, expect, it } from "vitest";
import { createNode } from "../../core/graph/graph-ops";
import { makeStubEngine } from "../../../tests/helpers/fake-audio";
import { MAX_VOICES, OrganRuntimeNode, REGISTRATIONS } from "./organ-node";

describe("OrganRuntimeNode.wave", () => {
  it("builds a PeriodicWave from drawbar levels and caches it", () => {
    const eng = makeStubEngine();
    const rt = new OrganRuntimeNode(eng, createNode("organ", 0, 0, "o"));
    const wave = rt.wave("principal") as unknown as {
      real: Float32Array;
      imag: Float32Array;
    };
    // principal = [0,8,0,6,0,4,0,2] on harmonics [1,2,3,4,6,8,10,16]
    expect(wave.imag[2]).toBeCloseTo(1); // 8′ at full
    expect(wave.imag[4]).toBeCloseTo(6 / 8); // 4′
    expect(wave.imag[1]).toBe(0); // 16′ drawn at 0
    expect(rt.wave("principal")).toBe(rt.wave("principal"));
  });

  it("falls back to diapason for unknown registrations", () => {
    const eng = makeStubEngine();
    const rt = new OrganRuntimeNode(eng, createNode("organ", 0, 0, "o"));
    const unknown = rt.wave("nope") as unknown as { imag: Float32Array };
    const diapason = rt.wave("diapason") as unknown as { imag: Float32Array };
    expect([...unknown.imag]).toEqual([...diapason.imag]);
  });

  it("every registration has 8 drawbar levels within 0..8", () => {
    for (const bars of Object.values(REGISTRATIONS)) {
      expect(bars).toHaveLength(8);
      for (const b of bars) {
        expect(b).toBeGreaterThanOrEqual(0);
        expect(b).toBeLessThanOrEqual(8);
      }
    }
  });
});

describe("OrganRuntimeNode.receive", () => {
  it("spawns two detuned oscillators per voice and tracks the count", () => {
    const eng = makeStubEngine();
    const rt = new OrganRuntimeNode(eng, createNode("organ", 0, 0, "o"));
    const oscBefore = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 69, dur: 2, vel: 1 }, 0);
    expect(eng.fakeCtx.oscillators.length).toBe(oscBefore + 2);
    expect(rt.active).toBe(1);
    expect(eng.notifies).toContainEqual(expect.objectContaining({ msg: "ГОЛОСОВ 1" }));
    // Primary oscillator ending releases the voice.
    const primary = eng.fakeCtx.oscillators[oscBefore];
    primary?.onended?.();
    expect(rt.active).toBe(0);
  });

  it("enforces the voice cap", () => {
    const eng = makeStubEngine();
    const rt = new OrganRuntimeNode(eng, createNode("organ", 0, 0, "o"));
    rt.active = MAX_VOICES;
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 60, dur: 1, vel: 1 }, 0);
    expect(eng.fakeCtx.oscillators.length).toBe(before);
  });

  it("adds chiff noise when chiff > 0.02", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, chiff: 0.5 };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.bufferSources.length;
    rt.receive({ midi: 60, dur: 1, vel: 1 }, 0);
    expect(eng.fakeCtx.bufferSources.length).toBe(before + 1);
  });
});
