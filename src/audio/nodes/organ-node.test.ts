import { describe, expect, it } from "vitest";
import { createNode } from "../../core/graph/graph-ops";
import { makeStubEngine, type FakeGainNode } from "../../../tests/helpers/fake-audio";
import {
  airDamping,
  compassTilt,
  forteCurve,
  MAX_CELESTE_COPIES,
  MAX_OSCILLATORS,
  MAX_VOICES,
  nextAutoQualityTier,
  OrganRuntimeNode,
  partialOnsetS,
  pipeJitterCents,
  pipeSpeechProfile,
  pipeSpeechScoopCents,
  pipeSpeechTauS,
  QUALITY_PRESETS,
  rankPanValue,
  REGISTRATION_RANKS,
  REGISTRATIONS,
  releaseTauS,
  speechScoopCents,
  speechTauS,
  transientOvershoot,
  velocityAttack,
  velocityTilt,
  windDemandFactor,
  windDemandForVoice,
  windPressureSagCents,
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
    // diapason = [6,8,2,5,0,2,0,0] → 5 non-zero drawbars. Wobble LFOs
    // (release 9) run below 20 Hz; partial oscillators are counted apart.
    const partialOscs = eng.fakeCtx.oscillators
      .slice(before)
      .filter((o) => o.frequency.value >= 20);
    expect(partialOscs.length).toBe(5);
    expect(rt.active).toBe(1);
    expect(eng.notifies).toContainEqual(
      expect.objectContaining({ msg: "ГОЛОСОВ 1/30 · ОСЦ 6/384" }),
    );
  });

  it("places partial oscillators at f0 × ratio", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    // Partial ratios are measured in equal temperament (release 21).
    node.params = { ...node.params, reg: "principal", chorus: 0, temper: "equal" };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 69, dur: 2, vel: 1 }, 0); // A4 = 440 Hz
    const oscs = eng.fakeCtx.oscillators.slice(before);
    // principal = [0,8,0,6,0,4,0,2] → ratios [1, 2, 4, 8], plus its
    // mixture rank (release 3) adds ratio 12 → 5280 Hz. Wobble LFOs (<20 Hz)
    // are filtered out.
    const freqs = oscs
      .map((o) => o.frequency.value)
      .filter((f) => f >= 20)
      .sort((a, b) => a - b);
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
    // Celeste copies carry the ±copyDetune (5.5 cents here) on top of the
    // small per-pipe jitter (release 9, ≤ ~3 cents for these ratios):
    // at least one copy sits clearly sharp and one clearly flat.
    const detunes = oscs.map((o) => o.detune.value);
    expect(Math.max(...detunes)).toBeGreaterThan(4);
    expect(Math.min(...detunes)).toBeLessThan(-4);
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

describe("OrganRuntimeNode frequency-dependent release (release 12)", () => {
  it("releaseTauS: upper partials die faster, the 16′ lingers", () => {
    expect(releaseTauS(4, 1)).toBeCloseTo(1);
    expect(releaseTauS(4, 8)).toBeCloseTo(1 / 2.65);
    expect(releaseTauS(4, 0.5)).toBeCloseTo(1 / 0.45);
    expect(releaseTauS(4, 8)).toBeLessThan(releaseTauS(4, 1));
    expect(releaseTauS(0.01, 1)).toBeGreaterThanOrEqual(0.03);
  });

  it("oscillators stop only after the slowest partial has decayed", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = {
      ...node.params,
      reg: "diapason",
      chorus: 0,
      attack: 0.05,
      release: 4,
    };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 69, dur: 0.5, vel: 1 }, 0);
    const stops = eng.fakeCtx.oscillators
      .slice(before)
      .flatMap((o) => o.stopCalls)
      .filter((v): v is number => typeof v === "number");
    // Release 14/15/17 tail: the voice lives until its slowest partial
    // (ratio ½, tau ≈ 2.22) finishes: end ≈ 0.51 → stop ≈ 0.51 + 3.8·2.22
    // + 0.3 ≈ 9.25. Upper partials stop at their own, earlier times.
    expect(Math.max(...stops)).toBeGreaterThan(8.5);
    expect(Math.max(...stops)).toBeLessThan(10.5);
    expect(Math.min(...stops)).toBeLessThan(5);
  });

  it("caps celeste copies at MAX_CELESTE_COPIES per voice", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "tutti", chorus: 1 };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 57, dur: 2, vel: 1 }, 0);
    const copies = eng.fakeCtx.oscillators
      .slice(before)
      .filter((o) => Math.abs(o.detune.value) > 5);
    expect(copies.length).toBeLessThanOrEqual(MAX_CELESTE_COPIES);
    expect(copies.length).toBeGreaterThan(0);
  });

  it("refuses notes beyond the oscillator budget, never below 4 voices", () => {
    const eng = makeStubEngine();
    const rt = new OrganRuntimeNode(eng, createNode("organ", 0, 0, "o"));
    rt.active = 10;
    rt.oscLoad = MAX_OSCILLATORS;
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 60, dur: 1, vel: 1 }, 0);
    expect(eng.fakeCtx.oscillators.length).toBe(before);
    rt.active = 2;
    rt.receive({ midi: 60, dur: 1, vel: 1 }, 0);
    expect(eng.fakeCtx.oscillators.length).toBeGreaterThan(before);
  });
});

