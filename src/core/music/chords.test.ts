import { describe, expect, it } from "vitest";
import { mulberry32 } from "../../lib/rng";
import {
  CHORD_TRANSITIONS,
  leadVoicing,
  nextChordDegree,
  nextChordInForm,
  voicingDegrees,
} from "./chords";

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

describe("nextChordInForm (release 4)", () => {
  it("pulls phrase slots 6→dominant and 7→tonic when form applies", () => {
    const zero = () => 0; // rng() < form always
    expect(nextChordInForm(2, false, 6, 1, zero)).toBe(4);
    expect(nextChordInForm(4, false, 7, 1, zero)).toBe(0);
    expect(nextChordInForm(0, true, 7, 1, zero)).toBe(0); // first is always 0
  });

  it("never repeats the current chord at a cadence slot", () => {
    const rng = mulberry32(5);
    for (let i = 0; i < 200; i++) {
      expect(nextChordInForm(4, false, 6, 1, rng)).not.toBe(4);
      expect(nextChordInForm(0, false, 7, 1, rng)).not.toBe(0);
    }
  });

  it("with form=0 behaves like the plain Markov walk", () => {
    const rng = mulberry32(11);
    let deg = 0;
    for (let i = 0; i < 200; i++) {
      const next = nextChordInForm(deg, false, i % 8, 0, rng);
      expect(next).not.toBe(deg);
      deg = next;
    }
  });
});

describe("leadVoicing (release 4)", () => {
  it("returns root position without a previous chord", () => {
    expect(leadVoicing("triads", 3, [])).toEqual(voicingDegrees("triads", 3));
  });

  it("keeps the voicing's pitch classes and note count", () => {
    const led = leadVoicing("sevenths", 5, [7, 9, 11, 14]);
    expect(led).toHaveLength(4);
    const classes = (xs: readonly number[]) =>
      xs.map((d) => ((d % 7) + 7) % 7).sort((x, y) => x - y);
    expect(classes(led)).toEqual(classes(voicingDegrees("sevenths", 5)));
  });

  it("moves less in total than root position across a progression", () => {
    const movement = (seq: number[][]) => {
      let total = 0;
      for (let i = 1; i < seq.length; i++) {
        const a = [...(seq[i - 1] ?? [])].sort((x, y) => x - y);
        const b = [...(seq[i] ?? [])].sort((x, y) => x - y);
        for (let j = 0; j < a.length; j++) total += Math.abs((b[j] ?? 0) - (a[j] ?? 0));
      }
      return total;
    };
    const degrees = [0, 3, 4, 1, 5, 4, 0, 2, 4, 0];
    const root: number[][] = [];
    const led: number[][] = [];
    let prev: number[] = [];
    for (const d of degrees) {
      root.push(voicingDegrees("triads", d));
      const v = leadVoicing("triads", d, prev);
      led.push(v);
      prev = v;
    }
    expect(movement(led)).toBeLessThan(movement(root));
  });
});
