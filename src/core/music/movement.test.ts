import { describe, expect, it } from "vitest";
import {
  MOVEMENT_SECTIONS,
  movementDensity,
  movementSectionDurationS,
  movementSectionIntensity,
  movementVelocity,
  nextMovementSection,
} from "./movement";
import { scaleRhythmCell, transformMotif } from "./melody";

describe("movement plan (release 20)", () => {
  it("walks the sections in order and wraps back to the exposition", () => {
    expect([...MOVEMENT_SECTIONS]).toEqual([
      "exposition",
      "development",
      "calm",
      "climax",
      "return",
    ]);
    let s = nextMovementSection("exposition");
    expect(s).toBe("development");
    s = nextMovementSection(s);
    expect(s).toBe("calm");
    s = nextMovementSection(s);
    expect(s).toBe("climax");
    s = nextMovementSection(s);
    expect(s).toBe("return");
    expect(nextMovementSection("return")).toBe("exposition");
  });

  it("climax is the peak and the calm the valley", () => {
    expect(movementSectionIntensity("climax")).toBeGreaterThan(
      movementSectionIntensity("development"),
    );
    expect(movementSectionIntensity("calm")).toBeLessThan(
      movementSectionIntensity("exposition"),
    );
  });

  it("section durations stay inside their design windows", () => {
    const rngOne = () => 0.999;
    const rngZero = () => 0;
    for (const section of MOVEMENT_SECTIONS) {
      const min = movementSectionDurationS(section, rngZero);
      const max = movementSectionDurationS(section, rngOne);
      expect(max).toBeGreaterThan(min);
      expect(min).toBeGreaterThanOrEqual(90);
      expect(max).toBeLessThanOrEqual(240);
    }
  });

  it("density gaps and velocities follow the documented colouring", () => {
    expect(movementDensity("calm")).toBeGreaterThan(1);
    expect(movementDensity("climax")).toBeLessThan(1);
    expect(movementVelocity("climax")).toBeGreaterThan(1);
    expect(movementVelocity("calm")).toBeLessThan(1);
    expect(movementDensity("exposition")).toBe(1);
    expect(movementVelocity("exposition")).toBe(1);
  });
});

describe("motif transformations (release 20)", () => {
  const theme = [0, 2, 4, 2, 1, 4, 0];

  it("none is an exact copy (the reprise)", () => {
    expect(transformMotif(theme, "none")).toEqual(theme);
  });

  it("inversion mirrors offsets around the anchor", () => {
    expect(transformMotif([0, 2, 4, 1], "invert")).toEqual([0, -2, -4, -1]);
  });

  it("retrograde reverses and re-anchors to 0", () => {
    const retro = transformMotif(theme, "retrograde");
    expect(retro).toHaveLength(theme.length);
    expect(retro[0]).toBe(0);
    expect(retro[retro.length - 1]).toBe(0);
    expect(retro[1]).toBe(theme[theme.length - 2]! - theme[theme.length - 1]!);
  });

  it("sequence shifts non-anchor steps and clamps the range", () => {
    expect(transformMotif([0, 2, 6, 4], "sequence", 2)).toEqual([0, 4, 7, 6]);
    expect(transformMotif([0, 2, 4], "sequence", -2)).toEqual([0, 0, 2]);
  });

  it("transforms never mutate the theme", () => {
    const copy = [...theme];
    transformMotif(theme, "invert");
    transformMotif(theme, "retrograde");
    expect(theme).toEqual(copy);
  });

  it("rhythm scaling clamps into the cell alphabet", () => {
    expect(scaleRhythmCell([1, 0.5, 2], 1.5)).toEqual([1.5, 0.75, 3]);
    expect(scaleRhythmCell([2], 10)).toEqual([3]);
    expect(scaleRhythmCell([1], 0.1)).toEqual([0.25]);
  });
});
