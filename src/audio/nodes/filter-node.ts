import type { GNode, Params } from "../../core/graph/types";
import type { EnginePort } from "../types";
import { BaseRuntimeNode, num } from "./base";

/** ФИЛЬТР — low-pass filter with slow LFO sweep over the detune parameter. */
export class FilterRuntimeNode extends BaseRuntimeNode {
  filt: BiquadFilterNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;

  constructor(eng: EnginePort, node: GNode) {
    super(eng, node);
    const c = this.ctx;
    this.filt = c.createBiquadFilter();
    this.filt.type = "lowpass";
    this.lfo = c.createOscillator();
    this.lfoGain = c.createGain();
    this.lfo.connect(this.lfoGain).connect(this.filt.detune);
    this.lfo.start();
    this.audioIn = this.filt;
    this.audioOut = this.filt;
    this.update(node.params);
  }

  update(params: Params): void {
    const t = this.ctx.currentTime;
    this.filt.frequency.setTargetAtTime(num(params, "cutoff"), t, 0.05);
    this.filt.Q.setTargetAtTime(num(params, "q"), t, 0.05);
    this.lfoGain.gain.setTargetAtTime(num(params, "sweep") * 600, t, 0.05);
    this.lfo.frequency.setTargetAtTime(num(params, "rate"), t, 0.05);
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
