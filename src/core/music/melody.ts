import { pickWeighted, type Rng } from "../../lib/rng";

/** Base weights for melody steps by absolute distance from the current note. */
export const MELODY_STEP_WEIGHTS: readonly number[] = [0.4, 3, 1.6, 0.7, 0.4];

export interface MelodyPickOptions {
  /** Current melody position (scale degree, may be negative). */
  position: number;
  /** Width of the melodic range in scale degrees. */
  range: number;
  /** Degree of the currently sounding chord (0–6). */
  chordDegree: number;
  rng: Rng;
}

/**
 * Choose the next melody position.
 *
 * Candidates are `position ± 4` scale degrees. Weights favour small steps,
 * chord tones and the tonic, and decay away from the centre of the range;
 * positions outside `[0, range]` are strongly discouraged but not forbidden.
 */
export function pickMelodyPosition({
  position,
  range,
  chordDegree,
  rng,
}: MelodyPickOptions): number {
  const chordTones = [chordDegree % 7, (chordDegree + 2) % 7, (chordDegree + 4) % 7];
  const candidates: number[] = [];
  const weights: number[] = [];
  for (let step = -4; step <= 4; step++) {
    const pos = position + step;
    let w = MELODY_STEP_WEIGHTS[Math.abs(step)] ?? 0.4;
    if (pos < 0 || pos > range) w *= 0.03;
    const degree = ((pos % 7) + 7) % 7;
    if (chordTones.includes(degree)) w *= 3;
    if (degree === 0) w *= 1.4;
    const centre = (pos - range / 2) / (range * 0.7);
    w *= Math.exp(-centre * centre);
    candidates.push(pos);
    weights.push(w);
  }
  return candidates[pickWeighted(weights, rng)] ?? position;
}
