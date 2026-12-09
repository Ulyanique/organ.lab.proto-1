/**
 * Family speech profile (release 19). A registration is not one generic
 * flue pipe: flutes speak rounder and darker, principals produce a clear
 * edge-tone transient, stopped bourdon pipes are slower and darker, and
 * reeds need time for the tongue to settle. These dimensionless factors
 * scale the size/velocity/pressure speech model below; they deliberately
 * do not add audio nodes.
 */
export interface PipeSpeechProfile {
  /** Speech/settle time multiplier. */
  tauScale: number;
  /** Pitch scoop multiplier. */
  scoopScale: number;
  /** Short-lived upper-partial bloom before the steady level (0–1). */
  transient: number;
  /** Short chiff band, as a multiple of f0. */
  chiffRatio: number;
  /** Longer breath band, as a multiple of f0. */
  breathRatio: number;
  chiffQ: number;
  breathQ: number;
  /** Chiff decay multiplier. */
  chiffDecay: number;
  /** Chiff level multiplier. */
  chiffGain: number;
}

const PIPE_SPEECH_PROFILES: Record<string, PipeSpeechProfile> = {
  principal: {
    tauScale: 0.92,
    scoopScale: 1,
    transient: 0.16,
    chiffRatio: 2.6,
    breathRatio: 1.8,
    chiffQ: 2.8,
    breathQ: 1.4,
    chiffDecay: 0.85,
    chiffGain: 1,
  },
  diapason: {
    tauScale: 1,
    scoopScale: 1,
    transient: 0.14,
    chiffRatio: 2.2,
    breathRatio: 1.6,
    chiffQ: 2.4,
    breathQ: 1.2,
    chiffDecay: 1,
    chiffGain: 0.95,
  },
  bourdon: {
    tauScale: 1.35,
    scoopScale: 1.15,
    transient: 0.05,
    chiffRatio: 1.3,
    breathRatio: 1.02,
    chiffQ: 1.15,
    breathQ: 0.9,
    chiffDecay: 1.5,
    chiffGain: 0.8,
  },
  flute: {
    tauScale: 1.18,
    scoopScale: 0.82,
    transient: 0.07,
    chiffRatio: 1.75,
    breathRatio: 1.32,
    chiffQ: 1.5,
    breathQ: 1,
    chiffDecay: 1.25,
    chiffGain: 0.72,
  },
  reed: {
    tauScale: 1.5,
    scoopScale: 1.22,
    transient: 0.3,
    chiffRatio: 3.05,
    breathRatio: 1.95,
    chiffQ: 2.1,
    breathQ: 1.1,
    chiffDecay: 1.1,
    chiffGain: 1.08,
  },
  plenum: {
    tauScale: 0.96,
    scoopScale: 1.05,
    transient: 0.2,
    chiffRatio: 2.7,
    breathRatio: 1.75,
    chiffQ: 2.6,
    breathQ: 1.3,
    chiffDecay: 0.9,
    chiffGain: 1.02,
  },
  mixture: {
    tauScale: 0.86,
    scoopScale: 0.92,
    transient: 0.24,
    chiffRatio: 3.2,
    breathRatio: 2,
    chiffQ: 3,
    breathQ: 1.4,
    chiffDecay: 0.78,
    chiffGain: 1,
  },
  tutti: {
    tauScale: 1.08,
    scoopScale: 1.08,
    transient: 0.22,
    chiffRatio: 2.8,
    breathRatio: 1.8,
    chiffQ: 2.4,
    breathQ: 1.2,
    chiffDecay: 1.05,
    chiffGain: 1.05,
  },
};

export function pipeSpeechProfile(reg: string | undefined): PipeSpeechProfile {
  return (
    PIPE_SPEECH_PROFILES[reg ?? ""] ??
    (PIPE_SPEECH_PROFILES.diapason as PipeSpeechProfile)
  );
}
