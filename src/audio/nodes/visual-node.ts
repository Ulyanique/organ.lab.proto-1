import type { GNode, Params } from "../../core/graph/types";
import type { EnginePort } from "../types";
import { BaseRuntimeNode, num } from "./base";

/**
 * Visual nodes (СПЕКТР / СПЕКТРОГРАММА / ВОЛНА / УРОВЕНЬ / ФАЗА) — an
 * analyser tap on a pass-through audio path. They make no sound of their
 * own and add no processing: input → analyser (for the canvas) and
 * input → output, so they can sit anywhere in an audio chain. The
 * drawing lives in the UI (`VisualCanvas`); this class only owns the
 * `AnalyserNode`s. Level/phase additionally split the stereo channels:
 * correlation is meaningless after a mono downmix. Their analysers use
 * a smaller FFT — 1024 samples is enough for meters and a vectorscope,
 * and cheaper than the spectral views.
 */
export class VisualRuntimeNode extends BaseRuntimeNode {
  params: Params = {};
  inp: GainNode;
  out: GainNode;
  analyserNode: AnalyserNode;
  analyserPair?: [AnalyserNode, AnalyserNode];
  splitter?: ChannelSplitterNode;

  constructor(eng: EnginePort, node: GNode) {
    super(eng, node);
    const c = this.ctx;
    this.inp = c.createGain();
    this.out = c.createGain();
    this.analyserNode = c.createAnalyser();
    this.analyserNode.fftSize = 2048;
    this.inp.connect(this.analyserNode);
    this.inp.connect(this.out);
    if (node.type === "level" || node.type === "phase") {
      const left = c.createAnalyser();
      const right = c.createAnalyser();
      left.fftSize = 1024;
      right.fftSize = 1024;
      left.smoothingTimeConstant = 0;
      right.smoothingTimeConstant = 0;
      this.splitter = c.createChannelSplitter(2);
      this.inp.connect(this.splitter);
      this.splitter.connect(left, 0);
      this.splitter.connect(right, 1);
      this.analyserPair = [left, right];
    }
    this.audioIn = this.inp;
    this.audioOut = this.out;
    this.update(node.params);
  }

  update(params: Params): void {
    this.params = params;
    // Spectrum smoothing is user-facing; the spectrogram wants a fixed
    // short smoothing (columns must react), the waveform none.
    const raw =
      this.node.type === "spectrum"
        ? num(params, "smoothing")
        : this.node.type === "spectrogram"
          ? 0.4
          : 0;
    this.analyserNode.smoothingTimeConstant = Number.isFinite(raw)
      ? Math.min(0.95, Math.max(0, raw))
      : 0;
  }

  override dispose(): void {
    try {
      this.analyserNode.disconnect();
      this.analyserPair?.[0].disconnect();
      this.analyserPair?.[1].disconnect();
      this.splitter?.disconnect();
    } catch {
      /* already disconnected */
    }
    super.dispose();
  }
}
