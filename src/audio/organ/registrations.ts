import type { RankSpec } from "./pipe-partials";

/**
 * Drawbar registrations: 16′, 8′, 5⅓′, 4′, 2⅔′, 2′, 1⅗′, 1′ levels (0–8).
 * Each level drives one pipe partial (see `../organ/pipe-partials`).
 */
export const REGISTRATIONS: Record<string, readonly number[]> = {
  principal: [0, 8, 0, 6, 0, 4, 0, 2],
  diapason: [6, 8, 2, 5, 0, 2, 0, 0],
  bourdon: [8, 5, 0, 1, 0, 0, 0, 0],
  flute: [2, 8, 0, 3, 0, 1, 0, 0],
  reed: [4, 8, 6, 8, 6, 7, 5, 4],
  plenum: [8, 8, 5, 7, 4, 6, 3, 4],
  mixture: [0, 4, 0, 6, 4, 8, 6, 8],
  tutti: [8, 8, 6, 8, 6, 8, 5, 8],
};

/** Mixture ranks: high flue pipes (2′, 1⅓′, 1′) that break back by octave. */
const MIXTURE_RANKS: readonly RankSpec[] = [
  { ratio: 4, level: 0.55, harmonics: [1, 0.35, 0.12], breakAboveHz: 5200 },
  { ratio: 6, level: 0.38, harmonics: [1, 0.3], breakAboveHz: 5200 },
  { ratio: 8, level: 0.3, harmonics: [1, 0.25], breakAboveHz: 5200 },
];

/** Reed rank: long, slowly decaying harmonic series at 8′, stretched. */
const REED_RANK: RankSpec = {
  ratio: 1,
  level: 0.5,
  harmonics: [1, 0.72, 0.55, 0.48, 0.4, 0.34, 0.28, 0.22],
  stretch: 0.00035,
};

/**
 * Per-voice body formant (Hz) by registration family: a fixed resonance
 * the pitch plays through, like a case and pipe-body colour that does
 * not track the note. Jittered ±5 % per voice (no two pipes alike).
 */
export const FORMANT_HZ: Record<string, number> = {
  principal: 750,
  diapason: 680,
  bourdon: 500,
  flute: 950,
  reed: 1250,
  plenum: 800,
  mixture: 900,
  tutti: 1100,
};

/**
 * Rank placement on the chest (release 21): each registration family
 * sits at its own place in the case — stopped flutes at the back
 * (narrow, slightly left), mixtures spread wide with the small pipes,
 * reeds projecting a touch right, pedal towers flanking the case
 * (wider still). On top of the family placement, the classic C / C♯
 * chest division alternates semitones subtly left/right, and the
 * compass tilt (low left → high right) is scaled per family. The
 * user's ШИРИНА scales the whole picture; 0 is mono centre, as before.
 */
export const RANK_PLACEMENT: Record<string, { center: number; spread: number }> = {
  principal: { center: 0, spread: 1 },
  diapason: { center: 0, spread: 0.95 },
  bourdon: { center: -0.07, spread: 0.7 },
  flute: { center: 0.06, spread: 0.65 },
  reed: { center: 0.09, spread: 0.85 },
  plenum: { center: 0, spread: 1.05 },
  mixture: { center: 0, spread: 1.15 },
  tutti: { center: 0, spread: 1.1 },
};

/** Stereo pan of one voice from its rank placement (pure, exported for tests). */
export function rankPanValue(
  reg: string | undefined,
  midi: number,
  width: number,
  pedalRank = false,
): number {
  const place = RANK_PLACEMENT[reg ?? ""] ?? RANK_PLACEMENT.diapason;
  if (!place) return 0;
  const compass = Math.max(-0.5, Math.min(0.5, ((midi - 60) / 24) * 0.5));
  const spread = place.spread * (pedalRank ? 1.3 : 1);
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  const chestSide = (pc % 2 === 0 ? -1 : 1) * 0.08;
  const raw = (place.center + compass * spread + chestSide) * width;
  return Math.max(-0.9, Math.min(0.9, raw));
}

/** Pedal rank: 32′ + 16′ weight, only for low notes (see PEDAL_MAX_MIDI). */
export const PEDAL_RANK: RankSpec = { ratio: 0.25, level: 1, harmonics: [1, 0.45] };
export const PEDAL_MAX_MIDI = 50;

/** Extra ranks per registration, summed with the drawbar partials. */
export const REGISTRATION_RANKS: Record<string, readonly RankSpec[]> = {
  principal: [MIXTURE_RANKS[0] as RankSpec],
  plenum: MIXTURE_RANKS,
  reed: [REED_RANK],
  mixture: MIXTURE_RANKS,
  tutti: [REED_RANK, ...MIXTURE_RANKS],
};
