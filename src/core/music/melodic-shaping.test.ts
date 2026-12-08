import { describe, expect, it } from "vitest";
import { shapeMelodyPosition } from "./melodic-shaping";

describe("melodic shaping", () => {
  it("keeps proposed motif and free notes within the selected range", () => {
    expect(shapeMelodyPosition(-4, 3, 0, false, null, 0)).toBe(0);
    expect(shapeMelodyPosition(15, 3, 0, false, null, 0)).toBe(3);
    // Narrowing the range does not use an obsolete position for recovery.
    expect(shapeMelodyPosition(2, 3, 0, false, 8, 4)).toBe(2);
  });

  it("lets passing notes remain on weak slots and gently settles strong ones", () => {
    expect(shapeMelodyPosition(3, 8, 0, false, 2, 1)).toBe(3);
    expect(shapeMelodyPosition(3, 8, 0, true, 2, 1)).toBe(2);
    expect(shapeMelodyPosition(2, 8, 0, true, 3, -1)).toBe(2);
    expect(shapeMelodyPosition(0, 3, 1, true, null, 0)).toBe(1);
    expect(shapeMelodyPosition(3, 3, 2, true, null, 0)).toBe(2);
    expect(shapeMelodyPosition(3, 8, -7, true, null, 0)).toBe(2);
  });

  it("uses the actual voicing when known and does not invent a chord when none is known", () => {
    expect(shapeMelodyPosition(3, 8, 0, true, null, 0, [0, 3, 4, 7])).toBe(3); // sus
    expect(shapeMelodyPosition(3, 8, 0, true, null, 0, [0, 2, 4, 7])).toBe(2); // triad
    expect(shapeMelodyPosition(6, 8, 0, true, null, 0, [0, 2, 4, 6])).toBe(6); // seventh
    expect(shapeMelodyPosition(3, 8, 0, true, null, 0, [])).toBe(3);
  });

  it("answers large leaps by a contrary step when the next proposal continues or leaps", () => {
    expect(shapeMelodyPosition(8, 10, 0, true, 6, 4)).toBe(5);
    expect(shapeMelodyPosition(2, 10, 0, false, 6, 4)).toBe(5);
    expect(shapeMelodyPosition(1, 10, 0, false, 3, -4)).toBe(4);
    expect(shapeMelodyPosition(5, 10, 0, false, 6, 4)).toBe(5);
    expect(shapeMelodyPosition(6, 10, 0, false, 6, 4)).toBe(6);
  });

  it("works at narrow range boundaries for every chord degree", () => {
    for (let range = 3; range <= 14; range++) {
      for (let chord = 0; chord < 7; chord++) {
        for (let target = -7; target <= 21; target++) {
          const note = shapeMelodyPosition(target, range, chord, true, null, 0);
          expect(note).toBeGreaterThanOrEqual(0);
          expect(note).toBeLessThanOrEqual(range);
          const degree = (((note - chord) % 7) + 7) % 7;
          const clamped = Math.min(range, Math.max(0, target));
          const nearbyTone = [clamped - 1, clamped, clamped + 1].some(
            (pos) =>
              pos >= 0 &&
              pos <= range &&
              [0, 2, 4].includes((((pos - chord) % 7) + 7) % 7),
          );
          if (nearbyTone) expect([0, 2, 4]).toContain(degree);
          else expect(note).toBe(clamped);
          expect(
            Math.abs(note - Math.min(range, Math.max(0, target))),
          ).toBeLessThanOrEqual(1);
        }
      }
    }
  });
});
