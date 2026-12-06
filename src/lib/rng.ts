/**
 * Source of randomness.
 *
 * Production code uses {@link defaultRng} (`Math.random`); tests inject a
 * seeded generator ({@link mulberry32}) so generative behaviour is fully
 * deterministic and reproducible.
 */
export type Rng = () => number;

/** Default entropy source used by the running application. */
export const defaultRng: Rng = Math.random;

/**
 * Mulberry32 — tiny, fast, seedable PRNG (public-domain algorithm).
 * Returns a generator producing values in `[0, 1)`.
 */
export function mulberry32(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uniform float in `[min, max)` drawn from `rng`. */
export function rnd(rng: Rng, min: number, max: number): number {
  return min + rng() * (max - min);
}

/**
 * Pick an index according to non-negative `weights`.
 * Falls back to the last index when the total weight is not positive.
 */
export function pickWeighted(weights: readonly number[], rng: Rng): number {
  const sum = weights.reduce((acc, w) => acc + w, 0);
  if (!(sum > 0)) return weights.length - 1;
  let x = rng() * sum;
  for (let i = 0; i < weights.length; i++) {
    x -= weights[i] ?? 0;
    if (x <= 0) return i;
  }
  return weights.length - 1;
}
