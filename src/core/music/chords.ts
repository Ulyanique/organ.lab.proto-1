import { pickWeighted, type Rng } from "../../lib/rng";

/** Chord-progression transition weights: `TRANS[from][to]`. */
export const CHORD_TRANSITIONS: readonly (readonly number[])[] = [
  [0, 2, 1, 3, 3, 3, 2],
  [4, 0, 0, 1, 1, 1, 1],
  [2, 0, 0, 2, 2, 3, 1],
  [4, 1, 1, 0, 3, 2, 1],
  [4, 1, 1, 2, 0, 3, 1],
  [3, 2, 1, 3, 2, 0, 2],
  [4, 1, 1, 2, 2, 2, 0],
];

export const ROMAN_NUMERALS = ["I", "II", "III", "IV", "V", "VI", "VII"] as const;

export type Voicing = "fifths" | "triads" | "sevenths" | "ninths" | "sus";

/** Scale degrees (relative to `degree`) sounding for a given voicing. */
export function voicingDegrees(voicing: string, degree: number): number[] {
  switch (voicing) {
    case "fifths":
      return [degree, degree + 4, degree + 7];
    case "sevenths":
      return [degree, degree + 2, degree + 4, degree + 6];
    case "ninths":
      return [degree, degree + 4, degree + 6, degree + 8];
    case "sus":
      return [degree, degree + 3, degree + 4, degree + 7];
    default:
      return [degree, degree + 2, degree + 4, degree + 7];
  }
}

/**
 * Next chord degree given the current one. The very first chord is always
 * degree 0; afterwards the Markov transition table decides.
 */
export function nextChordDegree(current: number, isFirst: boolean, rng: Rng): number {
  if (isFirst) return 0;
  const weights = CHORD_TRANSITIONS[current] ?? CHORD_TRANSITIONS[0] ?? [1];
  return pickWeighted(weights, rng);
}