describe("OrganRuntimeNode click hardening (release 13)", () => {
  it("never starts a voice in the past (late notes clamp to now)", () => {
    const eng = makeStubEngine();
    eng.fakeCtx.currentTime = 10;
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0 };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 69, dur: 2, vel: 1 }, 2); // scheduled 8 s ago
    const starts = eng.fakeCtx.oscillators
      .slice(before)
      .flatMap((o) => o.startCalls)
      .filter((v): v is number => typeof v === "number");
    expect(starts.length).toBeGreaterThan(0);
    expect(Math.min(...starts)).toBeGreaterThanOrEqual(10);
  });

  it("steals the oldest voice with a fade instead of refusing", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0 };
    const rt = new OrganRuntimeNode(eng, node);
    for (const m of [60, 62, 64, 65]) rt.receive({ midi: m, dur: 5, vel: 1 }, 0);
    expect(rt.voices).toHaveLength(4);
    rt.oscLoad = MAX_OSCILLATORS; // force the budget wall
    rt.receive({ midi: 67, dur: 5, vel: 1 }, 0);
    expect(rt.voices).toHaveLength(5); // new voice played…
    expect(rt.voices[0]?.stolen).toBe(true); // …oldest is fading out
    expect(rt.voices[0]?.gain.gain.value).toBe(0);
    const gain = rt.voices[0]?.gain as unknown as FakeGainNode;
    expect(gain.gain.events).toContainEqual({
      method: "setTargetAtTime",
      value: 0,
      time: 0,
      tau: 0.012,
    });
    expect(rt.voices[1]?.stolen).toBe(false);
  });

  it("removes the voice from the registry when its oscillators end", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0 };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 60, dur: 5, vel: 1 }, 0);
    expect(rt.voices).toHaveLength(1);
    for (const o of eng.fakeCtx.oscillators.slice(before)) o.onended?.();
    expect(rt.voices).toHaveLength(0);
    expect(rt.active).toBe(0);
    expect(rt.oscLoad).toBe(0);
  });
});

