import { midiToFrequency } from "../../core/music/theory";
import { pipeSpeechProfile } from "./pipe-speech-profile";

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
