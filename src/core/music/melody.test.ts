import { describe, expect, it } from "vitest";
import { mulberry32 } from "../../lib/rng";
import { pickMelodyPosition } from "./melody";

describe("pickMelodyPosition", () => {
  it("moves at most 4 scale degrees", () => {
    const rng = mulberry32(21);
    let pos = 10;
    for (let i = 0; i < 300; i++) {
      const next = pickMelodyPosition({ position: pos, range: 14, chordDegree: 0, rng });
      expect(Math.abs(next - pos)).toBeLessThanOrEqual(4);
      pos = next;
    }
  });

  it("is deterministic with a seeded rng", () => {
    const run = () => {
      const rng = mulberry32(77);
      let pos = 4;
      const seq: number[] = [];
      for (let i = 0; i < 25; i++) {
        pos = pickMelodyPosition({ position: pos, range: 8, chordDegree: i % 7, rng });
        seq.push(pos);
      }
      return seq;
    };
    expect(run()).toEqual(run());
  });

  it("strongly avoids leaving the [0, range] band", () => {
    const rng = mulberry32(9);
    let pos = 0;
    let below = 0;
    const steps = 400;
    for (let i = 0; i < steps; i++) {
      pos = pickMelodyPosition({ position: pos, range: 8, chordDegree: 0, rng });
      if (pos < 0) below++;
    }
    expect(below / steps).toBeLessThan(0.05);
  });

  it("favours chord tones over non-chord tones", () => {
    // Chord I tones are degrees 0, 2, 4 (mod 7). From the centre, over many
    // seeded picks, chord tones should win clearly more often than chance.
    const rng = mulberry32(123);
    let chordHits = 0;
    const trials = 400;
    for (let i = 0; i < trials; i++) {
      const pos = pickMelodyPosition({ position: 7, range: 14, chordDegree: 0, rng });
      const degree = ((pos % 7) + 7) % 7;
      if ([0, 2, 4].includes(degree)) chordHits++;
    }
    expect(chordHits / trials).toBeGreaterThan(0.45);
  });
});
