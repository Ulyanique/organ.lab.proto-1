import { describe, expect, it } from "vitest";
import { mulberry32 } from "../../lib/rng";
import { CHORD_TRANSITIONS, nextChordDegree, voicingDegrees } from "./chords";

describe("voicingDegrees", () => {
  it("builds triads (with octave root) by default", () => {
    expect(voicingDegrees("triads", 0)).toEqual([0, 2, 4, 7]);
    expect(voicingDegrees("anything-else", 3)).toEqual([3, 5, 7, 10]);
  });

  it("builds fifths / sevenths / ninths / sus voicings", () => {
    expect(voicingDegrees("fifths", 1)).toEqual([1, 5, 8]);
    expect(voicingDegrees("sevenths", 0)).toEqual([0, 2, 4, 6]);
    expect(voicingDegrees("ninths", 2)).toEqual([2, 6, 8, 10]);
    expect(voicingDegrees("sus", 0)).toEqual([0, 3, 4, 7]);
  });
});

describe("CHORD_TRANSITIONS", () => {
  it("is a 7×7 matrix with no self-transitions", () => {
    expect(CHORD_TRANSITIONS).toHaveLength(7);
    for (let i = 0; i < 7; i++) {
      const row = CHORD_TRANSITIONS[i] ?? [];
      expect(row).toHaveLength(7);
      expect(row[i]).toBe(0);
      expect(row.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    }
  });
});

describe("nextChordDegree", () => {
  it("always starts at degree 0", () => {
    expect(nextChordDegree(4, true, () => 0.9)).toBe(0);
  });

  it("never stays on the same degree afterwards", () => {
    const rng = mulberry32(11);
    let deg = 0;
    for (let i = 0; i < 500; i++) {
      const next = nextChordDegree(deg, false, rng);
      expect(next).not.toBe(deg);
      expect(next).toBeGreaterThanOrEqual(0);
      expect(next).toBeLessThanOrEqual(6);
      deg = next;
    }
  });

  it("falls back to the first row for out-of-range degrees", () => {
    const next = nextChordDegree(99, false, mulberry32(3));
    expect(next).toBeGreaterThanOrEqual(0);
    expect(next).toBeLessThanOrEqual(6);
  });
});