describe("OrganRuntimeNode audio-thread diet (release 14)", () => {
  it("releaseTauS stays monotonic at the 32′ end (no collapsed tau)", () => {
    // Regression: the unfloored denominator crossed zero near ratio 0.28
    // and collapsed the 32′ tau to 0.03, chopping low-note tails.
    expect(releaseTauS(4, 0.25)).toBeGreaterThan(releaseTauS(4, 0.5));
    expect(releaseTauS(4, 0.5)).toBeGreaterThan(releaseTauS(4, 1));
    expect(releaseTauS(4, 0.25)).toBeCloseTo(1 / 0.35);
  });

  it("a low pedal-rank note keeps its full release tail", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = {
      ...node.params,
      reg: "bourdon",
      chorus: 0,
      attack: 0.05,
      release: 4,
      pedal: 1,
    };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 36, dur: 0.5, vel: 1 }, 0);
    const stops = eng.fakeCtx.oscillators
      .slice(before)
      .flatMap((o) => o.stopCalls)
      .filter((v): v is number => typeof v === "number");
    // end ≈ 0.51; slowest tau is the 32′ (ratio ¼): (4/4)/0.35 ≈ 2.86
    // → last stop ≈ 0.51 + 3.8·2.86 + 0.3 ≈ 11.7 (was ≈ 0.9 pre-fix).
    expect(Math.max(...stops)).toBeGreaterThan(11);
  });

  it("ends every partial envelope with a terminal fade to silence", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = {
      ...node.params,
      reg: "diapason",
      chorus: 0,
      attack: 0.05,
      release: 4,
    };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.gains.length;
    rt.receive({ midi: 69, dur: 0.5, vel: 1 }, 0);
    // A partial gain: attack ramp, hold, release setTarget, terminal fade.
    const partial = eng.fakeCtx.gains
      .slice(before)
      .find((g) => g.gain.events.length >= 5);
    expect(partial).toBeDefined();
    const evs = partial?.gain.events ?? [];
    const fade = evs[evs.length - 1];
    expect(fade?.method).toBe("setTargetAtTime");
    expect(fade?.value).toBe(0);
    expect(fade?.tau).toBeCloseTo(0.05);
    // end ≈ 0.51, slowest tau (ratio ½) ≈ 2.22 → fade at ≈ 0.51 + 3.8·2.22.
    expect(fade?.time).toBeGreaterThan(8);
    expect(fade?.time).toBeLessThan(10.5);
  });

  it("shares one slow bellows LFO across voices and detaches taps on cleanup", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0 };
    const rt = new OrganRuntimeNode(eng, node);
    expect(rt.bellows.frequency.value).toBeCloseTo(0.13);
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 69, dur: 2, vel: 1 }, 0);
    const voiceOsc = eng.fakeCtx.oscillators.slice(before);
    // 5 diapason partials + 1 per-voice fast LFO; no slow LFO per voice.
    expect(voiceOsc).toHaveLength(6);
    expect(voiceOsc.every((o) => o.frequency.value > 1)).toBe(true);
    for (const o of voiceOsc) o.onended?.();
    expect(rt.voices).toHaveLength(0);
    // Both depth taps were explicitly detached from the shared LFO.
    const bellowsFake = rt.bellows as unknown as { disconnectCalls: unknown[] };
    expect(bellowsFake.disconnectCalls).toHaveLength(2);
  });

  it("a slow attack outlives a short note without a gain jump (release 15)", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = {
      ...node.params,
      reg: "diapason",
      chorus: 0,
      chiff: 0,
      attack: 2,
      release: 4,
    };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.gains.length;
    rt.receive({ midi: 69, dur: 0.3, vel: 1 }, 0);
    // Partial gains carry at least 5 automation events; whenever a hard
    // hold is pinned, it must sit at or after the attack ramp's end and
    // never above the ramp's value — an earlier hold at full peak would
    // jump the gain mid-ramp (click). Blooming partials (release 19)
    // settle by target instead and pin no hard hold at all.
    const partials = eng.fakeCtx.gains
      .slice(before)
      .filter((g) => g.gain.events.length >= 5);
    expect(partials.length).toBeGreaterThan(0);
    for (const g of partials) {
      const [, ramp] = g.gain.events;
      expect(ramp?.method).toBe("linearRampToValueAtTime");
      const hold = g.gain.events.find((e, i) => i > 1 && e.method === "setValueAtTime");
      if (!hold) continue;
      expect(hold.time).toBeGreaterThanOrEqual((ramp?.time ?? 0) - 1e-9);
      expect(hold.value).toBeLessThanOrEqual((ramp?.value ?? 0) + 1e-9);
    }
  });

  it("builds the forte waveshaper only at audible velocities", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0 };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.shapers.length;
    rt.receive({ midi: 69, dur: 2, vel: 0.3 }, 0);
    expect(eng.fakeCtx.shapers.length).toBe(before);
    rt.receive({ midi: 69, dur: 2, vel: 0.9 }, 0);
    expect(eng.fakeCtx.shapers.length).toBe(before + 1);
  });
});

