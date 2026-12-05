import { describe, expect, it } from "vitest";
import { createNode } from "../../core/graph/graph-ops";
import { makeStubEngine } from "../../../tests/helpers/fake-audio";
import { MAX_VOICES, OrganRuntimeNode, REGISTRATIONS } from "./organ-node";

describe("OrganRuntimeNode registrations", () => {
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
  it("spawns one oscillator per non-zero drawbar when chorus is off", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0 };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 69, dur: 2, vel: 1 }, 0);
    // diapason = [6,8,2,5,0,2,0,0] → 5 non-zero drawbars.
    expect(eng.fakeCtx.oscillators.length).toBe(before + 5);
    expect(rt.active).toBe(1);
    expect(eng.notifies).toContainEqual(expect.objectContaining({ msg: "ГОЛОСОВ 1" }));
  });

  it("places partial oscillators at f0 × ratio", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "principal", chorus: 0 };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 69, dur: 2, vel: 1 }, 0); // A4 = 440 Hz
    const oscs = eng.fakeCtx.oscillators.slice(before);
    // principal = [0,8,0,6,0,4,0,2] → ratios [1, 2, 4, 8]
    const freqs = oscs.map((o) => o.frequency.value).sort((a, b) => a - b);
    expect(freqs).toEqual([440, 880, 1760, 3520]);
  });

  it("adds a fixed-detune celeste copy for strong partials when chorus > 0", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0.5 };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 69, dur: 2, vel: 1 }, 0);
    const oscs = eng.fakeCtx.oscillators.slice(before);
    expect(oscs.length).toBeGreaterThan(5); // 5 mains + copies
    const detuned = oscs.filter((o) => o.detune.value !== 0);
    expect(detuned.length).toBeGreaterThan(0);
    // All copies share one fixed detune, so beating is coherent.
    expect(new Set(detuned.map((o) => o.detune.value)).size).toBe(1);
  });

  it("releases the voice when all its oscillators end", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0 };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 69, dur: 2, vel: 1 }, 0);
    expect(rt.active).toBe(1);
    for (const o of eng.fakeCtx.oscillators.slice(before)) o.onended?.();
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

describe("OrganRuntimeNode body and wind", () => {
  it("builds case-resonance filters and a wind supply", () => {
    const eng = makeStubEngine();
    const rt = new OrganRuntimeNode(eng, createNode("organ", 0, 0, "o"));
    expect(rt.bodyPeak.type).toBe("peaking");
    expect(rt.bodyShelf.type).toBe("lowshelf");
    expect(rt.windSrc).toBeDefined();
    expect(rt.windGain).toBeDefined();
  });

  it("drives body and wind gains from params", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, body: 0.5, wind: 0.2 };
    const rt = new OrganRuntimeNode(eng, node);
    // update() runs in the constructor: body 0.5 → +3 dB peak, +2 dB shelf.
    expect(rt.bodyPeak.gain.value).toBeCloseTo(3);
    expect(rt.bodyShelf.gain.value).toBeCloseTo(2);
    expect(rt.windGain?.gain.value).toBeCloseTo(0.2 * 0.06);
  });
});
