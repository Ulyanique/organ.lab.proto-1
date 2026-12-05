/**
 * Pipe partials: the pure, testable core of the organ voice.
 *
 * A real organ rank is a set of pipes; each pipe speaks with its own
 * harmonic spectrum. Here one drawbar is one pipe: its footage fixes the
 * partial ratio relative to the 8′ fundamental, and its level (0–8) sets
 * the partial gain. Levels that land on the same ratio are summed, so
 * future ranks with harmonic recipes (mixtures, reeds) compose cleanly.
 *
 * Gains are peak-normalized numerically (one period sampled), replacing
 * the browser's `PeriodicWave` normalization, which made drawbar levels
 * incomparable across registrations: a fuller registration sounded no
 * louder, only relatively thinner. Measured in Chromium: with
 * `PeriodicWave`, plenum's 4′ partial came out *quieter* than diapason's
 * despite a higher drawbar level.
 */

/** Drawbar footage in array order: 16′, 8′, 5⅓′, 4′, 2⅔′, 2′, 1⅗′, 1′. */
export const DRAWBAR_FEET = [16, 8, 16 / 3, 4, 8 / 3, 2, 8 / 5, 1] as const;

/** Partial ratio to the 8′ fundamental per drawbar: [½, 1, 1½, 2, 3, 4, 5, 8]. */
export const DRAWBAR_RATIOS: readonly number[] = DRAWBAR_FEET.map((f) => 8 / f);

export interface Partial {
  /** Frequency ratio to the 8′ fundamental (½ = 16′, 1 = 8′, 2 = 4′, …). */
  ratio: number;
  /** Linear gain before voice amplitude. */
  gain: number;
}

/**
 * Sum partial contributions by ratio: gains landing on the same frequency
 * add up. This is what lets several ranks (or a rank with a harmonic
 * recipe) share a partial without overwriting each other.
 */
export function sumPartials(contributions: readonly Partial[]): Partial[] {
  const byRatio = new Map<number, number>();
  for (const p of contributions) {
    if (!(p.gain > 0)) continue;
    byRatio.set(p.ratio, (byRatio.get(p.ratio) ?? 0) + p.gain);
  }
  return [...byRatio.entries()].map(([ratio, gain]) => ({ ratio, gain }));
}

/**
 * Build the partial list for 8 drawbar levels (0–8).
 * Zero levels are dropped; equal ratios are summed.
 */
export function partialsFor(levels: readonly number[]): Partial[] {
  return sumPartials(
    levels.map((level, i) => ({ ratio: DRAWBAR_RATIOS[i] ?? 1, gain: level / 8 })),
  );
}

/**
 * Spectral tilt: `gain *= ratio^tilt`. tilt > 0 brightens (upper partials
 * louder), tilt < 0 darkens. tilt = 0 returns an unchanged copy.
 */
export function applyTilt(partials: readonly Partial[], tilt: number): Partial[] {
  if (tilt === 0) return partials.map((p) => ({ ...p }));
  return partials.map((p) => ({ ...p, gain: p.gain * Math.pow(p.ratio, tilt) }));
}

/**
 * Peak-normalize so the summed sine-phase waveform peaks at 1. The waveform
 * is sampled over two 8′ periods ([0, 4π]): with a 16′ partial (ratio ½)
 * the true period is twice the 8′ period, and sampling only [0, 2π] would
 * miss the peak. Deterministic and browser-independent.
 */
export function normalizePartials(partials: readonly Partial[]): Partial[] {
  if (partials.length === 0) return [];
  const STEPS = 8192;
  let peak = 0;
  for (let s = 0; s < STEPS; s++) {
    const phase = (4 * Math.PI * s) / STEPS;
    let v = 0;
    for (const p of partials) v += p.gain * Math.sin(phase * p.ratio);
    const a = Math.abs(v);
    if (a > peak) peak = a;
  }
  if (peak <= 0) return partials.map((p) => ({ ...p }));
  return partials.map((p) => ({ ...p, gain: p.gain / peak }));
}

/** Full pipeline: levels → partials → tilt → peak-normalized partials. */
export function buildPartials(levels: readonly number[], tilt = 0): Partial[] {
  return normalizePartials(applyTilt(partialsFor(levels), tilt));
}
