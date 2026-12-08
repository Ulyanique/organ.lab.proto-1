import { describe, expect, it } from "vitest";
import { HarmonyTimeline, type Harmony } from "./harmony-timeline";

const chord = (degree: number, phrasePos = 0): Harmony => ({
  degree,
  phrasePos,
  tones: [degree, degree + 3, degree + 4],
});

describe("harmony timeline", () => {
  it("selects the last onset at or before the requested time, including a future change", () => {
    const timeline = new HarmonyTimeline();
    timeline.schedule("a", 1, chord(0), 0);
    timeline.schedule("a", 4, chord(3, 6), 0);
    expect(timeline.at(0.99)).toBeNull();
    expect(timeline.at(1)?.degree).toBe(0);
    expect(timeline.at(3.999)?.degree).toBe(0);
    expect(timeline.at(4)).toEqual(chord(3, 6));
  });

  it("resolves concurrent sources deterministically and forgets disconnected sources", () => {
    const timeline = new HarmonyTimeline();
    timeline.schedule("z", 1, chord(5), 0);
    timeline.schedule("a", 1, chord(2), 0);
    timeline.schedule("z", 2, chord(6), 0);
    expect(timeline.at(1)?.degree).toBe(2);
    expect(timeline.at(2)?.degree).toBe(6);
    timeline.retainSources(new Set(["a"]));
    expect(timeline.at(2)?.degree).toBe(2);
    timeline.retainSources(new Set());
    expect(timeline.at(2)).toBeNull();
  });

  it("bounds history per source without dropping the last sounding or future events", () => {
    const timeline = new HarmonyTimeline();
    for (let i = 0; i < 1000; i++) timeline.schedule("a", i + 1, chord(i % 7), i);
    expect(timeline["sources"].get("a")?.length).toBeLessThanOrEqual(2);
    expect(timeline.at(1000)?.degree).toBe(999 % 7);
    timeline.schedule("a", 1002, chord(2), 1000);
    expect(timeline.at(1001)?.degree).toBe(999 % 7);
    expect(timeline.at(1002)?.degree).toBe(2);
  });
});
