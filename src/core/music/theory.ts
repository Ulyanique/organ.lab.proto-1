import { positiveModulo } from "../../lib/math";

/**
 * Pure music-theory helpers: pitch names, scales and scale-degree → MIDI
 * mapping. No audio or DOM dependencies — everything here is unit-testable.
 */

export const PITCHES = [
  "C",
  "C#",
  "D",
  "Eb",
  "E",
  "F",
  "F#",
  "G",
  "Ab",
  "A",
  "Bb",
  "B",
] as const;

export interface ScaleDef {
  label: string;
  /** Semitone offsets of the 7 scale degrees within one octave. */
  iv: readonly number[];
}

export const SCALES: Record<string, ScaleDef> = {
  phrygian: { label: "ФРИГИЙСКИЙ", iv: [0, 1, 3, 5, 7, 8, 10] },
  aeolian: { label: "ЭОЛИЙСКИЙ", iv: [0, 2, 3, 5, 7, 8, 10] },
  dorian: { label: "ДОРИЙСКИЙ", iv: [0, 2, 3, 5, 7, 9, 10] },
  locrian: { label: "ЛОКРИЙСКИЙ", iv: [0, 1, 3, 5, 6, 8, 10] },
  harmonic: { label: "ГАРМ. МИНОР", iv: [0, 2, 3, 5, 7, 8, 11] },
  dominant: { label: "ФРИГ. ДОМИНАНТА", iv: [0, 1, 4, 5, 7, 8, 10] },
  double: { label: "ДВОЙНОЙ ГАРМ.", iv: [0, 1, 4, 5, 7, 8, 11] },
};

export const DEFAULT_SCALE_KEY = "phrygian";

/** MIDI note number → frequency in Hz (A4 = 69 = 440 Hz). */
export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Pitch-class name (`C`, `C#`, …) for any MIDI note number. */
export function pitchClassName(midi: number): string {
  return PITCHES[positiveModulo(midi, 12)] ?? "C";
}

/** Full note name with octave, e.g. `C#4`, `Eb2`. */
export function noteName(midi: number): string {
  return pitchClassName(midi) + (Math.floor(midi / 12) - 1);
}

/**
 * Map a (possibly negative / multi-octave) scale degree to a MIDI note.
 *
 * Degrees run over 7 steps per octave; degree `0` is the root.
 * The lowest root position is MIDI 36 (C2).
 */
export function scaleDegreeToMidi(
  rootPitchClass: number,
  intervals: readonly number[],
  degree: number,
): number {
  const stepsPerOctave = intervals.length;
  const index = positiveModulo(degree, stepsPerOctave);
  const octave = Math.floor(degree / stepsPerOctave);
  const interval = intervals[index] ?? 0;
  return 36 + positiveModulo(rootPitchClass, 12) + interval + 12 * octave;
}
