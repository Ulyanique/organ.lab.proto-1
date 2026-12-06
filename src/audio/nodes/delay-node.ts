import type { GNode, Params } from "../../core/graph/types";
import type { EnginePort } from "../types";
import { BaseRuntimeNode, num } from "./base";

/** ЭХО — tempo delay with filtered feedback loop and dry/wet mix. */
export class DelayRuntimeNode extends BaseRuntimeNode {
  inp: GainNode;
  out: GainNode;
  dry: GainNode;
  wet: GainNode;
  delay: DelayNode;
  feedback: GainNode;
  tone: BiquadFilterNode;

  constructor(eng: EnginePort, node: GNode) {
    super(eng, node);
    const c = this.ctx;
    this.inp = c.createGain();
    this.out = c.createGain();
    this.dry = c.createGain();
    this.wet = c.createGain();
    this.delay = c.createDelay(4);
    this.feedback = c.createGain();
    this.tone = c.createBiquadFilter();
    this.tone.type = "lowpass";
    this.inp.connect(this.dry).connect(this.out);
    this.inp.connect(this.delay);
    this.delay.connect(this.tone);
    this.tone.connect(this.feedback).connect(this.delay);
    this.tone.connect(this.wet).connect(this.out);
    this.audioIn = this.inp;
    this.audioOut = this.out;
    this.update(node.params);
  }

  update(params: Params): void {
    const t = this.ctx.currentTime;
    const mix = num(params, "mix");
    this.delay.delayTime.setTargetAtTime(num(params, "time"), t, 0.3);
    this.feedback.gain.setTargetAtTime(num(params, "feedback"), t, 0.05);
    this.tone.frequency.setTargetAtTime(num(params, "tone"), t, 0.05);
    this.wet.gain.setTargetAtTime(mix, t, 0.05);
    this.dry.gain.setTargetAtTime(1 - mix * 0.4, t, 0.05);
  }
}
