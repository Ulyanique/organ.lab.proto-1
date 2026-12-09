import { describe, expect, it } from "vitest";
import {
  TEMPERAMENT_CENTS,
  intervalCents,
  temperedFrequency,
  temperamentCents,
  type TemperamentKey,
} from "./temperament";

const KEYS = Object.keys(TEMPERAMENT_CENTS) as TemperamentKey[];
const C4 = 60;
const E4 = 64;
const G4 = 67;

describe("temperament tables (release 21)", () => {
  it("every table covers the twelve pitch classes anchored at C", () => {
    for (const key of KEYS) {
      expect(TEMPERAMENT_CENTS[key]).toHaveLength(12);
      expect(TEMPERAMENT_CENTS[key][0]).toBe(0);
    }
    expect(TEMPERAMENT_CENTS.equal.every((c) => c === 0)).toBe(true);
  });

  it("meantone has pure major thirds and narrow fifths", () => {
    expect(intervalCents("meantone", C4, 4)).toBeCloseTo(386.31, 1);
    expect(intervalCents("meantone", C4, 7)).toBeCloseTo(696.58, 1);
    // The wolf survives: the fifth from C# up to the Ab key (the chain's
    // two ends) is grossly wide — 737.6 cents against the usual 696.6.
    expect(intervalCents("meantone", 61, 7)).toBeCloseTo(737.64, 1);
  });

  it("pythagorean thirds are wide and fifths pure", () => {
    expect(intervalCents("pythagorean", C4, 4)).toBeCloseTo(407.82, 1);
    expect(intervalCents("pythagorean", C4, 7)).toBeCloseTo(701.96, 1);
  });

  it("well temperaments keep every fifth usable (no wolf)", () => {
    for (const key of ["vallotti", "werckmeister"] as const) {
      for (let root = 0; root < 12; root++) {
        const fifth = intervalCents(key, 60 + root, 7);
        expect(fifth).toBeGreaterThan(694);
        expect(fifth).toBeLessThan(703);
      }
    }
    // Vallotti stays within ±10 cents of equal everywhere.
    expect(
      Math.max(...TEMPERAMENT_CENTS.vallotti.map((c) => Math.abs(c))),
    ).toBeLessThanOrEqual(10);
  });

  it("key colour differs: the same third changes size with the root", () => {
    // In meantone C–E is pure but F#–A# is not even a usable third.
    expect(intervalCents("meantone", C4, 4)).toBeCloseTo(386.31, 1);
    expect(intervalCents("meantone", 66, 4)).toBeGreaterThan(420);
    // Equal temperament is colourless by construction.
    expect(intervalCents("equal", C4, 4)).toBe(400);
    expect(intervalCents("equal", 66, 4)).toBe(400);
  });
});

describe("temperedFrequency", () => {
  it("equal at 440 Hz is the classic formula", () => {
    expect(temperedFrequency(69, "equal")).toBeCloseTo(440);
    expect(temperedFrequency(C4, "equal")).toBeCloseTo(261.63, 2);
  });

  it("pitch standard retunes the whole instrument", () => {
    expect(temperedFrequency(69, "vallotti", 415)).toBeCloseTo(
      415 * Math.pow(2, -5.87 / 1200),
      1,
    );
    expect(temperedFrequency(69, "equal", 415)).toBeCloseTo(415);
    expect(temperedFrequency(69, "equal", 466)).toBeCloseTo(466);
  });

  it("temperament moves notes by their pitch class, octaves included", () => {
    expect(temperamentCents("meantone", E4)).toBeCloseTo(-13.69);
    expect(temperamentCents("meantone", E4 + 12)).toBeCloseTo(-13.69);
    expect(temperedFrequency(E4, "meantone")).toBeLessThan(
      temperedFrequency(E4, "equal"),
    );
    expect(temperedFrequency(G4, "pythagorean")).toBeGreaterThan(
      temperedFrequency(G4, "equal"),
    );
  });

  it("unknown keys fall back to equal temperament", () => {
    expect(temperedFrequency(C4, "nope")).toBeCloseTo(temperedFrequency(C4, "equal"));
  });
});
