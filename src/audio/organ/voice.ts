import type { Params } from "../../core/graph/types";
import type { Rng } from "../../lib/rng";
import type { NoteEv } from "../types";
import { num } from "../nodes/base";
import type { Partial } from "./pipe-partials";
import { FORMANT_HZ, PEDAL_MAX_MIDI, rankPanValue } from "./registrations";
import {
  FORTE_SHAPER_MIN_VEL,
  RELEASE_TAIL_TAU,
  TERMINAL_FADE_S,
  type QualityPreset,
} from "./quality";
import {
  airDamping,
  pipeJitterCents,
  pipeSpeechTauS,
  pipeSpeechScoopCents,
  partialOnsetS,
  transientOvershoot,
  windPressureSagCents,
  releaseTauS,
  forteDrive,
  forteCurve,
} from "./voice-model";

/** Build and schedule one voice; lifecycle and budget remain owned by the organ. */
export interface VoiceInput {
  c: AudioContext;
  p: Params;
  rng: Rng;
  bus: GainNode;
  bellows: OscillatorNode;
  ev: NoteEv;
  start: number;
  atk: number;
  rel: number;
  pressure: number;
  f0: number;
  pedal: number;
  q: QualityPreset;
  partials: Partial[];
  copySet: Set<number>;
  windDemand: number;
}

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

const VOICE_AMP = 0.25;

export function createVoice({
  c,
  p,
  rng,
  bus,
  bellows,
  ev,
  start,
  atk,
  rel,
  pressure,
  f0,
  pedal,
  q,
  partials,
  copySet,
  windDemand,
}: VoiceInput): VoiceRec {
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
  formant.frequency.value = (FORMANT_HZ[p.reg as string] ?? 700) * (0.95 + rng() * 0.1);
  formant.Q.value = 1.1;
  formant.gain.value = num(p, "body") * 5;
  voicePan.connect(formant);
  // Per-voice master gain: the single point a voice can be faded by
  // (voice stealing) without touching any partial envelope.
  const voiceGain = c.createGain();
  formant.connect(voiceGain);
  voiceGain.connect(bus);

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
  fastLfo.frequency.value = 3.8 + rng() * 2.7;
  const fastDepthHigh = c.createGain();
  fastDepthHigh.gain.value = 0.025;
  bellows.connect(slowDepthLow);
  slowDepthLow.connect(bandLow.gain);
  bellows.connect(slowDepthHigh);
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
    const jitter = pipeJitterCents(partial.ratio, rng());
    const startAt = start + rng() * 0.0025;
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
  return rec;
}
