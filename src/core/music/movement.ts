import type { Rng } from "../../lib/rng";

/**
 * Movement form (release 20): the long arc above the 8-chord phrase.
 * ГАММА owns this plan and every generator reads it through `ScaleLike`;
 * there is deliberately no separate conductor node — the sections only
 * become musical because chords, melody and pedal each react to them.
 */
export const MOVEMENT_SECTIONS = [
  "exposition",
  "development",
  "calm",
  "climax",
  "return",
] as const;

export type MovementSection = (typeof MOVEMENT_SECTIONS)[number];

const INTENSITY: Record<MovementSection, number> = {
  exposition: 0.55,
  development: 0.68,
  calm: 0.25,
  climax: 0.95,
  return: 0.62,
};

const DURATION_S: Record<MovementSection, readonly [number, number]> = {
  exposition: [120, 200],
  development: [150, 240],
  calm: [90, 160],
  climax: [120, 200],
  return: [120, 200],
};

/** Next section in the fixed movement order (return → new exposition). */
export function nextMovementSection(section: MovementSection): MovementSection {
  const i = MOVEMENT_SECTIONS.indexOf(section);
  return MOVEMENT_SECTIONS[(i + 1) % MOVEMENT_SECTIONS.length] ?? "exposition";
}

/** Dynamic centre the section pulls the shared intensity arc toward. */
export function movementSectionIntensity(section: MovementSection): number {
  return INTENSITY[section];
}

/** Section length in seconds: a full movement lasts roughly 10–17 min. */
export function movementSectionDurationS(section: MovementSection, rng: Rng): number {
  const [min, max] = DURATION_S[section];
  return min + rng() * (max - min);
}

/** Gap multiplier for generators: calm breathes, climax presses forward. */
export function movementDensity(section: MovementSection): number {
  switch (section) {
    case "calm":
      return 1.5;
    case "climax":
      return 0.82;
    case "return":
      return 0.95;
    case "development":
      return 1.02;
    default:
      return 1;
  }
}

/** Velocity multiplier layered on top of the shared intensity arc. */
export function movementVelocity(section: MovementSection): number {
  switch (section) {
    case "calm":
      return 0.78;
    case "climax":
      return 1.16;
    case "development":
      return 1.05;
    case "return":
      return 1.02;
    default:
      return 1;
  }
}
