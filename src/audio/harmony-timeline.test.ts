import { describe, expect, it } from "vitest";
import { mulberry32 } from "../lib/rng";
import { HarmonyTimeline, type HarmonyPlan } from "./harmony-timeline";

const chord = (
  degree: number,
  start: number,
  end: number,
  phrasePos = 0,
): HarmonyPlan => ({
  degree,
  rootMidi: 36 + degree,
  phrasePos,
  voices: [degree, degree + 3, degree + 4].map((value) => ({
    degree: value,
    midi: 36 + value,
    start,
    end,
  })),
});

describe("harmony timeline", () => {
  it("selects the last onset and tracks delayed starts, overlaps and exact note-offs", () => {
    const timeline = new HarmonyTimeline();
    timeline.schedule(
      "a",
      1,
      {
        degree: 0,
        rootMidi: 36,
        phrasePos: 0,
        voices: [
          { degree: 0, midi: 36, start: 1, end: 5 },
          { degree: 2, midi: 38, start: 2, end: 6 },
          { degree: 4, midi: 40, start: 5, end: 8 },
        ],
      },
      0,
    );
    timeline.schedule("a", 4, chord(3, 4, 7, 6), 0);
    expect(timeline.at(0.99)).toBeNull();
    expect(timeline.at(1)?.tones).toEqual([0]);
    expect(timeline.at(2)?.tones).toEqual([0, 2]);
    expect(timeline.at(4)).toEqual({ degree: 3, phrasePos: 6, tones: [0, 2, 3, 6, 7] });
    expect(timeline.at(5)?.tones).toEqual([2, 4, 3, 6, 7]);
    expect(timeline.at(6)?.tones).toEqual([4, 3, 6, 7]);
    expect(timeline.at(7)?.tones).toEqual([4]);
    expect(timeline.at(8)?.tones).toEqual([]);
  });

  it("keeps simultaneous sources' held tones, resolves identity deterministically and forgets disconnected sources", () => {
    const timeline = new HarmonyTimeline();
    timeline.schedule("z", 1, chord(5, 1, 10), 0);
    timeline.schedule("a", 1, chord(2, 1, 10), 0);
    timeline.schedule("z", 2, chord(6, 2, 10), 0);
    expect(timeline.at(1)?.degree).toBe(2);
    expect(timeline.at(1)?.tones).toEqual([5, 8, 9, 2, 5, 6]);
    expect(timeline.at(2)?.degree).toBe(6);
    timeline.retainSources(new Set(["a"]));
    expect(timeline.at(2)).toEqual({ degree: 2, phrasePos: 0, tones: [2, 5, 6] });
    timeline.retainSources(new Set());
    expect(timeline.at(2)).toBeNull();
  });

  it("matches an unpruned reference through long seeded, overlapping schedules", () => {
    const rng = mulberry32(91);
    const timeline = new HarmonyTimeline();
    const reference: { source: string; time: number; plan: HarmonyPlan }[] = [];
    for (let i = 0; i < 300; i++) {
      const source = i % 2 ? "a" : "b";
      const time = i * 0.5;
      const voices = Array.from({ length: 4 }, (_, j) => {
        const start = time + rng() * 5;
        const degree = (i + j * 2) % 7;
        return { degree, midi: 36 + degree, start, end: start + 1 + rng() * 8 };
      });
      const plan = { degree: i % 7, rootMidi: 36 + (i % 7), phrasePos: i % 8, voices };
      const now = Math.max(0, time - 0.2);
      timeline.schedule(source, time, plan, now);
      reference.push({ source, time, plan });
      const query = now + rng() * 3;
      const available = reference.filter((event) => event.time <= query);
      const latest = [...available].sort(
        (a, b) => b.time - a.time || a.source.localeCompare(b.source),
      )[0];
      const tones = available
        .flatMap(({ plan: item }) =>
          item.voices
            .filter((voice) => voice.start <= query && query < voice.end)
            .map((voice) => voice.degree),
        )
        .sort((a, b) => a - b);
      const result = timeline.at(query);
      expect(result?.degree).toBe(latest?.plan.degree);
      expect(result?.phrasePos).toBe(latest?.plan.phrasePos);
      expect([...(result?.tones ?? [])].sort((a, b) => a - b)).toEqual(tones);
    }
  });

  it("prunes expired history without dropping still-held or delayed voices", () => {
    const timeline = new HarmonyTimeline();
    timeline.schedule("a", 1, chord(1, 1, 20), 0);
    timeline.schedule("a", 2, chord(2, 2, 3), 0);
    timeline.schedule("a", 4, chord(4, 8, 12), 4);
    timeline.schedule("a", 5, chord(5, 5, 6), 5);
    expect(timeline.at(8)?.tones).toEqual([1, 4, 5, 4, 7, 8]);
    for (let i = 20; i < 1020; i++)
      timeline.schedule("a", i + 1, chord(i % 7, i + 1, i + 2), i);
    expect(timeline["sources"].get("a")?.length).toBeLessThanOrEqual(2);
    expect(timeline.at(1020)?.degree).toBe(1019 % 7);
    timeline.schedule("a", 1022, chord(2, 1022, 1023), 1020);
    expect(timeline.at(1021)?.degree).toBe(1019 % 7);
    expect(timeline.at(1022)?.degree).toBe(2);
  });
});
