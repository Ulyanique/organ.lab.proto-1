import type { GNode, Params } from "../../core/graph/types";
import type { EnginePort } from "../types";
import { BaseRuntimeNode, num } from "./base";

/** ВЫХОД — final gain + compressor + analyser feeding the master bus. */
export class OutputRuntimeNode extends BaseRuntimeNode {
  gain: GainNode;
  comp: DynamicsCompressorNode;
  analyserNode: AnalyserNode;

  constructor(eng: EnginePort, node: GNode) {
    super(eng, node);
    const c = this.ctx;
    this.gain = c.createGain();
    this.comp = c.createDynamicsCompressor();
    this.comp.threshold.value = -20;
    this.comp.ratio.value = 3;
    this.comp.attack.value = 0.05;
    this.comp.release.value = 0.4;
    this.analyserNode = c.createAnalyser();
    this.analyserNode.fftSize = 2048;
    const master = eng.master;
    if (!master) throw new Error("Master bus is not available");
    this.gain.connect(this.comp).connect(this.analyserNode).connect(master);
    this.audioIn = this.gain;
    this.update(node.params);
  }

  update(params: Params): void {
    this.gain.gain.setTargetAtTime(num(params, "volume"), this.ctx.currentTime, 0.05);
  }

  override dispose(): void {
    try {
      this.analyserNode.disconnect();
    } catch {
      /* already disconnected */
    }
    super.dispose();
  }
}
