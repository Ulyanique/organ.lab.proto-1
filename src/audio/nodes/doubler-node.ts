import { noteName } from "../../core/music/theory";
import type { GNode, Params } from "../../core/graph/types";
import type { EnginePort, NoteEv } from "../types";
import { BaseRuntimeNode, num } from "./base";

/**
 * ДУБЛЁР — passes every note through and, with probability `chance`,
 * echoes it transposed by `interval` after `lag` seconds.
 */
export class DoublerRuntimeNode extends BaseRuntimeNode {
  params: Params = {};

  constructor(eng: EnginePort, node: GNode) {
    super(eng, node);
    this.update(node.params);
  }

  update(params: Params): void {
    this.params = params;
  }

  receive(ev: NoteEv, t: number): void {
    this.eng.emit(this.node.id, ev, t);
    if (this.eng.rng() >= num(this.params, "chance")) return;
    const midi = ev.midi + num(this.params, "interval");
    const lag = num(this.params, "lag");
    this.eng.emit(
      this.node.id,
      { midi, dur: ev.dur, vel: ev.vel * num(this.params, "level") },
      t + lag,
    );
    this.eng.notify(this.node.id, noteName(midi), t + lag);
  }
}
