import { pickMelodyPosition } from "../../core/music/melody";
import { noteName } from "../../core/music/theory";
import { rnd } from "../../lib/rng";
import type { GNode, Params } from "../../core/graph/types";
import type { EnginePort } from "../types";
import { BaseRuntimeNode, num } from "./base";

/** МЕЛОДИЯ — sparse generative melody that follows the current chord. */
export class MelodyRuntimeNode extends BaseRuntimeNode {
  params: Params = {};
  next: number;
  pos = 4;
  count = 0;
  phrase = 5;

  constructor(eng: EnginePort, node: GNode) {
    super(eng, node);
    this.next = this.ctx.currentTime + 5;
    this.update(node.params);
  }

  update(params: Params): void {
    this.params = params;
  }

  pick(chordDegree: number): number {
    this.pos = pickMelodyPosition({
      position: this.pos,
      range: num(this.params, "range"),
      chordDegree,
      rng: this.eng.rng,
    });
    return this.pos;
  }

  tick(until: number): void {
    const sc = this.eng.scaleFor(this.node.id);
    const now = this.ctx.currentTime;
    if (!sc) {
      this.next = Math.max(this.next, now + 0.2);
      return;
    }
    if (this.next < now) this.next = now + 0.1;
    while (this.next < until) {
      const t = this.next;
      const p = this.params;
      const pace = num(p, "pace");
      this.count++;
      if (this.eng.rng() >= num(p, "rest")) {
        const pos = this.pick(sc.chordDeg);
        const midi = sc.midi(pos + 7 * num(p, "octave"));
        this.eng.emit(
          this.node.id,
          {
            midi,
            dur: pace * num(p, "hold") * rnd(this.eng.rng, 0.8, 1.4),
            vel: num(p, "level") * rnd(this.eng.rng, 0.7, 1.2),
          },
          t,
        );
        this.eng.notify(this.node.id, noteName(midi), t);
      }
      let gap = pace * rnd(this.eng.rng, 0.55, 1.45);
      if (this.count % this.phrase === 0) {
        gap += pace * rnd(this.eng.rng, 1.5, 4);
        this.phrase = 4 + Math.floor(this.eng.rng() * 6);
      }
      this.next = t + gap;
    }
  }
}
