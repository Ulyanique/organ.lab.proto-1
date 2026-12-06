import {
  generateMotif,
  mutateMotif,
  mutateRhythmCell,
  nearestChordTone,
  pickMelodyPosition,
  pickRhythmCell,
  rhythmAccent,
} from "../../core/music/melody";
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
  motifSteps: number[] = [];
  motifIdx = 0;
  motifAnchor = 4;
  lastPhrasePos = -1;
  rhythmCell: number[] = [];
  rhythmIdx = 0;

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

  /** Start a phrase: keep the motif (mutated) or generate a fresh one. */
  refreshMotif(chordDegree: number): void {
    if (this.motifSteps.length === 0 || this.eng.rng() < 0.45) {
      this.motifSteps = generateMotif(this.eng.rng, 5 + Math.floor(this.eng.rng() * 4));
    } else {
      this.motifSteps = mutateMotif(this.motifSteps, this.eng.rng);
    }
    this.motifAnchor = nearestChordTone(this.pos, chordDegree);
    this.motifIdx = 0;
    // The rhythmic figure develops with the phrase: fresh or mutated.
    if (this.rhythmCell.length === 0 || this.eng.rng() < 0.45) {
      this.rhythmCell = pickRhythmCell(this.eng.rng);
    } else {
      this.rhythmCell = mutateRhythmCell(this.rhythmCell, this.eng.rng);
    }
    this.rhythmIdx = 0;
  }

  /** Next position: follow the motif with probability = `motif` param. */
  pickWithMotif(chordDegree: number): number {
    const motif = num(this.params, "motif");
    if (motif > 0 && this.motifIdx < this.motifSteps.length && this.eng.rng() < motif) {
      this.pos = this.motifAnchor + (this.motifSteps[this.motifIdx] ?? 0);
      this.motifIdx++;
      return this.pos;
    }
    if (this.motifIdx < this.motifSteps.length) this.motifIdx++;
    return this.pick(chordDegree);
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
      // Cadence breath: when the chord phrase wraps (7→0), end the
      // melodic phrase too and start a fresh (or mutated) motif.
      let breath = false;
      if (this.lastPhrasePos >= 0 && sc.phrasePos < this.lastPhrasePos) {
        breath = true;
        this.refreshMotif(sc.chordDeg);
      }
      this.lastPhrasePos = sc.phrasePos;
      // Rhythmic cell slot for this note: regenerate when exhausted.
      if (this.rhythmCell.length === 0) this.rhythmCell = pickRhythmCell(this.eng.rng);
      if (this.rhythmIdx >= this.rhythmCell.length) {
        this.rhythmCell =
          this.eng.rng() < 0.5
            ? mutateRhythmCell(this.rhythmCell, this.eng.rng)
            : pickRhythmCell(this.eng.rng);
        this.rhythmIdx = 0;
      }
      const slot = this.rhythmIdx;
      const rhythmAmt = num(p, "rhythm");
      if (this.eng.rng() >= num(p, "rest")) {
        if (this.motifSteps.length === 0) this.refreshMotif(sc.chordDeg);
        const pos = this.pickWithMotif(sc.chordDeg);
        const midi = sc.midi(pos + 7 * num(p, "octave"));
        // Downbeat accent, deepened by rhythm amount and the shared arc.
        const accent = 1 + (rhythmAccent(slot) - 1) * rhythmAmt * sc.intensity;
        this.eng.emit(
          this.node.id,
          {
            midi,
            dur: pace * num(p, "hold") * rnd(this.eng.rng, 0.8, 1.4),
            vel:
              num(p, "level") *
              rnd(this.eng.rng, 0.7, 1.2) *
              (0.6 + 0.6 * sc.intensity) *
              accent,
          },
          t,
        );
        this.eng.notify(this.node.id, noteName(midi), t);
      }
      const density = 1.2 - 0.55 * sc.intensity;
      let gap: number;
      if (rhythmAmt > 0) {
        const cellVal = this.rhythmCell[slot] ?? 1;
        gap =
          pace *
          (1 + (cellVal - 1) * rhythmAmt) *
          rnd(this.eng.rng, 0.92, 1.08) *
          density;
      } else {
        gap = pace * rnd(this.eng.rng, 0.55, 1.45) * density;
      }
      this.rhythmIdx++;
      if (breath) gap += pace * rnd(this.eng.rng, 1.5, 3.5);
      if (this.count % this.phrase === 0) {
        gap += pace * rnd(this.eng.rng, 1.5, 4);
        this.phrase = 4 + Math.floor(this.eng.rng() * 6);
        this.refreshMotif(sc.chordDeg);
      }
      this.next = t + gap;
    }
  }
}
