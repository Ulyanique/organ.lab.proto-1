import { midiToFrequency } from "../../core/music/theory";
import { rnd } from "../../lib/rng";
import type { GNode, Params } from "../../core/graph/types";
import type { EnginePort, NoteEv } from "../types";
import { BaseRuntimeNode, num } from "./base";

/**
 * Drawbar registrations: 16′, 8′, 5⅓′, 4′, 2⅔′, 2′, 1⅗′, 1′ levels (0–8).
 * Converted to a `PeriodicWave` per register (cached per node instance).
 */
export const REGISTRATIONS: Record<string, readonly number[]> = {
  principal: [0, 8, 0, 6, 0, 4, 0, 2],
  diapason: [6, 8, 2, 5, 0, 2, 0, 0],
  bourdon: [8, 5, 0, 1, 0, 0, 0, 0],
  flute: [2, 8, 0, 3, 0, 1, 0, 0],
  reed: [4, 8, 6, 8, 6, 7, 5, 4],
  plenum: [8, 8, 5, 7, 4, 6, 3, 4],
};

/** Harmonic numbers for the eight drawbars. */
export const DRAWBAR_HARMONICS = [1, 2, 3, 4, 6, 8, 10, 16] as const;

/** Hard cap on simultaneously sounding voices per organ node. */
export const MAX_VOICES = 36;

const TREMOLO_RATE_HZ = 4.6;

/**
 * ОРГАН — additive organ voice: two slightly detuned oscillators per note
 * through a low-pass filter with tremolo, plus optional chiff (breath) noise.
 */
export class OrganRuntimeNode extends BaseRuntimeNode {
  params: Params = {};
  bus: GainNode;
  filt: BiquadFilterNode;
  trem: GainNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
  out: GainNode;
  waves = new Map<string, PeriodicWave>();
  active = 0;

  constructor(eng: EnginePort, node: GNode) {
    super(eng, node);
    const c = this.ctx;
    this.bus = c.createGain();
    this.filt = c.createBiquadFilter();
    this.filt.type = "lowpass";
    this.filt.Q.value = 0.5;
    this.trem = c.createGain();
    this.lfo = c.createOscillator();
    this.lfo.frequency.value = TREMOLO_RATE_HZ;
    this.lfoGain = c.createGain();
    this.out = c.createGain();
    this.bus.connect(this.filt).connect(this.trem).connect(this.out);
    this.lfo.connect(this.lfoGain).connect(this.trem.gain);
    this.lfo.start();
    this.audioOut = this.out;
    this.update(node.params);
  }

  /** Periodic wave for a registration, built lazily and cached. */
  wave(reg: string): PeriodicWave {
    let wave = this.waves.get(reg);
    if (!wave) {
      const bars = REGISTRATIONS[reg] ?? REGISTRATIONS.diapason ?? [];
      const real = new Float32Array(18);
      const imag = new Float32Array(18);
      bars.forEach((level, i) => {
        const harmonic = DRAWBAR_HARMONICS[i] ?? 1;
        imag[harmonic] = level / 8;
      });
      wave = this.ctx.createPeriodicWave(real, imag);
      this.waves.set(reg, wave);
    }
    return wave;
  }

  update(params: Params): void {
    this.params = params;
    const t = this.ctx.currentTime;
    this.filt.frequency.setTargetAtTime(num(params, "bright"), t, 0.05);
    const depth = num(params, "trem") * 0.3;
    this.trem.gain.setTargetAtTime(1 - depth, t, 0.05);
    this.lfoGain.gain.setTargetAtTime(depth, t, 0.05);
    this.out.gain.setTargetAtTime(num(params, "level"), t, 0.05);
  }

  receive(ev: NoteEv, t: number): void {
    if (this.active >= MAX_VOICES) return;
    const c = this.ctx;
    const p = this.params;
    const frequency = midiToFrequency(ev.midi) / 2; // 16′ footage base
    const wave = this.wave(p.reg as string);
    const atk = Math.max(0.02, num(p, "attack"));
    const rel = Math.max(0.1, num(p, "release"));
    const amp = 0.17 * ev.vel;
    const end = t + Math.max(ev.dur, atk + 0.1);

    const gain = c.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(amp, t + atk);
    gain.gain.setValueAtTime(amp, end);
    gain.gain.setTargetAtTime(0, end, rel / 4);
    gain.connect(this.bus);

    const stopAt = end + rel * 1.6 + 0.2;
    const makeOscillator = (detune: number, oscGain: number): OscillatorNode => {
      const osc = c.createOscillator();
      osc.setPeriodicWave(wave);
      osc.frequency.value = frequency;
      osc.detune.value = detune;
      const og = c.createGain();
      og.gain.value = oscGain;
      osc.connect(og).connect(gain);
      osc.start(t);
      osc.stop(stopAt);
      return osc;
    };
    const primary = makeOscillator(rnd(this.eng.rng, -2, 2), 1);
    makeOscillator(rnd(this.eng.rng, 3, 7), 0.55);

    this.active++;
    primary.onended = () => {
      this.active--;
      gain.disconnect();
    };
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
    try {
      this.lfo.stop(when);
    } catch {
      /* already stopped */
    }
  }

  override dispose(): void {
    this.shutdown(this.eng.ctx?.currentTime ?? 0);
    super.dispose();
  }
}
