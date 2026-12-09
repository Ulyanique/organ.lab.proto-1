import { describe, expect, it } from "vitest";
import { createNode } from "../../core/graph/graph-ops";
import { QUALITY_PRESETS } from "./quality";
import { planVoice } from "./voice-plan";

describe("planVoice", () => {
  it("plans tuning, voice cap and oscillator cost without building audio nodes", () => {
    const node = createNode("organ", 0, 0, "organ");
    const params = {
      ...node.params,
      temper: "equal",
      pitch: 440,
      reg: "diapason",
      chorus: 0,
      voices: 4,
    };
    const plan = planVoice({ midi: 69, dur: 1, vel: 0.8 }, params, QUALITY_PRESETS.std!)!;
    const [f0, pedal, partials, cap, copies, cost] = plan;
    expect(f0).toBeCloseTo(440);
    expect(pedal).toBe(Number(node.params.pedal));
    expect(partials.length).toBeGreaterThan(0);
    expect(cap).toBe(4);
    expect(cost).toBe(partials.length + 1); // one per-voice LFO
    expect(copies.size).toBeLessThanOrEqual(1);
  });

  it("adds low pedal rank and charges for celeste only when enabled", () => {
    const node = createNode("organ", 0, 0, "organ");
    const params = { ...node.params, reg: "bourdon", pedal: 1, chorus: 1 };
    const note = { midi: 36, dur: 1, vel: 0.8 };
    const std = planVoice(note, params, QUALITY_PRESETS.std!)!;
    const eco = planVoice(note, params, QUALITY_PRESETS.eco!)!;
    expect(std[2].some((part) => part.ratio === 0.25)).toBe(true);
    expect(std[4].size).toBeGreaterThan(0);
    expect(std[5]).toBe(std[2].length + 1 + std[4].size * 2);
    expect(eco[4].size).toBe(0);
    expect(eco[5]).toBe(eco[2].length + 1);
  });
});
