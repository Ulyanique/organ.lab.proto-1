import {
  leadVoicing,
  nextChordInForm,
  PHRASE_LENGTH,
  ROMAN_NUMERALS,
} from "../../core/music/chords";
import { movementVelocity } from "../../core/music/movement";
import { pitchClassName } from "../../core/music/theory";
import { rnd } from "../../lib/rng";
import type { GNode, Params } from "../../core/graph/types";
import type { HarmonyVoice } from "../harmony-timeline";
import type { EnginePort } from "../types";
import { BaseRuntimeNode, num } from "./base";

/** АККОРДЫ — walks a Markov chord progression and emits chord tones. */
export class ChordsRuntimeNode extends BaseRuntimeNode {
  params: Params = {};
  next: number;
  deg = 0;
  first = true;
  phrasePos = 0;
  prevDegrees: number[] = [];

  constructor(eng: EnginePort, node: GNode) {
    super(eng, node);
    this.next = this.ctx.currentTime + 0.6;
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
      const pos = this.phrasePos;
      // Movement colour: the return and climax cadence harder, the
      // development wanders more freely than the user's ФОРМА asks.
      const form = Math.min(
        1,
        Math.max(
          0,
          num(p, "form") +
            (sc.section === "return"
              ? 0.25
              : sc.section === "climax"
                ? 0.12
                : sc.section === "development"
                  ? -0.15
                  : 0),
        ),
      );
      const deg = nextChordInForm(this.deg, this.first, pos, form, this.eng.rng);
      this.first = false;
      this.deg = deg;
      this.phrasePos = (this.phrasePos + 1) % PHRASE_LENGTH;
      const len = num(p, "length");
      const base = 7 * num(p, "octave");
      const degs = leadVoicing(p.voicing as string, deg, this.prevDegrees);
      this.prevDegrees = degs;
      const notes = degs.map((d) => sc.midi(d + base));
      const rootMidi = sc.midi(deg);
      const spread =
        num(p, "spread") *
        (sc.section === "calm" ? 0.65 : sc.section === "climax" ? 1.2 : 1);
      const level = num(p, "level");
      const arcVel = (0.7 + 0.45 * sc.intensity) * movementVelocity(sc.section);
      const voices: HarmonyVoice[] = [];
      notes.forEach((midi, i) => {
        const dur = len * 1.1 + 1;
        // Preserve RNG order: velocity was sampled before spread in emit().
        const vel = level * rnd(this.eng.rng, 0.8, 1.2) * arcVel;
        const at = t + (i === 0 ? 0 : spread * rnd(this.eng.rng, 0.3, 1) * i);
        this.eng.emit(this.node.id, { midi, dur, vel }, at);
        voices.push({ degree: degs[i] ?? deg, midi, start: at, end: at + dur });
      });
      sc.scheduleHarmony(this.node.id, t, {
        degree: deg,
        rootMidi,
        phrasePos: pos,
        voices,
      });
      this.eng.notify(
        this.node.id,
        `${ROMAN_NUMERALS[deg] ?? "I"} · ${notes.map(pitchClassName).join(" ")}`,
        t,
      );
      this.next = t + len * rnd(this.eng.rng, 0.85, 1.15);
    }
  }
}
