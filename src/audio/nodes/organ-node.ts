import { midiToFrequency } from "../../core/music/theory";
import type { GNode, Params } from "../../core/graph/types";
import type { EnginePort, NoteEv } from "../types";
import { buildPartials } from "../organ/pipe-partials";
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
};

/** Hard cap on simultaneously sounding voices per organ node. */
export const MAX_VOICES = 36;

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
 * ОРГАН — additive pipe voice. Each drawn rank is one oscillator per
 * partial (peak-normalized, so drawbar levels stay comparable), through a
 * case-resonance body, a tremulant, and a continuous wind supply. Strong
 * partials get a fixed-detune celeste copy (stable beating, unlike the old
 * per-note random detune), plus optional chiff (breath) noise per note.
 */
export class OrganRuntimeNode extends BaseRuntimeNode {
  params: Params = {};
  bus: GainNode;
  filt: BiquadFilterNode;
  bodyPeak: BiquadFilterNode;
  bodyShelf: BiquadFilterNode;
  trem: GainNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
  out: GainNode;
  windSrc?: AudioBufferSourceNode;
  windFilt?: BiquadFilterNode;
  windGain?: GainNode;
  windLfo?: OscillatorNode;
  windLfoGain?: GainNode;
  active = 0;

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
      .connect(this.trem)
      .connect(this.out);
    this.lfo.connect(this.lfoGain).connect(this.trem.gain);
    this.lfo.start();
    this.audioOut = this.out;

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
    if (this.windGain && this.windLfoGain) {
      const wind = num(params, "wind");
      this.windGain.gain.setTargetAtTime(wind * WIND_GAIN, t, 0.1);
      this.windLfoGain.gain.setTargetAtTime(wind * WIND_GAIN * 0.35, t, 0.1);
    }
  }

  receive(ev: NoteEv, t: number): void {
    if (this.active >= MAX_VOICES) return;
    const c = this.ctx;
    const p = this.params;
    const levels = REGISTRATIONS[p.reg as string] ?? REGISTRATIONS.diapason ?? [];
    const partials = buildPartials(levels, num(p, "tilt"));
    if (partials.length === 0) return;

    const f0 = midiToFrequency(ev.midi); // 8′ fundamental
    const atk = Math.max(0.02, num(p, "attack"));
    const rel = Math.max(0.1, num(p, "release"));
    const amp = VOICE_AMP * ev.vel;
    const end = t + Math.max(ev.dur, atk + 0.1);
    const stopAt = end + rel * 1.6 + 0.2;

    // Celeste: a second, fixed-detune copy of each strong partial. The
    // detune is the same for every note, so beating is coherent (rate
    // scales with pitch, like a real celeste rank) instead of random.
    const chorus = num(p, "chorus");
    const copyGain = chorus * 0.55;
    const copyDetune = 3 + chorus * 5; // cents

    const partialGains: GainNode[] = [];
    const oscillators: OscillatorNode[] = [];
    for (const partial of partials) {
      const pg = c.createGain();
      // Upper partials bloom a touch later than the fundamental.
      const atkI = atk * (1 + 0.15 * Math.log2(partial.ratio));
      const peak = amp * partial.gain;
      pg.gain.setValueAtTime(0, t);
      pg.gain.linearRampToValueAtTime(peak, t + atkI);
      pg.gain.setValueAtTime(peak, end);
      pg.gain.setTargetAtTime(0, end, rel / 4);
      pg.connect(this.bus);
      partialGains.push(pg);

      const osc = c.createOscillator();
      osc.frequency.value = f0 * partial.ratio;
      osc.connect(pg);
      osc.start(t);
      osc.stop(stopAt);
      oscillators.push(osc);

      if (copyGain > 0.01 && partial.gain >= CHORUS_MIN_GAIN) {
        const cg = c.createGain();
        cg.gain.value = copyGain;
        const copy = c.createOscillator();
        copy.frequency.value = f0 * partial.ratio;
        copy.detune.value = copyDetune;
        copy.connect(cg).connect(pg);
        copy.start(t);
        copy.stop(stopAt);
        oscillators.push(copy);
      }
    }

    this.active++;
    let remaining = oscillators.length;
    for (const osc of oscillators) {
      osc.onended = () => {
        remaining--;
        if (remaining === 0) {
          this.active--;
          for (const pg of partialGains) pg.disconnect();
        }
      };
    }
    this.eng.notify(this.node.id, `ГОЛОСОВ ${this.active}`, t);

    const chiff = num(p, "chiff");
    const noise = this.eng.noise;
    if (chiff > 0.02 && noise) {
      const src = c.createBufferSource();
      src.buffer = noise;
      const bp = c.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = Math.min(9000, midiToFrequency(ev.midi) * 2);
      bp.Q.value = 3;
      const cg = c.createGain();
      cg.gain.setValueAtTime(0, t);
      cg.gain.linearRampToValueAtTime(chiff * 0.35 * ev.vel, t + Math.min(0.03, atk));
      cg.gain.setTargetAtTime(0, t + 0.03, 0.08);
      src.connect(bp).connect(cg).connect(this.bus);
      src.start(t, this.eng.rng() * 0.5);
      src.stop(t + 0.7);
      src.onended = () => cg.disconnect();
    }
  }

  shutdown(when: number): void {
    for (const osc of [this.lfo, this.windLfo, this.windSrc]) {
      try {
        osc?.stop(when);
      } catch {
        /* already stopped */
      }
    }
  }

  override dispose(): void {
    this.shutdown(this.eng.ctx?.currentTime ?? 0);
    super.dispose();
  }
}
