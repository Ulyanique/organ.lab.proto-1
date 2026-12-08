import type { GNode, Params } from "../../core/graph/types";
import type { EnginePort } from "../types";
import { BaseRuntimeNode, num } from "./base";

/** Debounce window for regenerating the impulse response while dragging. */
const IR_REGEN_DELAY_MS = 250;

/** Feedback-delay lengths (s) of the lightweight hall network. */
const ALGO_DELAYS_S = [0.0297, 0.0371, 0.0411, 0.0437] as const;
const ALGO_TAPS = [0.32, 0.27, 0.23, 0.19] as const;

type ReverbMode = "conv" | "algo";

function modeOf(params: Params): ReverbMode {
  return params.mode === "algo" ? "algo" : "conv";
}

/**
 * РЕВЕРБ — two interchangeable wet paths behind one dry/wet mixer.
 *
 * `conv` (default) is the original convolution reverb with a generated,
 * damped noise impulse; it is the quality reference. `algo` ("ЛЁГКИЙ
 * ЗАЛ") is a four-line feedback-delay network with damping in each loop:
 * a different, lighter hall character at a small fraction of a
 * convolver's render cost. Only the selected branch is connected, so
 * the unused branch costs no render thread at all. The impulse is
 * regenerated (debounced) when decay/damping change in convolution mode.
 */
export class ReverbRuntimeNode extends BaseRuntimeNode {
  inp: GainNode;
  out: GainNode;
  dry: GainNode;
  wet: GainNode;
  convolver: ConvolverNode;
  convIn: GainNode;
  algoIn: GainNode;
  algoOut: GainNode;
  algoDelays: DelayNode[] = [];
  algoFeedback: GainNode[] = [];
  algoDamping: BiquadFilterNode[] = [];
  mode: ReverbMode;
  irKey = "";
  timer?: number;

  constructor(eng: EnginePort, node: GNode) {
    super(eng, node);
    const c = this.ctx;
    this.inp = c.createGain();
    this.out = c.createGain();
    this.dry = c.createGain();
    this.wet = c.createGain();
    this.convolver = c.createConvolver();
    this.convIn = c.createGain();
    this.algoIn = c.createGain();
    this.algoOut = c.createGain();
    this.inp.connect(this.dry).connect(this.out);
    this.convIn.connect(this.convolver).connect(this.wet);
    // Lightweight hall: parallel damped feedback delays, tapped and
    // summed. Incommensurate lengths keep metallic resonances sparse.
    ALGO_DELAYS_S.forEach((seconds, i) => {
      const delay = c.createDelay(0.1);
      delay.delayTime.value = seconds;
      const feedback = c.createGain();
      feedback.gain.value = 0.6;
      const damping = c.createBiquadFilter();
      damping.type = "lowpass";
      damping.frequency.value = 4200;
      const tap = c.createGain();
      tap.gain.value = ALGO_TAPS[i] ?? 0.2;
      this.algoIn.connect(delay);
      delay.connect(feedback).connect(damping).connect(delay);
      delay.connect(tap).connect(this.algoOut);
      this.algoDelays.push(delay);
      this.algoFeedback.push(feedback);
      this.algoDamping.push(damping);
    });
    // Rough loudness parity with the convolution branch: the four
    // decorrelated taps sum in power, not in amplitude.
    this.algoOut.gain.value = 1.4;
    this.algoOut.connect(this.wet);
    this.wet.connect(this.out);
    this.audioIn = this.inp;
    this.audioOut = this.out;
    this.mode = modeOf(node.params);
    this.connectMode();
    if (this.mode === "conv") {
      this.makeImpulseResponse(num(node.params, "decay"), num(node.params, "damp"));
    }
    this.update(node.params);
  }

  /** Connect exactly one wet branch; disconnect the other completely. */
  connectMode(): void {
    try {
      this.inp.disconnect(this.convIn);
    } catch {
      /* not connected */
    }
    try {
      this.inp.disconnect(this.algoIn);
    } catch {
      /* not connected */
    }
    try {
      this.convolver.disconnect(this.wet);
    } catch {
      /* not connected */
    }
    try {
      this.algoOut.disconnect(this.wet);
    } catch {
      /* not connected */
    }
    if (this.mode === "conv") {
      this.inp.connect(this.convIn);
      this.convolver.connect(this.wet);
    } else {
      this.inp.connect(this.algoIn);
      this.algoOut.connect(this.wet);
    }
  }

  makeImpulseResponse(decay: number, damp: number): void {
    const key = `${decay}|${damp}`;
    if (key === this.irKey) return;
    this.irKey = key;
    const c = this.ctx;
    const sr = c.sampleRate;
    const length = Math.max(1, Math.floor(sr * decay));
    const buffer = c.createBuffer(2, length, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let y = 0;
      for (let i = 0; i < length; i++) {
        const x = i / length;
        const env = Math.exp(-6.9 * x) * Math.min(1, i / (sr * 0.02));
        const a = Math.max(0.03, 1 - damp * (0.55 + 0.42 * x));
        y += a * (this.eng.rng() * 2 - 1 - y);
        data[i] = y * env;
      }
    }
    this.convolver.buffer = buffer;
  }

  update(params: Params): void {
    window.clearTimeout(this.timer);
    const context = this.ctx;
    const t = context.currentTime;
    const mix = num(params, "mix");
    this.wet.gain.setTargetAtTime(mix * 1.4, t, 0.05);
    this.dry.gain.setTargetAtTime(1 - mix * 0.5, t, 0.05);
    const nextMode = modeOf(params);
    if (nextMode !== this.mode) {
      this.mode = nextMode;
      this.connectMode();
    }
    const decay = num(params, "decay");
    const damp = num(params, "damp");
    if (this.mode === "algo") {
      // Longer ЗАТУХ. = more recirculation; ДЕМПФ. darkens every pass.
      const feedback = Math.min(0.86, 0.44 + decay * 0.026);
      const cutoff = 8200 - Math.min(1, Math.max(0, damp)) * 6600;
      for (const gain of this.algoFeedback) {
        gain.gain.setTargetAtTime(feedback, t, 0.05);
      }
      for (const filter of this.algoDamping) {
        filter.frequency.setTargetAtTime(cutoff, t, 0.05);
      }
      return;
    }
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (this.eng.ctx === context) {
        this.makeImpulseResponse(decay, damp);
      }
    }, IR_REGEN_DELAY_MS);
  }

  override dispose(): void {
    window.clearTimeout(this.timer);
    try {
      this.convolver.disconnect();
      this.algoOut.disconnect();
      for (const delay of this.algoDelays) delay.disconnect();
    } catch {
      /* already disconnected */
    }
    super.dispose();
  }
}
