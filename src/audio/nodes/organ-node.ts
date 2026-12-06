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

/** Hard cap on simultaneously sounding voices per organ node. */
export const MAX_VOICES = 30;

/**
 * Oscillator budget per organ node (release 12 budget audit, tightened
 * in release 15): a tutti voice costs ~22 oscillators; without a budget,
 * dense passages plus long release tails exceed a realtime quantum on
 * modest hardware and the result is dropouts — clicks. Overflowing
 * voices are stolen with a fade (release 13), never cut mid-flight.
 * The factory patch peaks far below this (~250 measured); the cap binds
 * only extreme user patches, where it trades a little density for a
 * click-free render thread.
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

  /** Wind noise follows the wind param and how many pipes are open. */
  updateWind(): void {
    if (!this.windGain || !this.windLfoGain) return;
    const t = this.ctx.currentTime;
    const base = num(this.params, "wind") * WIND_GAIN * windDemandFactor(this.active);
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
    const f0 = midiToFrequency(ev.midi); // 8′ fundamental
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
    // Over a cap: steal the oldest voice (40 ms fade) instead of
    // refusing, up to a few times; refuse only when nothing can fade.
    let guard = 0;
    while (
      (this.active >= voiceCap || (this.active >= 4 && this.oscLoad + estOsc > q.osc)) &&
      guard++ < 4
    ) {
      if (!this.stealOldest(c.currentTime)) return;
    }
    if (this.active >= 4 && this.oscLoad + estOsc > q.osc) return;
    // Click hardening: the engine schedules 2.4 s ahead; if the main
    // thread stalls, t lands in the past and envelopes would start at
    // peak instantly — a click. Never start a voice in the past.
    const start = Math.max(t, c.currentTime + 0.01);
    const atk = velocityAttack(Math.max(0.02, num(p, "attack")), ev.vel);
    const rel = Math.max(0.1, num(p, "release"));
    const amp = VOICE_AMP * ev.vel;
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
    // Pressure sag from the pipes already open: pitch starts a few cents
    // flat and recovers as the bellows catch up (setTargetAtTime below).
    const sag = windSagCents(this.active);

    const voicePanValue =
      Math.max(-0.5, Math.min(0.5, ((ev.midi - 60) / 24) * 0.5)) * width;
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
      // Upper partials bloom a touch later than the fundamental.
      const atkI = atk * (1 + 0.15 * Math.log2(partial.ratio));
      const peak = amp * partial.gain * airDamping(f0 * partial.ratio);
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
      pg.gain.setValueAtTime(0, start);
      pg.gain.linearRampToValueAtTime(rampPeak, rampEnd);
      pg.gain.setValueAtTime(rampPeak, holdAt);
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
      // pipes slower; wind sag (release 6) adds on top of the scoop.
      const partialFreq = f0 * partial.ratio;
      const scoop = speechScoopCents(partialFreq);
      const tau = Math.max(speechTauS(partialFreq), sag > 0.5 ? 0.35 : 0);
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
          cg.gain.linearRampToValueAtTime(copyRampPeak, rampEnd);
          cg.gain.setValueAtTime(copyRampPeak, holdAt);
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
      const f0Hz = midiToFrequency(ev.midi);
      // Short chiff click at the edge tone…
      const bp = c.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = Math.min(9000, f0Hz * 2);
      bp.Q.value = 3;
      const cg = c.createGain();
      cg.gain.setValueAtTime(0, start);
      cg.gain.linearRampToValueAtTime(chiff * 0.35 * ev.vel, start + Math.min(0.03, atk));
      cg.gain.setTargetAtTime(0, start + 0.03, 0.08);
      // …and a longer breath that lasts as long as the pipe's speech
      // (big pipes breathe longer), lower and darker than the click.
      const bp2 = c.createBiquadFilter();
      bp2.type = "bandpass";
      bp2.frequency.value = Math.min(7000, f0Hz * 1.5);
      bp2.Q.value = 1.1;
      const cg2 = c.createGain();
      cg2.gain.setValueAtTime(0, start);
      cg2.gain.linearRampToValueAtTime(
        chiff * 0.16 * ev.vel,
        start + Math.min(0.05, atk),
      );
      cg2.gain.setTargetAtTime(0, start + 0.04, speechTauS(f0Hz) * 1.6);
      src.connect(bp).connect(cg).connect(this.bus);
      src.connect(bp2).connect(cg2).connect(this.bus);
      src.start(start, this.eng.rng() * 0.5);
      src.stop(start + Math.max(0.9, speechTauS(f0Hz) * 8));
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
    this.shutdown(now);
    super.dispose();
  }
}
