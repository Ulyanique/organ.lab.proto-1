import { describe, expect, it } from "vitest";
import { createNode } from "../../core/graph/graph-ops";
import { makeStubEngine } from "../../../tests/helpers/fake-audio";
import {
  MAX_VOICES,
  OrganRuntimeNode,
  REGISTRATION_RANKS,
  REGISTRATIONS,
  velocityAttack,
  velocityTilt,
  windDemandFactor,
  windSagCents,
} from "./organ-node";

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
    // principal = [0,8,0,6,0,4,0,2] → ratios [1, 2, 4, 8], plus its
    // mixture rank (release 3) adds ratio 12 → 5280 Hz.
    const freqs = oscs.map((o) => o.frequency.value).sort((a, b) => a - b);
    expect(freqs).toEqual([440, 880, 1760, 3520, 5280]);
  });

  it("adds fixed-detune celeste copies for strong partials when chorus > 0", () => {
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
    // Copies come in ± pairs of one fixed magnitude, so beating is
    // coherent and symmetric (stereo celeste, release 2).
    const magnitudes = new Set(detuned.map((o) => Math.abs(o.detune.value)));
    expect(magnitudes.size).toBe(1);
    const signs = new Set(detuned.map((o) => Math.sign(o.detune.value)));
    expect(signs).toEqual(new Set([-1, 1]));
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
    // Release 6: wind gain includes the open-pipe demand factor (0.55 idle).
    expect(rt.windGain?.gain.value).toBeCloseTo(0.2 * 0.06 * 0.55);
  });
});

describe("OrganRuntimeNode wind demand (release 6)", () => {
  it("windDemandFactor grows with open pipes and caps at 12 voices", () => {
    expect(windDemandFactor(0)).toBeCloseTo(0.55);
    expect(windDemandFactor(6)).toBeCloseTo(0.55 + 0.22 * 6);
    expect(windDemandFactor(100)).toBeCloseTo(0.55 + 0.22 * 12);
  });

  it("windSagCents grows with open pipes and caps at 14 cents", () => {
    expect(windSagCents(0)).toBe(0);
    expect(windSagCents(5)).toBeCloseTo(9);
    expect(windSagCents(100)).toBe(14);
  });

  it("velocityTilt brightens hard keys and darkens soft ones", () => {
    expect(velocityTilt(0.65)).toBeCloseTo(0);
    expect(velocityTilt(1)).toBeCloseTo(0.175);
    expect(velocityTilt(0)).toBeCloseTo(-0.325);
    expect(velocityTilt(2)).toBeCloseTo(0.175); // clamped
  });

  it("velocityAttack makes hard keys speak faster", () => {
    expect(velocityAttack(1, 1)).toBeCloseTo(0.7);
    expect(velocityAttack(1, 0)).toBeCloseTo(1.3);
    expect(velocityAttack(0.01, 0)).toBeCloseTo(0.02); // floor
  });

  it("wind noise gain follows the number of active voices", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, wind: 1 };
    const rt = new OrganRuntimeNode(eng, node);
    const idle = rt.windGain?.gain.value ?? 0;
    rt.active = 6;
    rt.updateWind();
    expect(rt.windGain?.gain.value).toBeCloseTo(0.06 * (0.55 + 0.22 * 6));
    expect(rt.windGain?.gain.value ?? 0).toBeGreaterThan(idle * 3);
  });
});

