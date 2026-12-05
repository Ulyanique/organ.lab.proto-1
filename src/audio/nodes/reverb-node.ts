import type { GNode, Params } from "../../core/graph/types";
import type { EnginePort } from "../types";
import { BaseRuntimeNode, num } from "./base";

/** Debounce window for regenerating the impulse response while dragging. */
const IR_REGEN_DELAY_MS = 250;

/**
 * РЕВЕРБ — convolution reverb with a generated, damped noise impulse.
 * The impulse is regenerated (debounced) when decay/damping change.
 */
export class ReverbRuntimeNode extends BaseRuntimeNode {
  inp: GainNode;
  out: GainNode;
  dry: GainNode;
  wet: GainNode;
  convolver: ConvolverNode;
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
    this.inp.connect(this.dry).connect(this.out);
    this.inp.connect(this.convolver).connect(this.wet).connect(this.out);
    this.audioIn = this.inp;
    this.audioOut = this.out;
    this.makeImpulseResponse(num(node.params, "decay"), num(node.params, "damp"));
    this.update(node.params);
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
    const t = this.ctx.currentTime;
    const mix = num(params, "mix");
    this.wet.gain.setTargetAtTime(mix * 1.4, t, 0.05);
    this.dry.gain.setTargetAtTime(1 - mix * 0.5, t, 0.05);
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (this.eng.ctx === this.ctx) {
        this.makeImpulseResponse(num(params, "decay"), num(params, "damp"));
      }
    }, IR_REGEN_DELAY_MS);
  }

  override dispose(): void {
    window.clearTimeout(this.timer);
    super.dispose();
  }
}