describe("OrganRuntimeNode formant and reed stretch (release 11)", () => {
  it("reed rank carries the stretch coefficient", () => {
    expect(REGISTRATION_RANKS.reed?.[0]?.stretch).toBeCloseTo(0.00035);
    expect(REGISTRATION_RANKS.plenum?.[0]?.stretch).toBeUndefined();
  });

  it("adds a per-voice peaking formant near the registration's resonance", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0, body: 1 };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.filters.length;
    rt.receive({ midi: 69, dur: 2, vel: 1 }, 0);
    const added = eng.fakeCtx.filters.slice(before);
    const formant = added.find((f) => f.type === "peaking" && f.Q.value === 1.1);
    expect(formant).toBeDefined();
    // diapason formant 680 Hz ±5 % pipe jitter.
    expect(formant?.frequency.value).toBeGreaterThan(640);
    expect(formant?.frequency.value).toBeLessThan(720);
    expect(formant?.gain.value).toBeCloseTo(5);
  });
});

describe("OrganRuntimeNode pipe speech and forte (release 10)", () => {
  it("speech scoop and settling time shrink as pipes get smaller", () => {
    expect(speechScoopCents(55)).toBeGreaterThan(speechScoopCents(880));
    expect(speechScoopCents(880)).toBeCloseTo(2 + 16 * (130 / 880), 3);
    expect(speechTauS(55)).toBeGreaterThan(speechTauS(880));
    expect(speechTauS(2000)).toBeCloseTo(0.05 + 0.28 * (130 / 2000), 3);
  });

  it("forteCurve is a normalized odd saturator, harder with velocity", () => {
    const soft = forteCurve(0);
    const hard = forteCurve(1);
    expect(soft).toHaveLength(256);
    expect(Math.max(...hard)).toBeCloseTo(1);
    expect(Math.min(...hard)).toBeCloseTo(-1);
    // At x=0.25 (index ~32 from centre) the hard curve bends further.
    const mid = 128 + 32;
    expect(Math.abs(hard[mid] ?? 0)).toBeGreaterThan(Math.abs(soft[mid] ?? 0));
  });

  it("builds a per-voice waveshaper on the upper band", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0 };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.shapers.length;
    rt.receive({ midi: 69, dur: 2, vel: 1 }, 0);
    expect(eng.fakeCtx.shapers.length).toBe(before + 1);
    expect(eng.fakeCtx.shapers[before]?.curve).toHaveLength(256);
  });
});