describe("OrganRuntimeNode stereo, rotor and room (release 2)", () => {
  it("builds a rotating-speaker path with antiphase delay modulation", () => {
    const eng = makeStubEngine();
    const rt = new OrganRuntimeNode(eng, createNode("organ", 0, 0, "o"));
    expect(rt.rotorDelayL.delayTime.value).toBeCloseTo(0.017);
    expect(rt.rotorDelayR.delayTime.value).toBeCloseTo(0.017);
    expect(rt.rotorOsc.frequency.value).toBeCloseTo(6.4);
    // L depth positive, R depth negative: the horn sweeps past in antiphase.
    expect(Math.sign(rt.rotorDepthL.gain.value)).toBe(1);
    expect(Math.sign(rt.rotorDepthR.gain.value)).toBe(-1);
    expect(Math.abs(rt.rotorDepthL.gain.value)).toBeCloseTo(
      Math.abs(rt.rotorDepthR.gain.value),
    );
  });

  it("builds four early-reflection delays at incommensurate times", () => {
    const eng = makeStubEngine();
    const rt = new OrganRuntimeNode(eng, createNode("organ", 0, 0, "o"));
    expect(rt.reflDelays.map((d) => d.delayTime.value)).toEqual([
      0.011, 0.019, 0.031, 0.047,
    ]);
  });

  it("drives rotor and room gains from params, and rotor=0 silences the rotor input", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, rotor: 0, room: 0.4 };
    const rt = new OrganRuntimeNode(eng, node);
    expect(rt.rotorIn.gain.value).toBeCloseTo(0);
    expect(rt.dryGain.gain.value).toBeCloseTo(1);
    expect(rt.roomGain.gain.value).toBeCloseTo(0.2);
    rt.update({ ...node.params, rotor: 1 });
    expect(rt.rotorIn.gain.value).toBeCloseTo(0.85);
    expect(rt.dryGain.gain.value).toBeCloseTo(0.75);
  });

  it("pans voices by pitch and celeste copies wider than the main voice", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0.5, width: 1 };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.panners.length;
    rt.receive({ midi: 84, dur: 2, vel: 1 }, 0); // high note → right
    const pans = eng.fakeCtx.panners.slice(before).map((p) => p.pan.value);
    expect(Math.max(...pans)).toBeGreaterThan(0.5);
    expect(Math.min(...pans)).toBeLessThan(0.5);
    // Main voice pan: ((84-60)/24)*0.5*width = 0.5
    expect(pans).toContain(0.5);
  });
});

describe("OrganRuntimeNode ranks and pedal (release 3)", () => {
  it("mixture and tutti registrations exist alongside the classic six", () => {
    expect(Object.keys(REGISTRATIONS)).toHaveLength(8);
    expect(REGISTRATION_RANKS.plenum?.length).toBe(3);
    expect(REGISTRATION_RANKS.reed?.length).toBe(1);
    expect(REGISTRATION_RANKS.tutti?.length).toBe(4);
    expect(REGISTRATION_RANKS.diapason).toBeUndefined();
  });

  it("reed rank adds 6th and 7th harmonics the drawbars cannot make", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "reed", chorus: 0, pedal: 0 };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 69, dur: 2, vel: 1 }, 0); // A4 = 440 Hz
    const freqs = eng.fakeCtx.oscillators.slice(before).map((o) => o.frequency.value);
    expect(freqs).toContain(440 * 6);
    expect(freqs).toContain(440 * 7);
  });

  it("mixture rank breaks down an octave for high notes", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "mixture", chorus: 0, pedal: 0 };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 93, dur: 2, vel: 1 }, 0); // A6 = 1760 Hz
    const freqs = eng.fakeCtx.oscillators.slice(before).map((o) => o.frequency.value);
    // Unbroken mixture ranks would reach 1760×12 = 21120 Hz (and ×16);
    // the break repeats them octaves lower, so nothing exceeds the 1′
    // drawbar at 1760×8 = 14080 Hz.
    expect(freqs).not.toContain(21120);
    expect(Math.max(...freqs)).toBeLessThanOrEqual(14080);
    expect(freqs).toContain(3520);
  });

  it("pedal rank adds a 32′ partial only for low notes", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0, pedal: 1 };
    const rt = new OrganRuntimeNode(eng, node);
    let before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 36, dur: 2, vel: 1 }, 0); // C2 ≈ 65.4 Hz
    const low = eng.fakeCtx.oscillators.slice(before).map((o) => o.frequency.value);
    expect(low.some((f) => Math.abs(f - 65.406 * 0.25) < 0.5)).toBe(true);
    before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 69, dur: 2, vel: 1 }, 0); // high note: no pedal
    const high = eng.fakeCtx.oscillators.slice(before).map((o) => o.frequency.value);
    expect(high.some((f) => f < 100)).toBe(false);
  });
});

describe("OrganRuntimeNode stereo collapse", () => {
  it("width=0 collapses every voice pan to the centre", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0.5, width: 0 };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.panners.length;
    rt.receive({ midi: 84, dur: 2, vel: 1 }, 0);
    const pans = eng.fakeCtx.panners.slice(before).map((p) => p.pan.value);
    expect(pans.length).toBeGreaterThan(0);
    expect(pans.every((v) => v === 0)).toBe(true);
  });
});
