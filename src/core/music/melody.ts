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

/**
 * A melodic motif: scale-degree offsets from an anchor, first offset 0.
 * Consecutive offsets differ by at most 2 degrees (singable steps), and
 * the last offset leans back toward the anchor — a phrase that breathes
 * instead of a memoryless random walk.
 */
export function generateMotif(rng: Rng, length = 6): number[] {
  const steps = [0];
  let cur = 0;
  for (let i = 1; i < length; i++) {
    const step = [-2, -1, 0, 1, 2][pickWeighted([1, 3, 2, 3, 1], rng)] ?? 0;
    let next = cur + step;
    if (next < -7 || next > 7) next = cur - step;
    steps.push(next);
    cur = next;
  }
  // Lean home: move the final offset toward 0 by up to 2 degrees.
  const prev = steps[length - 2] ?? 0;
  steps[length - 1] = prev + Math.max(-2, Math.min(2, -prev));
  return steps;
}

/**
 * Mutate a motif: exactly one offset (never the anchor at index 0) moves
 * by one degree. Development without amnesia — the phrase stays
 * recognizable while it evolves.
 */
export function mutateMotif(steps: readonly number[], rng: Rng): number[] {
  const out = [...steps];
  if (out.length <= 1) return out;
  const idx = 1 + Math.floor(rng() * (out.length - 1));
  const value = out[idx] ?? 0;
  let delta = rng() < 0.5 ? -1 : 1;
  if (value + delta > 7 || value + delta < -7) delta = -delta;
  out[idx] = value + delta;
  return out;
}

/** Nearest position to `pos` whose scale degree is a tone of the chord. */
export function nearestChordTone(pos: number, chordDegree: number): number {
  const tones = new Set([
    ((chordDegree % 7) + 7) % 7,
    (((chordDegree + 2) % 7) + 7) % 7,
    (((chordDegree + 4) % 7) + 7) % 7,
  ]);
  for (let d = 0; d <= 7; d++) {
    for (const cand of d === 0 ? [pos] : [pos - d, pos + d]) {
      const degree = ((cand % 7) + 7) % 7;
      if (tones.has(degree)) return cand;
    }
  }
  return pos;
}