describe("OrganRuntimeNode living pipe (release 9)", () => {
  it("compassTilt darkens only the top of the compass", () => {
    expect(compassTilt(60)).toBe(0);
    expect(compassTilt(72)).toBe(0);
    expect(compassTilt(96)).toBeCloseTo(-0.35);
    expect(compassTilt(120)).toBeCloseTo(-0.35 * 1.5);
  });

  it("airDamping leaves the midrange and tames the ultrasonic top", () => {
    expect(airDamping(1000)).toBeGreaterThan(0.99);
    expect(airDamping(11000)).toBeCloseTo(0.5);
    expect(airDamping(14080)).toBeLessThan(0.4);
  });

  it("pipeJitterCents is bounded and grows with ratio", () => {
    expect(Math.abs(pipeJitterCents(1, 0))).toBeLessThanOrEqual(1.85);
    expect(Math.abs(pipeJitterCents(8, 1))).toBeLessThanOrEqual(4.3 + 0.001);
    expect(pipeJitterCents(2, 0.5)).toBe(0);
  });

  it("two notes of the same pitch are tuned differently (no identical repeats)", () => {
    const eng = makeStubEngine(17);
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0 };
    const rt = new OrganRuntimeNode(eng, node);
    let before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 69, dur: 2, vel: 1 }, 0);
    const first = eng.fakeCtx.oscillators
      .slice(before)
      .filter((o) => o.frequency.value >= 20)
      .map((o) => o.detune.value);
    before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 69, dur: 2, vel: 1 }, 0);
    const second = eng.fakeCtx.oscillators
      .slice(before)
      .filter((o) => o.frequency.value >= 20)
      .map((o) => o.detune.value);
    expect(second).not.toEqual(first);
    expect(first.every((d) => Math.abs(d) <= 6)).toBe(true);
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
    // Main voice pan (release 21 rank placement): diapason centre 0,
    // compass ((84-60)/24)*0.5 = 0.5 scaled by spread 0.95, C-side
    // chest division −0.08, width 1 → 0.395.
    expect(pans.some((v) => Math.abs(v - 0.395) < 1e-9)).toBe(true);
  });

  it("rank placement: flutes sit narrower than mixtures, width=0 is mono", () => {
    expect(rankPanValue("flute", 84, 1)).toBeLessThan(rankPanValue("mixture", 84, 1));
    expect(rankPanValue("bourdon", 48, 1)).toBeLessThan(0); // back-left family
    expect(rankPanValue("mixture", 72, 0)).toBe(0);
    // C/C# chest division: adjacent semitones lean to opposite sides.
    expect(rankPanValue("principal", 60, 1)).toBeLessThan(
      rankPanValue("principal", 61, 1),
    );
  });

  it("historical tuning retunes the pipe: meantone E and baroque pitch", () => {
    const f0Of = (params: Record<string, unknown>, midi: number) => {
      const eng = makeStubEngine();
      const node = createNode("organ", 0, 0, "o");
      node.params = { ...node.params, reg: "diapason", chorus: 0, ...params };
      const rt = new OrganRuntimeNode(eng, node);
      const before = eng.fakeCtx.oscillators.length;
      rt.receive({ midi, dur: 2, vel: 0.8 }, 0);
      const freqs = eng.fakeCtx.oscillators
        .slice(before)
        .map((o) => o.frequency.value)
        .filter((f) => f >= 100);
      // The 8′ fundamental is the partial nearest the equal-tempered
      // pitch (the 16′ drawbar sits an octave below it).
      const target = 440 * Math.pow(2, (midi - 69) / 12);
      return freqs.reduce((best, f) =>
        Math.abs(f - target) < Math.abs(best - target) ? f : best,
      );
    };
    // E4: equal 329.63 Hz, meantone −13.69 ¢ → ≈327.0 Hz.
    expect(f0Of({ temper: "equal" }, 64)).toBeCloseTo(329.63, 1);
    expect(f0Of({ temper: "meantone" }, 64)).toBeCloseTo(327.0, 0);
    // A4 at the baroque standard comes out at 415 Hz.
    expect(f0Of({ temper: "equal", pitch: 415 }, 69)).toBeCloseTo(415, 0);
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
    node.params = { ...node.params, reg: "reed", chorus: 0, pedal: 0, temper: "equal" };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 69, dur: 2, vel: 1 }, 0); // A4 = 440 Hz
    const freqs = eng.fakeCtx.oscillators.slice(before).map((o) => o.frequency.value);
    // 6th/7th reed partials exist and sit sharp of exact harmonics
    // (release 11 stretch: n·sqrt(1+B·n²), B=0.00035).
    const stretched = (n: number) => 440 * n * Math.sqrt(1 + 0.00035 * n * n);
    expect(freqs.some((f) => Math.abs(f - stretched(6)) < 1)).toBe(true);
    expect(freqs.some((f) => Math.abs(f - stretched(7)) < 1)).toBe(true);
    expect(freqs).not.toContain(440 * 6);
  });

  it("mixture rank breaks down an octave for high notes", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = {
      ...node.params,
      reg: "mixture",
      chorus: 0,
      pedal: 0,
      temper: "equal",
    };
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
    // No partial in the pedal band (wobble LFOs below 20 Hz don't count).
    expect(high.some((f) => f >= 20 && f < 100)).toBe(false);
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

describe("OrganRuntimeNode quality and voice ceiling (release 16)", () => {
  it("quality presets scale budget, celeste and tail", () => {
    expect(QUALITY_PRESETS.eco?.osc).toBeLessThan(QUALITY_PRESETS.std?.osc ?? 0);
    expect(QUALITY_PRESETS.max?.osc).toBeGreaterThan(QUALITY_PRESETS.std?.osc ?? 0);
    expect(QUALITY_PRESETS.eco?.celeste).toBe(0);
    expect(QUALITY_PRESETS.std?.celeste).toBe(MAX_CELESTE_COPIES);
    expect(QUALITY_PRESETS.std?.osc).toBe(MAX_OSCILLATORS);
    expect(QUALITY_PRESETS.eco?.tail).toBeLessThan(QUALITY_PRESETS.std?.tail ?? 0);
  });

  it("eco quality refuses at its own smaller oscillator budget", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, quality: "eco" };
    const rt = new OrganRuntimeNode(eng, node);
    rt.active = 10;
    rt.oscLoad = QUALITY_PRESETS.eco?.osc ?? 0;
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 60, dur: 1, vel: 1 }, 0);
    expect(eng.fakeCtx.oscillators.length).toBe(before);
    // The same load is fine at std quality.
    rt.node = { ...node, params: { ...node.params, quality: "std" } };
    rt.update(rt.node.params);
    rt.receive({ midi: 60, dur: 1, vel: 1 }, 0);
    expect(eng.fakeCtx.oscillators.length).toBeGreaterThan(before);
  });

  it("eco quality builds no celeste copies, max builds four", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "tutti", chorus: 1, quality: "eco" };
    const rt = new OrganRuntimeNode(eng, node);
    let before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 57, dur: 2, vel: 1 }, 0);
    const ecoTotal = eng.fakeCtx.oscillators.length - before;
    rt.update({ ...node.params, quality: "max" });
    before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 57, dur: 2, vel: 1 }, 0);
    const maxTotal = eng.fakeCtx.oscillators.length - before;
    // Same partials and LFOs; the difference is exactly the 4 copies.
    expect(maxTotal - ecoTotal).toBe(4);
  });

  it("the ГОЛОСА param caps simultaneous sounding voices", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0, voices: 4 };
    const rt = new OrganRuntimeNode(eng, node);
    for (const m of [60, 62, 64, 65, 67, 69]) rt.receive({ midi: m, dur: 5, vel: 1 }, 0);
    const sounding = rt.voices.filter((v) => !v.stolen);
    expect(sounding.length).toBeLessThanOrEqual(4);
    expect(rt.voices.some((v) => v.stolen)).toBe(true);
  });

  it("steals only one allocated voice per new note at the voice ceiling", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0, voices: 4 };
    const rt = new OrganRuntimeNode(eng, node);
    for (let i = 0; i < 12; i++) {
      rt.receive({ midi: 60 + i, dur: 5, vel: 1 }, 0);
      expect(rt.voices.filter((voice) => !voice.stolen)).toHaveLength(Math.min(i + 1, 4));
      expect(rt.voices.filter((voice) => voice.stolen)).toHaveLength(Math.max(i - 3, 0));
      expect(rt.oscLoad).toBe(
        rt.voices
          .filter((voice) => !voice.stolen)
          .reduce((sum, voice) => sum + voice.cost, 0),
      );
    }
    // End all fading voices after further allocations: no double subtraction.
    for (const voice of [...rt.voices].filter((v) => v.stolen))
      for (const osc of voice.oscillators) osc.onended?.(new Event("ended"));
    expect(rt.active).toBe(4);
    expect(rt.voices).toHaveLength(4);
    expect(rt.oscLoad).toBe(rt.voices.reduce((sum, voice) => sum + voice.cost, 0));
    rt.dispose();
    expect(rt.active).toBe(0);
    expect(rt.oscLoad).toBe(0);
  });

  it("waits for natural endings after a voice cap is lowered below existing allocation", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0, voices: 8 };
    const rt = new OrganRuntimeNode(eng, node);
    for (let i = 0; i < 6; i++) rt.receive({ midi: 60 + i, dur: 5, vel: 1 }, 0);
    rt.update({ ...node.params, voices: 4 });
    rt.receive({ midi: 80, dur: 5, vel: 1 }, 0);
    expect(rt.voices).toHaveLength(6);
    expect(rt.voices.every((voice) => !voice.stolen)).toBe(true);
    for (const voice of rt.voices.slice(0, 2))
      for (const osc of voice.oscillators) osc.onended?.(new Event("ended"));
    rt.receive({ midi: 80, dur: 5, vel: 1 }, 0);
    expect(rt.voices.filter((voice) => !voice.stolen)).toHaveLength(4);
    expect(rt.voices.filter((voice) => voice.stolen)).toHaveLength(1);
  });

  it("АВТО steps down at once on overload and up only after calm checks", () => {
    expect(nextAutoQualityTier("max", 80, 0.2, 0).tier).toBe("std");
    expect(nextAutoQualityTier("std", 5, 0.97, 0).tier).toBe("eco");
    expect(nextAutoQualityTier("std", 5, 0.2, 0).tier).toBe("std");
    expect(nextAutoQualityTier("std", 5, 0.2, 1).tier).toBe("std");
    expect(nextAutoQualityTier("std", 5, 0.2, 2).tier).toBe("max");
    expect(nextAutoQualityTier("max", 5, 0.2, 2).tier).toBe("max");
  });

  it("АВТО drives the effective preset used by new voices", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, quality: "auto" };
    const rt = new OrganRuntimeNode(eng, node);
    expect(rt.effectiveQuality()).toBe(QUALITY_PRESETS.std);
    rt.updateAutoQuality(90, 0);
    expect(rt.autoTier).toBe("eco");
    expect(rt.effectiveQuality()).toBe(QUALITY_PRESETS.eco);
    rt.updateAutoQuality(90, 0);
    expect(rt.autoTier).toBe("eco");
  });
});

