import { temperedFrequency, type TemperamentKey } from "../../core/music/temperament";
import { midiToFrequency } from "../../core/music/theory";
import type { GNode, Params } from "../../core/graph/types";
import type { EnginePort, NoteEv } from "../types";
import {
  buildPartials,
  buildPartialsWithRanks,
  type RankSpec,
} from "../organ/pipe-partials";
import { BaseRuntimeNode, num } from "./base";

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
const FORMANT_HZ: Record<string, number> = {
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
const PEDAL_RANK: RankSpec = { ratio: 0.25, level: 1, harmonics: [1, 0.45] };
const PEDAL_MAX_MIDI = 50;

/** Extra ranks per registration, summed with the drawbar partials. */
export const REGISTRATION_RANKS: Record<string, readonly RankSpec[]> = {
  principal: [MIXTURE_RANKS[0] as RankSpec],
  plenum: MIXTURE_RANKS,
  reed: [REED_RANK],
  mixture: MIXTURE_RANKS,
  tutti: [REED_RANK, ...MIXTURE_RANKS],
};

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

const STD_QUALITY: QualityPreset = {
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

const TREMOLO_RATE_HZ = 4.6;
/**
 * Voice amplitude at velocity 1. Tuned so a single diapason voice peaks
 * like the old PeriodicWave voice (~0.17 peak at vel 0.9, level 0.7).
 */
const VOICE_AMP = 0.25;
/** Partials at or above this normalized gain get a detuned celeste copy. */
const CHORUS_MIN_GAIN = 0.2;
/** Case resonance: peaking-filter centre and low shelf (Hz). */
const BODY_PEAK_HZ = 480;
const BODY_SHELF_HZ = 180;
/** Wind rumble: low-pass corner, peak gain at wind=1, bellows swell rate. */
const WIND_CUTOFF_HZ = 350;
const WIND_GAIN = 0.06;
const WIND_SWELL_HZ = 0.07;

/**
 * Wind demand: every open pipe consumes wind. Noise gain grows with the
 * number of active voices, and the pressure sag at a chord onset flattens
 * pitch briefly (cents, recovering as the bellows catch up). Both are
 * what a real wind chest does; neither exists in a static noise loop.
 */
export function windDemandFactor(activeVoices: number): number {
  return 0.55 + 0.22 * Math.min(Math.max(activeVoices, 0), 12);
}

export function windSagCents(activeVoices: number): number {
  return Math.min(14, Math.max(0, activeVoices) * 1.8);
}

/**
 * Velocity speaks: a harder key makes the pipe brighter (extra spectral
 * tilt, on top of the tilt param) and faster to speak; a soft key is
 * darker and slower. Real flue pipes do both — more wind at the labium
 * excites upper partials sooner and stronger.
 */
export function velocityTilt(vel: number): number {
  return (Math.min(1, Math.max(0, vel)) - 0.65) * 0.5;
}

export function velocityAttack(attack: number, vel: number): number {
  const v = Math.min(1, Math.max(0, vel));
  return Math.max(0.02, attack * (1.3 - 0.6 * v));
}

/**
 * Compass scaling: real ranks change timbre across the keyboard — upper
 * partials weaken toward the top. Applied as extra spectral tilt above
 * MIDI 72 so high notes stop being stacks of pure sines.
 */
export function compassTilt(midi: number): number {
  return -0.35 * Math.min(1.5, Math.max(0, (midi - 72) / 24)) + 0;
}

/**
 * Air and radiation damping: partials far above ~11 kHz radiate poorly
 * from a flue pipe and read as electronic glare. Gentle 1/(1+(f/k)²).
 */
export function airDamping(freqHz: number): number {
  return 1 / (1 + Math.pow(freqHz / 11000, 2));
}

/**
 * Per-pipe tuning jitter (cents) for one partial of one voice: every
 * pipe is tuned by hand, so partials are never perfectly harmonic and
 * no two notes — even of the same pitch — are identical. Grows with
 * ratio (shorter pipes drift relatively more), capped at ±6 cents.
 */
export function pipeJitterCents(ratio: number, randomUnit: number): number {
  const spread = Math.min(6, 1.5 + ratio * 0.35);
  return (randomUnit * 2 - 1) * spread;
}

/**
 * Pipe speech: a flue pipe does not start on pitch. The edge tone
 * settles from below over a time that grows with pipe length — big
 * pipes scoop audibly, small ones speak almost at once.
 */
export function speechScoopCents(f0: number): number {
  return 2 + 16 * Math.min(1, 130 / Math.max(20, f0));
}

export function speechTauS(f0: number): number {
  return 0.05 + 0.28 * Math.min(1, 130 / Math.max(20, f0));
}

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

function clampPressure(pressure: number): number {
  return Math.min(1, Math.max(0.65, Number.isFinite(pressure) ? pressure : 1));
}

/**
 * Speech time for one pipe/partial. Pipe size still dominates through
 * `speechTauS`; registration family, a harder key (faster) and low wind
 * pressure (slower) scale it. This is the physical onset underneath the
 * user-facing АТАКА swell, not a replacement for it.
 */
export function pipeSpeechTauS(
  freqHz: number,
  reg: string | undefined,
  vel = 0.8,
  pressure = 1,
): number {
  const v = Math.min(1, Math.max(0, vel));
  const p = clampPressure(pressure);
  return (
    speechTauS(freqHz) *
    pipeSpeechProfile(reg).tauScale *
    (1.16 - 0.38 * v) *
    (1 + (1 - p) * 0.55)
  );
}

export function pipeSpeechScoopCents(
  freqHz: number,
  reg: string | undefined,
  pressure = 1,
): number {
  const p = clampPressure(pressure);
  return (
    speechScoopCents(freqHz) * pipeSpeechProfile(reg).scoopScale * (0.9 + (1 - p) * 0.5)
  );
}

/**
 * Effective amplitude onset of one partial: the user's attack shape, but
 * never faster than the pipe can physically speak. Slow АТАКА values are
 * unchanged; a nominal 20 ms attack on a 16′ pipe becomes a real onset.
 */
export function partialOnsetS(
  attackS: number,
  partialFreqHz: number,
  ratio: number,
  reg: string | undefined,
  vel = 0.8,
  pressure = 1,
): number {
  const user = attackS * (1 + 0.15 * Math.log2(Math.max(0.25, ratio)));
  const physical = Math.min(
    0.6,
    Math.max(0.025, pipeSpeechTauS(partialFreqHz, reg, vel, pressure) * 1.5),
  );
  return Math.max(user, physical);
}

/** Upper partials bloom briefly; the fundamental and sub-octaves barely do. */
export function transientOvershoot(ratio: number, reg: string | undefined): number {
  const weight = ratio <= 0.5 ? 0.2 : ratio <= 1 ? 0.45 : ratio <= 2 ? 0.7 : 1;
  return pipeSpeechProfile(reg).transient * weight;
}

/**
 * Air use of one voice in shared wind-demand units. Large pipes dominate:
 * demand falls with pitch, grows a little with velocity and registration
 * mass, and a real pedal rank is a separate large consumer.
 */
export function windDemandForVoice(
  midi: number,
  reg: string | undefined,
  pedalRank = false,
  vel = 0.8,
): number {
  const f0 = midiToFrequency(midi);
  const size = Math.min(2.4, Math.max(0.35, 130 / Math.max(35, f0)));
  const family =
    reg === "flute"
      ? 0.85
      : reg === "bourdon"
        ? 1.1
        : reg === "reed"
          ? 1.2
          : reg === "plenum"
            ? 1.2
            : reg === "mixture"
              ? 1.15
              : reg === "tutti"
                ? 1.3
                : 1;
  const v = Math.min(1, Math.max(0, vel));
  return Math.min(
    3,
    Math.max(
      0.45,
      (0.55 + 0.55 * size) * family * (0.9 + 0.2 * v) + (pedalRank ? 0.65 : 0),
    ),
  );
}

/** Pitch sag implied by the wind-state pressure (1 = full pressure). */
export function windPressureSagCents(pressure: number): number {
  return (1 - clampPressure(pressure)) * 55;
}

/**
 * Frequency-dependent release: upper partials die faster than the
 * fundamental (a real pipe's high modes radiate away first; the 16′
 * lingers). Tau per partial from the release param; the slowest
 * partial also sets when oscillators may stop (see stopAt below).
 */
export function releaseTauS(release: number, ratio: number): number {
  const base = Math.max(0.1, release) / 4;
  // The denominator must stay positive and monotonic: below ratio ≈ 0.28
  // the raw 1 + 0.55·log2(ratio) crosses zero, which used to collapse the
  // 32′ tau to the 0.03 floor — and with it the whole voice's stop time,
  // chopping the still-loud 16′ tail (a click on every low note, release
  // 14 diagnosis). Floored at 0.35, the lowest partial lingers longest.
  const denom = Math.max(0.35, 1 + 0.55 * Math.log2(Math.max(0.25, ratio)));
  return Math.max(0.03, base / denom);
}

/** Saturation drive of the forte nonlinearity, by velocity. */
export function forteDrive(vel: number): number {
  return 1 + Math.min(1, Math.max(0, vel)) * 2.2;
}

/**
 * Forte nonlinearity curve: a soft tanh whose drive grows with
 * velocity. Near-linear for soft notes; on forte it generates the
 * extra harmonics a hard-blown pipe produces. Normalized to peak 1.
 */
export function forteCurve(vel: number): Float32Array<ArrayBuffer> {
  const drive = forteDrive(vel);
  const curve = new Float32Array(256);
  const norm = Math.tanh(drive);
  for (let i = 0; i < 256; i++) {
    const x = i / 127.5 - 1;
    curve[i] = Math.tanh(drive * x) / norm;
  }
  return curve;
}
/** Speaker rotation (Leslie): rotation rate, mean horn delay, depth (s). */
const ROTOR_RATE_HZ = 6.4;
const ROTOR_DELAY_S = 0.017;
const ROTOR_DEPTH_S = 0.0028;
/** Early reflections: sparse short delays (s) and their stereo pans. */
const REFL_TIMES_S = [0.011, 0.019, 0.031, 0.047] as const;
const REFL_PANS = [-0.55, 0.35, -0.25, 0.65] as const;
const REFL_FEEDBACK = 0.24;

/**
 * ОРГАН — additive pipe voice. Each drawn rank is one oscillator per
 * partial (peak-normalized, so drawbar levels stay comparable), through a
 * case-resonance body, a tremulant, and a continuous wind supply. Strong
 * partials get fixed-detune celeste copies panned left/right (stable
 * beating and stereo width, unlike the old per-note random detune), plus
 * optional chiff (breath) noise per note. After the tremulant the signal
 * splits three ways: dry, a rotating-speaker path (counter-modulated
 * delays + amplitude modulation, L/R in antiphase), and a bank of short
 * feedback delays modelling early reflections in the case/room.
 */
/** Bookkeeping for one sounding voice (stealing, budget, cleanup). */
export interface VoiceRec {
  gain: GainNode;
  oscillators: OscillatorNode[];
  nodes: AudioNode[];
  /** Per-voice depth gains fed by the shared bellows LFO (disconnect on cleanup). */
  bellowsTaps: GainNode[];
  cost: number;
  started: number;
  /** Shared-wind demand units to return when this voice ends. */
  windDemand: number;
  stolen: boolean;
  /** Cleanup already ran (end-of-life or dispose): onended must not repeat it. */
  released: boolean;
}

export class OrganRuntimeNode extends BaseRuntimeNode {
  params: Params = {};
  bus: GainNode;
  filt: BiquadFilterNode;
  bodyPeak: BiquadFilterNode;
  bodyShelf: BiquadFilterNode;
  trem: GainNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
  /** Shared slow bellows sway (one oscillator per organ, not per voice). */
  bellows: OscillatorNode;
  out: GainNode;
  windSrc?: AudioBufferSourceNode;
  windFilt?: BiquadFilterNode;
  windGain?: GainNode;
  windLfo?: OscillatorNode;
  windLfoGain?: GainNode;
  dryGain: GainNode;
  rotorIn: GainNode;
  rotorDelayL: DelayNode;
  rotorDelayR: DelayNode;
  rotorDepthL: GainNode;
  rotorDepthR: GainNode;
  rotorAmL: GainNode;
  rotorAmR: GainNode;
  rotorAmDepthL: GainNode;
  rotorAmDepthR: GainNode;
  rotorGain: GainNode;
  rotorOsc: OscillatorNode;
  roomIn: GainNode;
  roomGain: GainNode;
  reflDelays: DelayNode[] = [];
  active = 0;
  oscLoad = 0;
  voices: VoiceRec[] = [];
  /** Stateful wind-chest pressure, 1 = fully recovered (release 19). */
  windPressure = 1;
  /** Sum of the demand units of all currently open voices. */
  windDemandUnits = 0;
  private windLastT = 0;
  /** Current КАЧЕСТВО=АВТО step; changed only by the engine's 1 s check. */
  autoTier: QualityTier = "std";
  private autoCalmEvaluations = 0;

  constructor(eng: EnginePort, node: GNode) {
    super(eng, node);
    const c = this.ctx;
    this.bus = c.createGain();
    this.filt = c.createBiquadFilter();
    this.filt.type = "lowpass";
    this.filt.Q.value = 0.5;
    this.bodyPeak = c.createBiquadFilter();
    this.bodyPeak.type = "peaking";
    this.bodyPeak.frequency.value = BODY_PEAK_HZ;
    this.bodyPeak.Q.value = 0.9;
    this.bodyShelf = c.createBiquadFilter();
    this.bodyShelf.type = "lowshelf";
    this.bodyShelf.frequency.value = BODY_SHELF_HZ;
    this.trem = c.createGain();
    this.lfo = c.createOscillator();
    this.lfo.frequency.value = TREMOLO_RATE_HZ;
    this.lfoGain = c.createGain();
    this.out = c.createGain();
    this.bus
      .connect(this.filt)
      .connect(this.bodyPeak)
      .connect(this.bodyShelf)
      .connect(this.trem);
    this.lfo.connect(this.lfoGain).connect(this.trem.gain);
    this.lfo.start();
    // One slow bellows oscillator for the whole organ: per voice it only
    // fed two depth gains, and a 0.1 Hz sway is a property of the shared
    // wind supply, not of an individual pipe. Per-voice copies cost an
    // oscillator each for no audible difference (release 14).
    this.bellows = c.createOscillator();
    this.bellows.frequency.value = 0.13;
    this.bellows.start();
    this.audioOut = this.out;

    // Dry path: tremulant straight to the output.
    this.dryGain = c.createGain();
    this.trem.connect(this.dryGain).connect(this.out);

    // Rotating speaker: two delay lines whose delay times are modulated
    // in antiphase (horn sweeping past L then R), each followed by
    // antiphase amplitude modulation and a fixed stereo pan. This is the
    // classic Doppler + AM pair that defines the Leslie sound, at a
    // fraction of the cost of a physical horn model.
    this.rotorIn = c.createGain();
    this.rotorIn.gain.value = 0;
    this.rotorDelayL = c.createDelay(0.1);
    this.rotorDelayL.delayTime.value = ROTOR_DELAY_S;
    this.rotorDelayR = c.createDelay(0.1);
    this.rotorDelayR.delayTime.value = ROTOR_DELAY_S;
    this.rotorAmL = c.createGain();
    this.rotorAmR = c.createGain();
    const rotorPanL = c.createStereoPanner();
    rotorPanL.pan.value = -0.7;
    const rotorPanR = c.createStereoPanner();
    rotorPanR.pan.value = 0.7;
    this.rotorGain = c.createGain();
    this.rotorGain.gain.value = 0.9;
    this.trem.connect(this.rotorIn);
    this.rotorIn.connect(this.rotorDelayL);
    this.rotorIn.connect(this.rotorDelayR);
    this.rotorDelayL.connect(this.rotorAmL).connect(rotorPanL).connect(this.rotorGain);
    this.rotorDelayR.connect(this.rotorAmR).connect(rotorPanR).connect(this.rotorGain);
    this.rotorGain.connect(this.out);
    this.rotorOsc = c.createOscillator();
    this.rotorOsc.frequency.value = ROTOR_RATE_HZ;
    this.rotorDepthL = c.createGain();
    this.rotorDepthL.gain.value = 0;
    this.rotorDepthR = c.createGain();
    this.rotorDepthR.gain.value = 0;
    this.rotorOsc.connect(this.rotorDepthL).connect(this.rotorDelayL.delayTime);
    this.rotorOsc.connect(this.rotorDepthR).connect(this.rotorDelayR.delayTime);
    this.rotorAmDepthL = c.createGain();
    this.rotorAmDepthL.gain.value = 0;
    this.rotorAmDepthR = c.createGain();
    this.rotorAmDepthR.gain.value = 0;
    this.rotorOsc.connect(this.rotorAmDepthL).connect(this.rotorAmL.gain);
    this.rotorOsc.connect(this.rotorAmDepthR).connect(this.rotorAmR.gain);
    this.rotorOsc.start();

    // Early reflections: sparse short feedback delays at incommensurate
    // times, tapped to alternating stereo positions. Models the first
    // wall/case reflections before any (separate-node) late reverb.
    this.roomIn = c.createGain();
    this.roomGain = c.createGain();
    this.roomGain.gain.value = 0;
    this.trem.connect(this.roomIn);
    REFL_TIMES_S.forEach((time, i) => {
      const delay = c.createDelay(0.2);
      delay.delayTime.value = time;
      const feedback = c.createGain();
      feedback.gain.value = REFL_FEEDBACK;
      const tap = c.createGain();
      tap.gain.value = 0.4 * Math.pow(0.72, i);
      const pan = c.createStereoPanner();
      pan.pan.value = REFL_PANS[i] ?? 0;
      this.roomIn.connect(delay);
      delay.connect(feedback).connect(delay);
      delay.connect(tap).connect(pan).connect(this.roomGain);
      this.reflDelays.push(delay);
    });
    this.roomGain.connect(this.out);

    // Continuous wind supply: looped noise through a low-pass, swelling
    // slowly like bellows. Joins the bus so it shares body and tremulant.
    const noise = eng.noise;
    if (noise) {
      this.windSrc = c.createBufferSource();
      this.windSrc.buffer = noise;
      this.windSrc.loop = true;
      this.windFilt = c.createBiquadFilter();
      this.windFilt.type = "lowpass";
      this.windFilt.frequency.value = WIND_CUTOFF_HZ;
      this.windFilt.Q.value = 0.5;
      this.windGain = c.createGain();
      // Start silent: a GainNode defaults to 1.0, and update()'s
      // setTargetAtTime would ramp down from there — an audible wind burst.
      this.windGain.gain.value = 0;
      this.windLfo = c.createOscillator();
      this.windLfo.frequency.value = WIND_SWELL_HZ;
      this.windLfoGain = c.createGain();
      this.windLfoGain.gain.value = 0;
      this.windSrc.connect(this.windFilt).connect(this.windGain).connect(this.bus);
      this.windLfo.connect(this.windLfoGain).connect(this.windGain.gain);
      this.windSrc.start();
      this.windLfo.start();
    }
    this.update(node.params);
  }

  update(params: Params): void {
    this.params = params;
    const t = this.ctx.currentTime;
    this.filt.frequency.setTargetAtTime(num(params, "bright"), t, 0.05);
    const depth = num(params, "trem") * 0.3;
    this.trem.gain.setTargetAtTime(1 - depth, t, 0.05);
    this.lfoGain.gain.setTargetAtTime(depth, t, 0.05);
    this.out.gain.setTargetAtTime(num(params, "level"), t, 0.05);
    const body = num(params, "body");
    this.bodyPeak.gain.setTargetAtTime(body * 6, t, 0.05);
    this.bodyShelf.gain.setTargetAtTime(body * 4, t, 0.05);
    this.updateWind();
    const rotor = num(params, "rotor");
    this.dryGain.gain.setTargetAtTime(1 - rotor * 0.25, t, 0.05);
    this.rotorIn.gain.setTargetAtTime(rotor * 0.85, t, 0.05);
    this.rotorDepthL.gain.setTargetAtTime(ROTOR_DEPTH_S * (0.3 + rotor), t, 0.05);
    this.rotorDepthR.gain.setTargetAtTime(-ROTOR_DEPTH_S * (0.3 + rotor), t, 0.05);
    this.rotorAmL.gain.setTargetAtTime(0.85, t, 0.05);
    this.rotorAmR.gain.setTargetAtTime(0.85, t, 0.05);
    this.rotorAmDepthL.gain.setTargetAtTime(rotor * 0.3, t, 0.05);
    this.rotorAmDepthR.gain.setTargetAtTime(-rotor * 0.3, t, 0.05);
    this.roomGain.gain.setTargetAtTime(num(params, "room") * 0.5, t, 0.05);
  }

  /**
   * Advance the shared wind-chest state to `toT`. This is a lazy,
   * event-driven reservoir model — updated on note on/off, never by a
   * timer or an audio-rate node. Demand lowers the equilibrium pressure;
   * pressure falls faster than it recovers, as a real chest does when a
   * large chord opens and then the bellows catch up.
   */
  advanceWind(toT: number): number {
    if (!Number.isFinite(toT)) return this.windPressure;
    if (this.windLastT === 0) {
      this.windLastT = toT;
      return this.windPressure;
    }
    if (toT <= this.windLastT) return this.windPressure;
    const dt = Math.min(3, toT - this.windLastT);
    const equilibrium = 1 - Math.min(0.28, Math.max(0, this.windDemandUnits) * 0.016);
    const tau = equilibrium < this.windPressure ? 0.45 : 0.95;
    this.windPressure += (equilibrium - this.windPressure) * (1 - Math.exp(-dt / tau));
    this.windPressure = Math.min(1, Math.max(0.68, this.windPressure));
    this.windLastT = toT;
    return this.windPressure;
  }

  /** Wind noise follows the wind param and how many pipes are open. */
  updateWind(): void {
    if (!this.windGain || !this.windLfoGain) return;
    const t = this.ctx.currentTime;
    this.advanceWind(t);
    const base =
      num(this.params, "wind") *
      WIND_GAIN *
      windDemandFactor(this.active) *
      (1 + (1 - this.windPressure) * 1.1);
    // Prune before re-targeting (release 17): updateWind runs on every
    // note on/off, and an uncancelled setTargetAtTime chain would grow
    // the automation timeline for hours. Freezing the current value and
    // cancelling first keeps it at two events; the trajectory is the
    // same, since setTarget starts from the current value anyway.
    for (const param of [this.windGain.gain, this.windLfoGain.gain]) {
      param.cancelScheduledValues(t);
      param.setValueAtTime(param.value, t);
    }
    this.windGain.gain.setTargetAtTime(base, t, 0.15);
    this.windLfoGain.gain.setTargetAtTime(base * 0.35, t, 0.15);
  }

  /** Feed one periodic load evaluation into КАЧЕСТВО=АВТО. */
  updateAutoQuality(lagMs: number, loadRatio: number): void {
    if (this.params.quality !== "auto") return;
    const next = nextAutoQualityTier(
      this.autoTier,
      lagMs,
      loadRatio,
      this.autoCalmEvaluations,
    );
    this.autoTier = next.tier;
    this.autoCalmEvaluations = next.calmEvaluations;
  }

  /** Preset that newly started voices should use right now. */
  effectiveQuality(): QualityPreset {
    if (this.params.quality === "auto") {
      return QUALITY_PRESETS[this.autoTier] ?? STD_QUALITY;
    }
    return QUALITY_PRESETS[this.params.quality as string] ?? STD_QUALITY;
  }

  /**
   * Fade the oldest sounding voice out in ~40 ms and stop it, freeing
   * budget. Sounding voices are never cut hard — a hard stop at
   * non-zero gain is exactly the click this replaces.
   */
  stealOldest(now: number): boolean {
    const rec = this.voices.find((v) => !v.stolen);
    if (!rec) return false;
    rec.stolen = true;
    this.oscLoad -= rec.cost;
    rec.gain.gain.cancelScheduledValues(now);
    rec.gain.gain.setTargetAtTime(0, now, 0.012);
    for (const osc of rec.oscillators) {
      try {
        osc.stop(now + 0.18);
      } catch {
        /* already stopped */
      }
    }
    return true;
  }

  receive(ev: NoteEv, t: number): void {
    const c = this.ctx;
    const p = this.params;
    const levels = REGISTRATIONS[p.reg as string] ?? REGISTRATIONS.diapason ?? [];
    // Historical tuning (release 21): the whole pipe is retuned, so the
    // fundamental, every partial, the celeste copies and the chiff all
    // follow from this one frequency. Temperament tables are anchored
    // at C (a property of the instrument), pitch is the A4 standard;
    // older patches without the keys fall back to Vallotti at 440 Hz.
    const temperKey = (
      typeof p.temper === "string" ? p.temper : "vallotti"
    ) as TemperamentKey;
    const pitchRaw = Number(p.pitch);
    const pitchA4 = Number.isFinite(pitchRaw)
      ? Math.min(465, Math.max(415, pitchRaw))
      : 440;
    const f0 = temperedFrequency(ev.midi, temperKey, pitchA4); // 8′ fundamental
    // Extra ranks (mixture/reed per registration, pedal 32′ for low
    // notes) are summed with the drawbars before normalization.
    const ranks: RankSpec[] = [...(REGISTRATION_RANKS[p.reg as string] ?? [])];
    const pedal = num(p, "pedal");
    if (pedal > 0.01 && ev.midi <= PEDAL_MAX_MIDI) {
      ranks.push({ ...PEDAL_RANK, level: pedal });
    }
    const tilt = num(p, "tilt") + velocityTilt(ev.vel) + compassTilt(ev.midi);
    const partials =
      ranks.length > 0
        ? buildPartialsWithRanks(levels, tilt, ranks, f0)
        : buildPartials(levels, tilt);
    if (partials.length === 0) return;
    // User quality: render budget, celeste richness, tail length and the
    // voice ceiling (ГОЛОСА) all scale from the node params (release 16).
    const q = this.effectiveQuality();
    const voicesRaw = Number(p.voices);
    const voiceCap = Number.isFinite(voicesRaw)
      ? Math.min(36, Math.max(4, Math.round(voicesRaw)))
      : MAX_VOICES;
    // Celeste copies go to the strongest partials only (budget audit).
    const copySet = new Set(
      partials
        .map((pt, i) => ({ g: pt.gain, i }))
        .filter((x) => x.g >= CHORUS_MIN_GAIN)
        .sort((a, b) => b.g - a.g)
        .slice(0, Math.floor(q.celeste / 2))
        .map((x) => x.i),
    );
    const estCopies = num(p, "chorus") * 0.4 > 0.01 ? copySet.size * 2 : 0;
    const estOsc = partials.length + estCopies + 1;
    // Active includes voices still fading after a steal. Count only allocated
    // voices against the cap, otherwise one new note steals up to four voices
    // while waiting for onended callbacks. Those fades still count as active
    // for wind/diagnostics and may briefly exceed the physical budget.
    let allocated = this.active - this.voices.filter((v) => v.stolen).length;
    // When a user lowers the cap below the current allocation, let existing
    // voices finish rather than abruptly emptying the texture in one tick.
    if (allocated > voiceCap) return;
    let guard = 0;
    while (allocated >= voiceCap || (allocated >= 4 && this.oscLoad + estOsc > q.osc)) {
      if (guard++ >= 4 || !this.stealOldest(c.currentTime)) return;
      allocated--;
    }
    // Click hardening: the engine schedules 2.4 s ahead; if the main
    // thread stalls, t lands in the past and envelopes would start at
    // peak instantly — a click. Never start a voice in the past.
    const start = Math.max(t, c.currentTime + 0.01);
    const atk = velocityAttack(Math.max(0.02, num(p, "attack")), ev.vel);
    const rel = Math.max(0.1, num(p, "release"));
    // Open this pipe in the shared wind state before sampling pressure:
    // advance with the old load, add this pipe's demand, then take the
    // immediate partial dip toward the new equilibrium. Later pipes in
    // the same chord therefore speak from slightly lower pressure.
    this.advanceWind(start);
    const windDemand = windDemandForVoice(
      ev.midi,
      p.reg as string,
      pedal > 0.01 && ev.midi <= PEDAL_MAX_MIDI,
      ev.vel,
    );
    this.windDemandUnits += windDemand;
    const windEquilibrium = 1 - Math.min(0.28, Math.max(0, this.windDemandUnits) * 0.016);
    this.windPressure += (windEquilibrium - this.windPressure) * 0.32;
    this.windPressure = Math.min(1, Math.max(0.68, this.windPressure));
    const pressure = this.windPressure;
    const amp = VOICE_AMP * ev.vel * (0.9 + 0.1 * pressure);
    const end = start + Math.max(ev.dur, atk + 0.1);
    // Oscillators stop after the slowest partial (the lowest one) has
    // decayed ~3.8 tau and a terminal fade has taken it to silence —
    // stopping earlier would cut the tail and click; waiting longer
    // renders inaudible oscillators (release 14). Frequency-dependent
    // release (releaseTauS) makes that longest for the 16′ partial.
    // The slowest partial sets the stop time — explicitly the maximum
    // tau, so no partial (32′ included) can shorten the voice's life.
    const slowestTau = Math.max(...partials.map((pt) => releaseTauS(rel, pt.ratio)));
    const fadeStart = end + slowestTau * RELEASE_TAIL_TAU * q.tail;
    const stopAt = fadeStart + TERMINAL_FADE_S;

    // Celeste: fixed-detune copies of each strong partial, one flat copy
    // panned left and one sharp copy panned right. The detune magnitude
    // is the same for every note, so beating is coherent (rate scales
    // with pitch, like a real celeste rank) instead of random, and the
    // L/R split turns that beating into stereo width.
    const chorus = num(p, "chorus");
    const width = num(p, "width");
    const copyGain = chorus * 0.4; // per side; two sides ≈ old mono copy
    const copyDetune = 3 + chorus * 5; // cents, ± per side

    // Pipe position across the case: low notes left, high notes right,
    // scaled by the width control (0 = mono centre).
    // Pressure sag now comes from the stateful wind chest above: pitch
    // starts flat by an amount set by the actual pressure when this pipe
    // opens and recovers as its speech settles (setTargetAtTime below).
    const sag = windPressureSagCents(pressure);

    const voicePanValue = rankPanValue(
      p.reg as string,
      ev.midi,
      width,
      pedal > 0.01 && ev.midi <= PEDAL_MAX_MIDI,
    );
    const voicePan = c.createStereoPanner();
    voicePan.pan.value = voicePanValue;
    // Per-voice body formant: fixed-Hz resonance (registration family,
    // jittered per pipe) that the pitch plays through.
    const formant = c.createBiquadFilter();
    formant.type = "peaking";
    formant.frequency.value =
      (FORMANT_HZ[p.reg as string] ?? 700) * (0.95 + this.eng.rng() * 0.1);
    formant.Q.value = 1.1;
    formant.gain.value = num(p, "body") * 5;
    voicePan.connect(formant);
    // Per-voice master gain: the single point a voice can be faded by
    // (voice stealing) without touching any partial envelope.
    const voiceGain = c.createGain();
    formant.connect(voiceGain);
    voiceGain.connect(this.bus);

    // Living pipe speech: the shared slow bellows sway plus a per-voice
    // fast turbulence LFO breathe on the partial bands — upper partials
    // wobble more than the fundamental, nothing is perfectly steady.
    const bandLow = c.createGain();
    bandLow.connect(voicePan);
    const bandHigh = c.createGain();
    bandHigh.gain.value = 0.97;
    // Forte nonlinearity on the upper band only, and only where it is
    // audible (vel ≥ 0.5): a 2×-oversampled waveshaper per voice is one
    // of the most expensive nodes in the graph, and below that velocity
    // its generated harmonics sit under −60 dB (release 10 probe).
    // Partial sums are quiet (~0.05), so a pre-gain pushes them into
    // the tanh bend; the post-gain restores the small-signal level.
    const voiceNodes: AudioNode[] = [voicePan, formant, voiceGain, bandLow, bandHigh];
    if (ev.vel >= FORTE_SHAPER_MIN_VEL) {
      const drive = forteDrive(ev.vel);
      const preGain = 3 + ev.vel * 7;
      const shaperIn = c.createGain();
      shaperIn.gain.value = preGain;
      const shaper = c.createWaveShaper();
      shaper.curve = forteCurve(ev.vel);
      shaper.oversample = "2x";
      const shaperOut = c.createGain();
      shaperOut.gain.value = Math.tanh(drive) / (drive * preGain);
      bandHigh.connect(shaperIn);
      shaperIn.connect(shaper);
      shaper.connect(shaperOut);
      shaperOut.connect(voicePan);
      voiceNodes.push(shaperIn, shaper, shaperOut);
    } else {
      bandHigh.connect(voicePan);
    }
    const slowDepthLow = c.createGain();
    slowDepthLow.gain.value = 0.015;
    const slowDepthHigh = c.createGain();
    slowDepthHigh.gain.value = 0.035;
    const fastLfo = c.createOscillator();
    fastLfo.frequency.value = 3.8 + this.eng.rng() * 2.7;
    const fastDepthHigh = c.createGain();
    fastDepthHigh.gain.value = 0.025;
    this.bellows.connect(slowDepthLow);
    slowDepthLow.connect(bandLow.gain);
    this.bellows.connect(slowDepthHigh);
    slowDepthHigh.connect(bandHigh.gain);
    fastLfo.connect(fastDepthHigh).connect(bandHigh.gain);
    fastLfo.start(start);
    fastLfo.stop(stopAt);
    voiceNodes.push(slowDepthLow, slowDepthHigh, fastDepthHigh);
    const oscillators: OscillatorNode[] = [fastLfo];
    for (let pi = 0; pi < partials.length; pi++) {
      const partial = partials[pi] as (typeof partials)[number];
      const pg = c.createGain();
      const partialFreq = f0 * partial.ratio;
      const speechTauP = pipeSpeechTauS(partialFreq, p.reg as string, ev.vel, pressure);
      // The user's АТАКА remains the musical swell, but a partial cannot
      // sound faster than its pipe speaks (release 19): large pipes get
      // a real onset even when the nominal attack is 20 ms.
      const atkI = partialOnsetS(
        atk,
        partialFreq,
        partial.ratio,
        p.reg as string,
        ev.vel,
        pressure,
      );
      const peak = amp * partial.gain * airDamping(partialFreq);
      // This partial's own tail (release 17): it stops after its own
      // 3.8 tau + terminal fade instead of waiting for the slowest
      // partial — upper partials used to render seconds of inaudible
      // tail. The envelope is unchanged until −95 dB, so the sound is
      // identical; only the wasted oscillator-seconds go away.
      const tauP = releaseTauS(rel, partial.ratio);
      const fadeP = end + tauP * RELEASE_TAIL_TAU * q.tail;
      const stopP = fadeP + TERMINAL_FADE_S;
      // The hold may not truncate the attack ramp: with a slow attack
      // and a short note, `end` lands before the ramp finishes, and a
      // setValueAtTime(peak) there would jump the gain mid-ramp — a
      // click (release 15). The pipe finishes speaking, then releases;
      // in the pathological corner the ramp itself is clipped to the
      // fade so no event ever jumps.
      const atkEnd = start + atkI;
      const holdAt = Math.min(Math.max(end, atkEnd), fadeP);
      const rampEnd = Math.min(atkEnd, holdAt);
      const rampPeak = peak * Math.min(1, (rampEnd - start) / atkI);
      // Edge-tone bloom: upper partials crest briefly, then settle to
      // their steady level while the pipe speech stabilises. Only when
      // the note actually holds long enough — a clipped ramp must never
      // jump (release 15's rule still wins).
      const overshoot = transientOvershoot(partial.ratio, p.reg as string);
      const settleTau = Math.min(0.16, Math.max(0.015, speechTauP * 0.45));
      const canBloom =
        overshoot > 0.01 && rampPeak > 0 && holdAt - rampEnd > settleTau * 1.5;
      pg.gain.setValueAtTime(0, start);
      if (canBloom) {
        pg.gain.linearRampToValueAtTime(rampPeak * (1 + overshoot), rampEnd);
        pg.gain.setTargetAtTime(rampPeak, rampEnd, settleTau);
      } else {
        pg.gain.linearRampToValueAtTime(rampPeak, rampEnd);
      }
      // Without bloom, pin the exact steady value; with bloom, the
      // settle target is already converging there and a hard setValue
      // could introduce the tiny jump this envelope exists to avoid.
      if (!canBloom) pg.gain.setValueAtTime(rampPeak, holdAt);
      pg.gain.setTargetAtTime(0, holdAt, tauP);
      // Terminal fade: from −31 dB-ish to silence before the stop.
      pg.gain.setTargetAtTime(0, fadeP, 0.05);
      pg.connect(partial.ratio < 3 ? bandLow : bandHigh);
      voiceNodes.push(pg);

      // Per-pipe jitter and a sub-ms start offset: partials are never
      // perfectly harmonic nor phase-aligned, and repeats differ.
      const jitter = pipeJitterCents(partial.ratio, this.eng.rng());
      const startAt = start + this.eng.rng() * 0.0025;
      // Speech: each pipe (partial) scoops up to pitch from below, big
      // pipes slower; low wind pressure deepens and lengthens the scoop.
      const scoop = pipeSpeechScoopCents(partialFreq, p.reg as string, pressure);
      const tau = Math.max(speechTauP, sag > 0.5 ? 0.18 + (1 - pressure) * 0.22 : 0);
      const osc = c.createOscillator();
      osc.frequency.value = partialFreq;
      osc.detune.value = jitter;
      osc.detune.setValueAtTime(jitter - sag - scoop, start);
      osc.detune.setTargetAtTime(jitter, start, tau);
      osc.connect(pg);
      osc.start(startAt);
      osc.stop(stopP);
      oscillators.push(osc);

      if (copyGain > 0.01 && copySet.has(pi)) {
        for (const side of [-1, 1] as const) {
          const cg = c.createGain();
          const copyPeak = peak * copyGain;
          const copyRampPeak = copyPeak * Math.min(1, (rampEnd - start) / atkI);
          cg.gain.setValueAtTime(0, start);
          if (canBloom) {
            cg.gain.linearRampToValueAtTime(copyRampPeak * (1 + overshoot), rampEnd);
            cg.gain.setTargetAtTime(copyRampPeak, rampEnd, settleTau);
          } else {
            cg.gain.linearRampToValueAtTime(copyRampPeak, rampEnd);
          }
          if (!canBloom) cg.gain.setValueAtTime(copyRampPeak, holdAt);
          cg.gain.setTargetAtTime(0, holdAt, tauP);
          cg.gain.setTargetAtTime(0, fadeP, 0.05);
          const pan = c.createStereoPanner();
          pan.pan.value = Math.max(-1, Math.min(1, voicePanValue + side * width * 0.75));
          cg.connect(pan).connect(voiceGain);
          voiceNodes.push(cg, pan);
          const copy = c.createOscillator();
          copy.frequency.value = f0 * partial.ratio;
          copy.detune.value = side * copyDetune + jitter;
          copy.detune.setValueAtTime(side * copyDetune + jitter - sag - scoop, start);
          copy.detune.setTargetAtTime(side * copyDetune + jitter, start, tau);
          copy.connect(cg);
          copy.start(startAt);
          copy.stop(stopP);
          oscillators.push(copy);
        }
      }
    }

    const rec: VoiceRec = {
      gain: voiceGain,
      oscillators,
      nodes: voiceNodes,
      bellowsTaps: [slowDepthLow, slowDepthHigh],
      cost: oscillators.length,
      started: start,
      windDemand,
      stolen: false,
      released: false,
    };
    this.voices.push(rec);
    this.active++;
    this.oscLoad += rec.cost;
    this.updateWind();
    let remaining = oscillators.length;
    for (const osc of oscillators) {
      osc.onended = () => {
        remaining--;
        if (remaining === 0 && !rec.released) {
          rec.released = true;
          this.active--;
          if (!rec.stolen) this.oscLoad -= rec.cost;
          const ix = this.voices.indexOf(rec);
          if (ix >= 0) this.voices.splice(ix, 1);
          // Return this pipe's air to the shared chest; pressure then
          // recovers toward equilibrium on the next event (release 19).
          this.advanceWind(this.ctx.currentTime);
          this.windDemandUnits = Math.max(0, this.windDemandUnits - rec.windDemand);
          if (this.windDemandUnits < 1e-9) this.windDemandUnits = 0;
          this.updateWind();
          this.teardownVoice(rec);
        }
      };
    }
    this.eng.notify(
      this.node.id,
      `ГОЛОСОВ ${this.active}/${voiceCap} · ОСЦ ${this.oscLoad}/${q.osc}`,
      t,
    );

    const chiff = num(p, "chiff");
    const noise = this.eng.noise;
    if (chiff > 0.02 && noise) {
      const src = c.createBufferSource();
      src.buffer = noise;
      const f0Hz = f0;
      // Chiff follows the pipe, not one fixed recipe (release 19): its
      // bands, sharpness, length and strength come from the registration
      // family, while low pressure darkens and stretches it and a harder
      // key drives more air across the labium (or reed tongue).
      const profile = pipeSpeechProfile(p.reg as string);
      const speechTau = pipeSpeechTauS(f0Hz, p.reg as string, ev.vel, pressure);
      const pressureDarken = 0.88 + 0.12 * pressure;
      const velocityDrive = 0.75 + 0.45 * Math.min(1, Math.max(0, ev.vel));
      const chiffLevel =
        chiff * ev.vel * profile.chiffGain * velocityDrive * (0.9 + (1 - pressure) * 0.5);
      // Short chiff click at the edge tone…
      const bp = c.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = Math.min(
        10500,
        f0Hz * profile.chiffRatio * pressureDarken * (0.94 + 0.1 * ev.vel),
      );
      bp.Q.value = profile.chiffQ;
      const cg = c.createGain();
      cg.gain.setValueAtTime(0, start);
      cg.gain.linearRampToValueAtTime(chiffLevel * 0.35, start + Math.min(0.03, atk));
      cg.gain.setTargetAtTime(
        0,
        start + 0.03,
        Math.min(0.2, Math.max(0.02, speechTau * profile.chiffDecay * 0.35)),
      );
      // …and a longer breath that lasts as long as the pipe's speech
      // (big pipes breathe longer), lower and darker than the click.
      const bp2 = c.createBiquadFilter();
      bp2.type = "bandpass";
      bp2.frequency.value = Math.min(8500, f0Hz * profile.breathRatio * pressureDarken);
      bp2.Q.value = profile.breathQ;
      const cg2 = c.createGain();
      cg2.gain.setValueAtTime(0, start);
      cg2.gain.linearRampToValueAtTime(chiffLevel * 0.16, start + Math.min(0.05, atk));
      cg2.gain.setTargetAtTime(
        0,
        start + 0.04,
        speechTau * profile.chiffDecay * (1 + (1 - pressure) * 0.35),
      );
      src.connect(bp).connect(cg).connect(this.bus);
      src.connect(bp2).connect(cg2).connect(this.bus);
      src.start(start, this.eng.rng() * 0.5);
      src.stop(start + Math.max(0.75, speechTau * profile.chiffDecay * 7));
      src.onended = () => {
        src.disconnect();
        bp.disconnect();
        bp2.disconnect();
        cg.disconnect();
        cg2.disconnect();
      };
    }
  }

  /**
   * Disconnect a finished voice from the audio graph: every per-voice
   * node (partial gains, bands, formant, pan, shaper, master) plus the
   * shared-bellows taps. Oscillators themselves are single-use and are
   * collected once ended and unreferenced; the next note builds fresh
   * ones — that create/destroy cycle is the WebAudio idiom, and it is
   * what keeps idle voices at exactly zero render cost.
   */
  teardownVoice(rec: VoiceRec): void {
    // Detach this voice's taps from the shared bellows LFO —
    // disconnecting the tap gains alone would leave the shared
    // oscillator connected to dead nodes forever (a slow leak).
    for (const tap of rec.bellowsTaps) {
      try {
        this.bellows.disconnect(tap);
      } catch {
        /* already disconnected */
      }
    }
    for (const n of rec.nodes) n.disconnect();
  }

  shutdown(when: number): void {
    for (const osc of [
      this.lfo,
      this.bellows,
      this.rotorOsc,
      this.windLfo,
      this.windSrc,
    ]) {
      try {
        osc?.stop(when);
      } catch {
        /* already stopped */
      }
    }
  }

  override dispose(): void {
    const now = this.eng.ctx?.currentTime ?? 0;
    // Free every sounding voice immediately: a removed organ must not
    // keep rendering its release tails into a disconnected output for
    // up to ~20 s (release 17). Output disconnect (super.dispose) makes
    // the quick stop inaudible; `released` keeps the pending onended
    // handlers from double-counting afterwards.
    for (const rec of this.voices) {
      rec.released = true;
      for (const osc of rec.oscillators) {
        try {
          osc.stop(now + 0.05);
        } catch {
          /* already stopped */
        }
      }
      this.teardownVoice(rec);
    }
    this.voices = [];
    this.active = 0;
    this.oscLoad = 0;
    this.windDemandUnits = 0;
    this.windPressure = 1;
    this.windLastT = now;
    this.shutdown(now);
    super.dispose();
  }
}
