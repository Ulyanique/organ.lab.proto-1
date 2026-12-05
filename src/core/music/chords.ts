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

/** Length of one harmonic phrase; the last two slots form the cadence. */
export const PHRASE_LENGTH = 8;

/**
 * Next chord with long-term form: within an 8-chord phrase, slot 6 is
 * pulled to the dominant (degree 4) and slot 7 resolves to the tonic
 * (degree 0) — a V→I cadence — with probability `form`. Otherwise (and
 * whenever the cadence target would repeat the current chord) the plain
 * Markov walk decides. `phrasePos` is the slot being chosen, 0-based.
 */
export function nextChordInForm(
  current: number,
  isFirst: boolean,
  phrasePos: number,
  form: number,
  rng: Rng,
): number {
  if (isFirst) return 0;
  const pos = ((phrasePos % PHRASE_LENGTH) + PHRASE_LENGTH) % PHRASE_LENGTH;
  if (form > 0 && rng() < form) {
    if (pos === PHRASE_LENGTH - 2 && current !== 4) return 4;
    if (pos === PHRASE_LENGTH - 1 && current !== 0) return 0;
  }
  return nextChordDegree(current, false, rng);
}

/**
 * Voice leading: place a voicing near the previous chord's tones.
 *
 * Candidates are the voicing's inversions (lowest tones raised by an
 * octave, in scale degrees) at octave shifts −7/0/+7. The winner
 * minimizes total movement against `prev` (both sorted, matched in
 * order). With no previous chord the plain root position is returned.
 * Pitch classes (degree mod 7) are always exactly the voicing's.
 */
export function leadVoicing(
  voicing: string,
  degree: number,
  prev: readonly number[],
): number[] {
  const base = voicingDegrees(voicing, degree);
  if (prev.length === 0 || prev.length !== base.length) return base;
  const sortedPrev = [...prev].sort((a, b) => a - b);
  let best: number[] = base;
  let bestCost = Number.POSITIVE_INFINITY;
  for (let inv = 0; inv < base.length; inv++) {
    const rotated = base.map((d, i) => (i < inv ? d + 7 : d)).sort((a, b) => a - b);
    for (const shift of [-7, 0, 7]) {
      const candidate = rotated.map((d) => d + shift);
      let cost = 0;
      for (let i = 0; i < candidate.length; i++) {
        cost += Math.abs((candidate[i] ?? 0) - (sortedPrev[i] ?? 0));
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = candidate;
      }
    }
  }
  return best;
}
