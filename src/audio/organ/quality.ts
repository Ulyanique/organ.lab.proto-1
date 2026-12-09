/** Default limit on allocated (non-stolen) voices per organ node. */
export const MAX_VOICES = 30;

/**
 * Oscillator budget per organ node (release 12 budget audit, tightened
 * in release 15): a tutti voice costs ~22 oscillators; without a budget,
 * dense passages plus long release tails exceed a realtime quantum on
 * modest hardware and the result is dropouts — clicks. Overflowing
 * voices are stolen with a fade (release 13), never cut mid-flight.
 * The factory patch peaks far below this (~250 measured); the cap binds
 * only extreme user patches, where it trades density for reduced load.
 * Fading voices temporarily remain on the audio thread; this is not a
 * guarantee against dropouts or clicks.
 */
export const MAX_OSCILLATORS = 384;

/** Celeste copies per voice go to the strongest partial only. */
export const MAX_CELESTE_COPIES = 2;

/**
 * Release tail (release 14, click diet; tightened in 15): a partial's
 * exponential decay is followed until ~3.8 of the slowest tau, then a
 * short terminal fade (0.3 s, tau 0.05) brings it the rest of the way to
 * silence and the oscillators stop. Waiting for 5.5 tau instead kept
 * every voice's full oscillator set rendering ~30 % longer at levels
 * below −31 dB — pure audio-thread cost, and cost overruns are clicks
 * on modest hardware.
 */
export const RELEASE_TAIL_TAU = 3.8;
export const TERMINAL_FADE_S = 0.3;
/** Forte waveshaper exists only where it is audible (release 10 probe:
 * generated harmonics below vel 0.5 sit under −60 dB). */
export const FORTE_SHAPER_MIN_VEL = 0.5;

/**
 * Quality presets (release 16, user-facing КАЧЕСТВО): the render-thread
 * budget a voice may consume, traded against richness. ЭКОНОМ halves the
 * oscillator budget, drops celeste copies and shortens tails; МАКС
 * raises everything for strong machines. БАЛАНС is the tuned default.
 * The voice ceiling itself is the separate ГОЛОСА parameter.
 */
export interface QualityPreset {
  /** Oscillator budget per organ node. */
  osc: number;
  /** Celeste copies per voice (strongest partials, L/R pairs). */
  celeste: number;
  /** Release-tail length multiplier. */
  tail: number;
}

export const STD_QUALITY: QualityPreset = {
  osc: MAX_OSCILLATORS,
  celeste: MAX_CELESTE_COPIES,
  tail: 1,
};

export const QUALITY_PRESETS: Record<string, QualityPreset> = {
  eco: { osc: 192, celeste: 0, tail: 0.75 },
  std: STD_QUALITY,
  max: { osc: 576, celeste: 4, tail: 1.15 },
};

export type QualityTier = "eco" | "std" | "max";
const QUALITY_ORDER: readonly QualityTier[] = ["eco", "std", "max"];

/**
 * One step of the КАЧЕСТВО=АВТО controller (release 18). It reacts
 * immediately to overload (scheduler lag or a nearly exhausted oscillator
 * budget), but requires several consecutive calm evaluations before
 * stepping back up. That hysteresis is deliberate: quality changes apply
 * only to newly started voices, and flapping between budgets on every
 * evaluation would make the patch's density unpredictable.
 */
export function nextAutoQualityTier(
  current: QualityTier,
  lagMs: number,
  loadRatio: number,
  calmEvaluations: number,
): { tier: QualityTier; calmEvaluations: number } {
  const index = QUALITY_ORDER.indexOf(current);
  if (lagMs >= 45 || loadRatio >= 0.92) {
    return {
      tier: QUALITY_ORDER[Math.max(0, index - 1)] ?? "eco",
      calmEvaluations: 0,
    };
  }
  if (lagMs <= 15 && loadRatio <= 0.6) {
    const calm = calmEvaluations + 1;
    return {
      tier:
        calm >= 3
          ? (QUALITY_ORDER[Math.min(QUALITY_ORDER.length - 1, index + 1)] ?? "max")
          : current,
      calmEvaluations: calm >= 3 ? 0 : calm,
    };
  }
  return { tier: current, calmEvaluations: 0 };
}
