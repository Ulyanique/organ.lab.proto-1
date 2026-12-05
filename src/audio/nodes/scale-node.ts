import {
  DEFAULT_SCALE_KEY,
  PITCHES,
  SCALES,
  scaleDegreeToMidi,
  type ScaleDef,
} from "../../core/music/theory";
import { positiveModulo } from "../../lib/math";
import { rnd } from "../../lib/rng";
import type { GNode, Params } from "../../core/graph/types";
import type { EnginePort, ScaleLike } from "../types";
import { BaseRuntimeNode, num } from "./base";

const DRIFT_MOVES = [7, 5, 11, 1, 10] as const;

/**
 * ГАММА — holds the current tonic/mode and occasionally drifts to a new
 * tonic (weighted random walk, returning to the root with 45% probability).
 */
export class ScaleRuntimeNode extends BaseRuntimeNode implements ScaleLike {
  basePc = 0;
  shift = 0;
  iv: readonly number[] = SCALES[DEFAULT_SCALE_KEY]?.iv ?? [];
  modeKey: string = DEFAULT_SCALE_KEY;
  chordDeg = 0;
  drift = 0;
  nextDrift: number;

  constructor(eng: EnginePort, node: GNode) {
    super(eng, node);
    this.nextDrift = this.ctx.currentTime + rnd(this.eng.rng, 25, 50);
    this.update(node.params);
  }

  /** Effective pitch class, including the drift shift. */
  get pc(): number {
    return positiveModulo(this.basePc + this.shift, 12);
  }

  midi(degree: number): number {
    return scaleDegreeToMidi(this.pc, this.iv, degree);
  }

  label(): string {
    const scale: ScaleDef = SCALES[this.modeKey] ??
      SCALES[DEFAULT_SCALE_KEY] ?? { label: "", iv: [] };
    return `${PITCHES[this.pc] ?? "C"} ${scale.label}`;
  }

  update(params: Params): void {
    const root = num(params, "root");
    if (root !== this.basePc) {
      this.basePc = root;
      this.shift = 0;
    }
    const mode = params.mode as string;
    this.modeKey = SCALES[mode] ? mode : DEFAULT_SCALE_KEY;
    this.iv = SCALES[this.modeKey]?.iv ?? [];
    this.drift = num(params, "drift");
    this.eng.notify(this.node.id, this.label(), this.ctx.currentTime);
  }

  tick(): void {
    const now = this.ctx.currentTime;
    if (now < this.nextDrift) return;
    this.nextDrift = now + rnd(this.eng.rng, 30, 70);
    if (this.eng.rng() >= this.drift) return;
    if (this.shift !== 0 && this.eng.rng() < 0.45) {
      this.shift = 0;
    } else {
      const move = DRIFT_MOVES[Math.floor(this.eng.rng() * DRIFT_MOVES.length)] ?? 7;
      this.shift = (this.shift + move) % 12;
    }
    this.eng.notify(this.node.id, this.label(), now + 0.1);
  }
}
