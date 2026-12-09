import { pickWeighted, type Rng } from "../../lib/rng";

/** Base weights for melody steps by absolute distance from the current note. */
export const MELODY_STEP_WEIGHTS: readonly number[] = [0.4, 3, 1.6, 0.7, 0.4];

export interface MelodyPickOptions {
  /** Current melody position (scale degree, may be negative). */
  position: number;
  /** Width of the melodic range in scale degrees. */
  range: number;
  /** Chord root in scale degrees; may be outside 0–6 when octaves differ. */
  chordDegree: number;
  rng: Rng;
  /** Actual chord scale degrees; [] means no known chord. */
  chordTones?: readonly number[];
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
  chordTones = [chordDegree, chordDegree + 2, chordDegree + 4],
}: MelodyPickOptions): number {
  const degrees = chordTones.map((v) => ((v % 7) + 7) % 7);
  const candidates: number[] = [];
  const weights: number[] = [];
  for (let step = -4; step <= 4; step++) {
    const pos = position + step;
    let w = MELODY_STEP_WEIGHTS[Math.abs(step)] ?? 0.4;
    if (pos < 0 || pos > range) w *= 0.03;
    const degree = ((pos % 7) + 7) % 7;
    if (degrees.includes(degree)) w *= 3;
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

export type MotifTransform = "none" | "invert" | "retrograde" | "sequence";

/**
 * Develop a theme without losing it (release 20): inversion mirrors the
 * offsets around the anchor, retrograde plays them backwards re-anchored
 * to start at 0, and sequence shifts every non-anchor offset by a step.
 * The theme itself is never modified — the return section plays it back
 * exactly, so development is heard against a remembered original.
 */
export function transformMotif(
  steps: readonly number[],
  transform: MotifTransform,
  sequenceStep = 2,
): number[] {
  if (steps.length === 0) return [];
  const clamp = (v: number) => Math.min(7, Math.max(-7, v));
  switch (transform) {
    case "none":
      return [...steps];
    case "invert":
      return steps.map((v) => (v === 0 ? 0 : -v));
    case "retrograde": {
      const reversed = [...steps].reverse();
      const base = reversed[0] ?? 0;
      return reversed.map((v) => clamp(v - base));
    }
    case "sequence":
      return steps.map((v, i) => (i === 0 ? 0 : clamp(v + sequenceStep)));
  }
}

/** Stretch or compress a rhythmic cell (augmentation / diminution). */
export function scaleRhythmCell(cell: readonly number[], factor: number): number[] {
  return cell.map((v) => Math.min(3, Math.max(0.25, v * factor)));
}

/**
 * Rhythmic cells: gap multipliers (in pace units) that give the melody a
 * repeating rhythmic figure instead of uniform random spacing. Cells are
 * short, sum to a phrase-like span, and mutate like motifs do.
 */
export const RHYTHM_CELLS: readonly (readonly number[])[] = [
  [1, 1, 1, 2],
  [0.5, 0.5, 1, 2],
  [1, 0.5, 1, 1.5],
  [2, 1, 1, 2],
  [0.5, 1, 0.5, 2],
  [1, 1, 2, 2],
  [0.75, 0.25, 1, 2],
  [1, 0.5, 0.5, 1, 2],
];

/** Pick a rhythmic cell (copy — callers may hold onto it). */
export function pickRhythmCell(rng: Rng): number[] {
  const cell = RHYTHM_CELLS[Math.floor(rng() * RHYTHM_CELLS.length)] ?? [1, 1, 1, 2];
  return [...cell];
}

/**
 * Mutate a cell: one gap doubles or halves (clamped to [0.25, 3]).
 * The figure stays recognizable while its rhythm develops.
 */
export function mutateRhythmCell(cell: readonly number[], rng: Rng): number[] {
  const out = [...cell];
  if (out.length === 0) return out;
  const idx = Math.floor(rng() * out.length);
  const value = out[idx] ?? 1;
  let factor = rng() < 0.5 ? 0.5 : 2;
  if (value * factor > 3 || value * factor < 0.25) factor = factor === 2 ? 0.5 : 2;
  out[idx] = Math.min(3, Math.max(0.25, value * factor));
  return out;
}

/**
 * Accent weight per position in the cell: the downbeat (index 0) speaks
 * louder, the pickup before a long gap slightly less. The node scales
 * the depth of this pattern by the shared intensity arc.
 */
export function rhythmAccent(index: number): number {
  return index === 0 ? 1.3 : 1;
}

/** Nearest position whose scale degree is in the supplied voicing (or triad). */
export function nearestChordTone(
  pos: number,
  chordDegree: number,
  chordTones: readonly number[] = [chordDegree, chordDegree + 2, chordDegree + 4],
): number {
  const tones = new Set(chordTones.map((v) => ((v % 7) + 7) % 7));
  for (let d = 0; d <= 7; d++) {
    for (const cand of d === 0 ? [pos] : [pos - d, pos + d]) {
      const degree = ((cand % 7) + 7) % 7;
      if (tones.has(degree)) return cand;
    }
  }
  return pos;
}
