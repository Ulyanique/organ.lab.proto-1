/**
 * Historical temperaments (release 21).
 *
 * Each table gives the deviation of a pitch class from equal temperament
 * in cents, anchored at C — the way a real organ is tuned: the tuning is
 * a property of the instrument, not of the current key, so the same
 * chord changes colour as the music drifts to other roots. That is the
 * point of unequal temperaments, and why the tables do not rotate with
 * the ГАММА root.
 *
 * Sources (standard published values):
 * - quarter-comma meantone: fifths narrowed by ¼ syntonic comma
 *   (696.58 ¢), major thirds pure; the Ab–Eb wolf is kept, as built.
 * - Pythagorean: pure 3-limit fifths (701.96 ¢), thirds wide (407.82 ¢).
 * - Werckmeister III (1691): C–G, G–D, D–A, E–B fifths narrowed by
 *   ¼ Pythagorean comma, the rest pure.
 * - Vallotti: the six fifths F–C–G–D–A–E–B narrowed by ⅙ Pythagorean
 *   comma, the rest pure — gentle, usable in every key.
 */

export type TemperamentKey =
  "equal" | "vallotti" | "werckmeister" | "meantone" | "pythagorean";

/** Cents offset per pitch class (C = 0 … B = 11) from equal temperament. */
export const TEMPERAMENT_CENTS: Record<TemperamentKey, readonly number[]> = {
  equal: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  vallotti: [0, -5.87, -3.91, -1.96, -7.82, 1.96, -7.82, -1.96, -3.91, -5.87, 0, -9.78],
  werckmeister: [
    0, -9.78, -7.82, -5.87, -9.78, -1.96, -11.73, -3.91, -7.82, -11.73, -3.91, -13.69,
  ],
  meantone: [
    0, -23.95, -6.84, 10.27, -13.69, 3.42, -20.53, -3.42, 13.69, -10.27, 6.84, -17.11,
  ],
  pythagorean: [
    0, 13.69, 3.91, -5.87, 7.82, -1.96, 11.73, 1.96, -7.82, 5.87, -3.91, 9.78,
  ],
};

const PITCH_CLASS_COUNT = 12;

function centsTable(key: string): readonly number[] {
  return TEMPERAMENT_CENTS[key as TemperamentKey] ?? TEMPERAMENT_CENTS.equal;
}

/** Cents deviation of a MIDI note's pitch class in the given temperament. */
export function temperamentCents(key: string, midi: number): number {
  const pc =
    ((Math.round(midi) % PITCH_CLASS_COUNT) + PITCH_CLASS_COUNT) % PITCH_CLASS_COUNT;
  return centsTable(key)[pc] ?? 0;
}

/**
 * Frequency of a MIDI note in a temperament at a pitch standard
 * (A4 in Hz: 415 baroque, 440 modern, 466 Chorton). Equal temperament
 * at 440 Hz is exactly the historical `midiToFrequency`.
 */
export function temperedFrequency(midi: number, key: string, pitchA4 = 440): number {
  const cents = temperamentCents(key, midi);
  return pitchA4 * Math.pow(2, (midi - 69) / 12 + cents / 1200);
}

/** Size in cents of an interval of `semitones` above `rootMidi`. */
export function intervalCents(key: string, rootMidi: number, semitones: number): number {
  const table = centsTable(key);
  const pc =
    ((Math.round(rootMidi) % PITCH_CLASS_COUNT) + PITCH_CLASS_COUNT) % PITCH_CLASS_COUNT;
  const top =
    (((pc + semitones) % PITCH_CLASS_COUNT) + PITCH_CLASS_COUNT) % PITCH_CLASS_COUNT;
  return semitones * 100 + (table[top] ?? 0) - (table[pc] ?? 0);
}