describe("OrganRuntimeNode voice teardown (release 17)", () => {
  it("stops upper partials at their own tau, not the slowest one's", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = {
      ...node.params,
      reg: "diapason",
      chorus: 0,
      attack: 0.05,
      release: 4,
    };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 69, dur: 0.5, vel: 1 }, 0);
    const stops = eng.fakeCtx.oscillators
      .slice(before)
      .flatMap((o) => o.stopCalls)
      .filter((v): v is number => typeof v === "number");
    // A spread of stop times: fast partials retire seconds before the 16′.
    expect(Math.max(...stops) - Math.min(...stops)).toBeGreaterThan(3);
  });

  it("disconnects every voice node from the graph when the voice ends", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0 };
    const rt = new OrganRuntimeNode(eng, node);
    const beforeGains = eng.fakeCtx.gains.length;
    const beforeOsc = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 69, dur: 2, vel: 1 }, 0);
    const partialGains = eng.fakeCtx.gains
      .slice(beforeGains)
      .filter((g) => g.gain.events.length >= 5);
    expect(partialGains.length).toBeGreaterThan(0);
    for (const o of eng.fakeCtx.oscillators.slice(beforeOsc)) o.onended?.();
    expect(rt.voices).toHaveLength(0);
    for (const g of partialGains) expect(g.disconnectCalls.length).toBeGreaterThan(0);
  });

  it("dispose frees sounding voices at once and stays consistent", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0 };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.oscillators.length;
    rt.receive({ midi: 60, dur: 30, vel: 1 }, 0);
    rt.receive({ midi: 64, dur: 30, vel: 1 }, 0);
    expect(rt.active).toBe(2);
    rt.dispose();
    expect(rt.voices).toHaveLength(0);
    expect(rt.active).toBe(0);
    expect(rt.oscLoad).toBe(0);
    // Dispose re-stops every oscillator at ~now (the last stop wins).
    const lastStops = eng.fakeCtx.oscillators
      .slice(before)
      .map((o) => [...o.stopCalls].reverse().find((v) => typeof v === "number") ?? 0);
    expect(Math.max(...lastStops)).toBeLessThanOrEqual(0.1);
    // Late onended callbacks must not corrupt the counters.
    for (const o of eng.fakeCtx.oscillators.slice(before)) o.onended?.();
    expect(rt.active).toBe(0);
    expect(rt.oscLoad).toBe(0);
  });

  it("wind automation is pruned instead of growing on every note", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, wind: 1 };
    const rt = new OrganRuntimeNode(eng, node);
    rt.updateWind();
    rt.updateWind();
    const methods = (
      (rt.windGain as unknown as FakeGainNode | undefined)?.gain.events ?? []
    ).map((e) => e.method);
    expect(
      methods.filter((m) => m === "cancelScheduledValues").length,
    ).toBeGreaterThanOrEqual(2);
    expect(methods.at(-1)).toBe("setTargetAtTime");
  });
});

