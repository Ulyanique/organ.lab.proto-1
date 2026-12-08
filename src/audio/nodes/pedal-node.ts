import { movementVelocity } from "../../core/music/movement";
import { noteName } from "../../core/music/theory";
import { rnd } from "../../lib/rng";
import type { GNode, Params } from "../../core/graph/types";
import type { EnginePort } from "../types";
import { BaseRuntimeNode, num } from "./base";

/** ПЕДАЛЬ — long tonic/fifth drone notes, optionally following the chord. */
export class PedalRuntimeNode extends BaseRuntimeNode {
  params: Params = {};
  next: number;

  constructor(eng: EnginePort, node: GNode) {
    super(eng, node);
    this.next = this.ctx.currentTime + 0.4;
    this.update(node.params);
  }

  update(params: Params): void {
    this.params = params;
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
      // Sections breathe through the pedal too: longer and softer in
      // the calm, a little shorter and firmer at the climax.
      const len =
        num(p, "length") *
        (sc.section === "calm" ? 1.3 : sc.section === "climax" ? 0.9 : 1);
      const deg = this.eng.rng() < num(p, "follow") ? (sc.harmonyAt(t)?.degree ?? 0) : 0;
      const degs =
        p.tone === "root" ? [deg] : p.tone === "fifth" ? [deg + 4] : [deg, deg + 4];
      const notes = degs.map((d) => sc.midi(d) + 12);
      notes.forEach((midi, i) =>
        this.eng.emit(
          this.node.id,
          {
            midi,
            dur: len * 1.3 + 1,
            vel:
              num(p, "level") *
              rnd(this.eng.rng, 0.85, 1.1) *
              (0.75 + 0.4 * sc.intensity) *
              movementVelocity(sc.section),
          },
          t + i * rnd(this.eng.rng, 0.5, 2),
        ),
      );
      this.eng.notify(this.node.id, notes.map(noteName).join(" "), t);
      this.next = t + len;
    }
  }
}
