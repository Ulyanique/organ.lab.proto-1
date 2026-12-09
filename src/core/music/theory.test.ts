import { describe, expect, it } from "vitest";
import {
  DEFAULT_SCALE_KEY,
  SCALES,
  midiToFrequency,
  noteName,
  pitchClassName,
  scaleDegreeToMidi,
} from "./theory";

describe("midiToFrequency", () => {
  it("maps A4 (69) to 440 Hz", () => {
    expect(midiToFrequency(69)).toBeCloseTo(440);
  });
  it("doubles per octave", () => {
    expect(midiToFrequency(81)).toBeCloseTo(880);
    expect(midiToFrequency(57)).toBeCloseTo(220);
  });
});

describe("pitchClassName / noteName", () => {
  it("names pitch classes with wrap-around", () => {
    expect(pitchClassName(60)).toBe("C");
    expect(pitchClassName(61)).toBe("C#");
    expect(pitchClassName(63)).toBe("Eb");
    expect(pitchClassName(72)).toBe("C");
    expect(pitchClassName(-1)).toBe("B");
  });

  it("includes the octave number", () => {
    expect(noteName(60)).toBe("C4");
    expect(noteName(69)).toBe("A4");
    expect(noteName(36)).toBe("C2");
    expect(noteName(63)).toBe("Eb4");
  });
});

describe("scaleDegreeToMidi", () => {
  const phrygian = SCALES.phrygian?.iv ?? [];

  it("maps degree 0 to the root at C2 + pitch class", () => {
    expect(scaleDegreeToMidi(0, phrygian, 0)).toBe(36);
    expect(scaleDegreeToMidi(2, phrygian, 0)).toBe(38); // D
  });

  it("walks the intervals within an octave", () => {
    expect(phrygian.map((_, i) => scaleDegreeToMidi(0, phrygian, i))).toEqual([
      36, 37, 39, 41, 43, 44, 46,
    ]);
  });

  it("continues into the next octave after degree 6", () => {
    expect(scaleDegreeToMidi(0, phrygian, 7)).toBe(48);
    expect(scaleDegreeToMidi(0, phrygian, 8)).toBe(49);
  });

  it("supports negative degrees", () => {
    expect(scaleDegreeToMidi(0, phrygian, -1)).toBe(34); // Bb1
    expect(scaleDegreeToMidi(0, phrygian, -7)).toBe(24);
  });

  it("normalises roots outside 0..11", () => {
    expect(scaleDegreeToMidi(14, phrygian, 0)).toBe(38);
    expect(scaleDegreeToMidi(-10, phrygian, 0)).toBe(38);
  });
});

describe("SCALES catalogue", () => {
  it("every scale has 7 ascending degrees within an octave", () => {
    for (const scale of Object.values(SCALES)) {
      expect(scale.iv).toHaveLength(7);
      expect(scale.iv[0]).toBe(0);
      for (let i = 1; i < scale.iv.length; i++) {
        expect(scale.iv[i] ?? 0).toBeGreaterThan(scale.iv[i - 1] ?? 0);
      }
      expect(scale.iv[6] ?? 0).toBeLessThan(12);
    }
  });

  it("default scale exists", () => {
    expect(SCALES[DEFAULT_SCALE_KEY]).toBeDefined();
  });
});