describe("OrganRuntimeNode live pipe speech and wind state (release 19)", () => {
  it("registration families speak differently", () => {
    expect(pipeSpeechTauS(110, "reed", 0.8)).toBeGreaterThan(
      pipeSpeechTauS(110, "principal", 0.8),
    );
    expect(pipeSpeechTauS(110, "bourdon", 0.8)).toBeGreaterThan(
      pipeSpeechTauS(110, "flute", 0.8),
    );
    expect(pipeSpeechProfile("bourdon").chiffRatio).toBeLessThan(
      pipeSpeechProfile("principal").chiffRatio,
    );
    expect(pipeSpeechProfile("mixture").chiffRatio).toBeGreaterThan(
      pipeSpeechProfile("diapason").chiffRatio,
    );
    expect(transientOvershoot(4, "reed")).toBeGreaterThan(
      transientOvershoot(4, "bourdon"),
    );
    expect(transientOvershoot(0.5, "principal")).toBeLessThan(
      transientOvershoot(4, "principal"),
    );
  });

  it("hard keys speak faster; low pressure speaks slower and flatter", () => {
    expect(pipeSpeechTauS(110, "diapason", 1)).toBeLessThan(
      pipeSpeechTauS(110, "diapason", 0.2),
    );
    expect(pipeSpeechTauS(110, "diapason", 0.8, 0.7)).toBeGreaterThan(
      pipeSpeechTauS(110, "diapason", 0.8, 1),
    );
    expect(pipeSpeechScoopCents(110, "diapason", 0.7)).toBeGreaterThan(
      pipeSpeechScoopCents(110, "diapason", 1),
    );
    expect(windPressureSagCents(0.8)).toBeCloseTo(11);
    expect(windPressureSagCents(1)).toBe(0);
  });

  it("a nominal fast attack cannot outrun a large pipe", () => {
    const low = partialOnsetS(0.02, 65, 1, "diapason", 1, 1);
    const high = partialOnsetS(0.02, 1046, 1, "diapason", 1, 1);
    expect(low).toBeGreaterThan(0.18);
    expect(high).toBeLessThan(low);
    // A slow musical swell remains exactly the user's swell.
    expect(partialOnsetS(2.5, 440, 1, "diapason", 1, 1)).toBeCloseTo(2.5);
  });

  it("large and pedal pipes consume more shared wind", () => {
    expect(windDemandForVoice(36, "diapason", false, 0.8)).toBeGreaterThan(
      windDemandForVoice(84, "diapason", false, 0.8),
    );
    expect(windDemandForVoice(48, "diapason", true, 0.8)).toBeGreaterThan(
      windDemandForVoice(48, "diapason", false, 0.8),
    );
    expect(windDemandForVoice(60, "tutti", false, 0.8)).toBeGreaterThan(
      windDemandForVoice(60, "flute", false, 0.8),
    );
  });

  it("wind pressure dips under a chord and recovers after it closes", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = { ...node.params, reg: "diapason", chorus: 0, wind: 1 };
    const rt = new OrganRuntimeNode(eng, node);
    const beforeOsc = eng.fakeCtx.oscillators.length;
    for (const m of [36, 41, 45, 48, 52, 55, 57, 60, 62, 64, 65, 67]) {
      rt.receive({ midi: m, dur: 5, vel: 0.9 }, 0);
    }
    expect(rt.windDemandUnits).toBeGreaterThan(10);
    expect(rt.windPressure).toBeLessThan(0.92);
    for (const o of eng.fakeCtx.oscillators.slice(beforeOsc)) o.onended?.();
    expect(rt.windDemandUnits).toBe(0);
    rt.advanceWind(4);
    expect(rt.windPressure).toBeGreaterThan(0.95);
  });

  it("upper partials bloom briefly, then settle to their steady level", () => {
    const eng = makeStubEngine();
    const node = createNode("organ", 0, 0, "o");
    node.params = {
      ...node.params,
      reg: "principal",
      chorus: 0,
      attack: 0.05,
      release: 4,
    };
    const rt = new OrganRuntimeNode(eng, node);
    const before = eng.fakeCtx.gains.length;
    rt.receive({ midi: 69, dur: 3, vel: 1 }, 0);
    const blooming = eng.fakeCtx.gains.slice(before).filter((g) => {
      const linear = g.gain.events.findIndex(
        (e) => e.method === "linearRampToValueAtTime",
      );
      const settle = g.gain.events[linear + 1];
      return (
        linear >= 0 &&
        settle?.method === "setTargetAtTime" &&
        settle.value > 0 &&
        settle.value < (g.gain.events[linear]?.value ?? 0)
      );
    });
    expect(blooming.length).toBeGreaterThan(0);
  });
});
