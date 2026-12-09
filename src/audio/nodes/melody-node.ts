import {
  generateMotif,
  mutateMotif,
  mutateRhythmCell,
  nearestChordTone,
  pickMelodyPosition,
  pickRhythmCell,
  rhythmAccent,
  scaleRhythmCell,
  transformMotif,
} from "../../core/music/melody";
import { shapeMelodyPosition } from "../../core/music/melodic-shaping";
import { movementDensity, type MovementSection } from "../../core/music/movement";
import { noteName } from "../../core/music/theory";
import { rnd } from "../../lib/rng";
import type { GNode, Params } from "../../core/graph/types";
import type { EnginePort, ScaleLike } from "../types";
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
  /** The movement's theme (release 20): stated, developed, reprised. */
  themeSteps: number[] = [];
  themeRhythm: number[] = [];
  lastSection: MovementSection = "exposition";
  lastMelodyPos: number | null = null;
  lastMelodyInterval = 0;
  counterCooldown = 0;

  constructor(eng: EnginePort, node: GNode) {
    super(eng, node);
    this.next = this.ctx.currentTime + 5;
    this.update(node.params);
  }

  update(params: Params): void {
    this.params = params;
  }

  pick(chordDegree: number, chordTones?: readonly number[]): number {
    this.pos = pickMelodyPosition({
      position: this.pos,
      range: num(this.params, "range"),
      chordDegree,
      chordTones,
      rng: this.eng.rng,
    });
    return this.pos;
  }

  /**
   * Start a phrase. The first motif a movement states becomes its theme:
   * the exposition restates or lightly mutates it, the development
   * transforms it (inversion / retrograde / sequence), the calm keeps it
   * under a stretched rhythm, the climax sequences it, and the return
   * plays it back exactly. Only a new exposition after a return invents
   * a fresh theme (see the section-change handling in `tick`).
   */
  refreshMotif(
    chordDegree: number,
    section: MovementSection = "exposition",
    chordTones?: readonly number[],
  ): void {
    const hasTheme = this.themeSteps.length > 0;
    if (hasTheme && section === "return") {
      this.motifSteps = [...this.themeSteps];
      this.rhythmCell = [...this.themeRhythm];
    } else if (hasTheme && section === "development") {
      const roll = this.eng.rng();
      const transform = roll < 0.36 ? "invert" : roll < 0.68 ? "retrograde" : "sequence";
      this.motifSteps = transformMotif(
        this.themeSteps,
        transform,
        this.eng.rng() < 0.5 ? -2 : 2,
      );
      this.rhythmCell = scaleRhythmCell(
        this.themeRhythm,
        this.eng.rng() < 0.5 ? 0.8 : 1.2,
      );
    } else if (hasTheme && section === "calm") {
      this.motifSteps = [...this.themeSteps];
      this.rhythmCell = scaleRhythmCell(this.themeRhythm, 1.5);
    } else if (hasTheme && section === "climax") {
      this.motifSteps = transformMotif(
        this.themeSteps,
        "sequence",
        this.eng.rng() < 0.5 ? 2 : -2,
      );
      this.rhythmCell = scaleRhythmCell(this.themeRhythm, 0.75);
    } else if (hasTheme) {
      // Exposition: restate the theme, sometimes lightly mutated. The
      // theme itself is kept intact so the return can reprise it.
      this.motifSteps =
        this.eng.rng() < 0.65
          ? [...this.themeSteps]
          : mutateMotif(this.themeSteps, this.eng.rng);
      this.rhythmCell =
        this.eng.rng() < 0.65
          ? [...this.themeRhythm]
          : mutateRhythmCell(this.themeRhythm, this.eng.rng);
    } else {
      if (this.motifSteps.length === 0 || this.eng.rng() < 0.45) {
        this.motifSteps = generateMotif(this.eng.rng, 5 + Math.floor(this.eng.rng() * 4));
      } else {
        this.motifSteps = mutateMotif(this.motifSteps, this.eng.rng);
      }
      // The rhythmic figure develops with the phrase: fresh or mutated.
      if (this.rhythmCell.length === 0 || this.eng.rng() < 0.45) {
        this.rhythmCell = pickRhythmCell(this.eng.rng);
      } else {
        this.rhythmCell = mutateRhythmCell(this.rhythmCell, this.eng.rng);
      }
      this.themeSteps = [...this.motifSteps];
      this.themeRhythm = [...this.rhythmCell];
    }
    this.motifAnchor = nearestChordTone(this.pos, chordDegree, chordTones);
    this.motifIdx = 0;
    this.rhythmIdx = 0;
  }

  /** Next position: follow the motif with probability = `motif` param. */
  pickWithMotif(
    chordDegree: number,
    section: MovementSection = "exposition",
    chordTones?: readonly number[],
  ): number {
    // The reprise and climax lean on the theme harder than free play.
    const motif = Math.min(
      1,
      num(this.params, "motif") +
        (section === "return" ? 0.25 : section === "climax" ? 0.1 : 0),
    );
    if (motif > 0 && this.motifIdx < this.motifSteps.length && this.eng.rng() < motif) {
      this.pos = this.motifAnchor + (this.motifSteps[this.motifIdx] ?? 0);
      this.motifIdx++;
      return this.pos;
    }
    if (this.motifIdx < this.motifSteps.length) this.motifIdx++;
    return this.pick(chordDegree, chordTones);
  }

  /**
   * Secondary counter-voice (release 20): in the development and the
   * return, the previous melody note is occasionally answered a fifth
   * above (return) or a fourth below (development), delayed and quieter.
   * It is an imitation, not a new random line, and a cooldown keeps it
   * sparse — a colour, not a second melody generator.
   */
  maybeCounterpoint(
    sc: ScaleLike,
    t: number,
    pace: number,
    vel: number,
    allow: boolean,
  ): void {
    if (this.counterCooldown > 0) {
      this.counterCooldown--;
      return;
    }
    const section = sc.section;
    if (!allow || (section !== "development" && section !== "return")) return;
    if (this.lastMelodyPos === null || this.eng.rng() >= 0.5) return;
    const pos = this.lastMelodyPos + (section === "return" ? 4 : -3);
    const midi = sc.midi(pos + 7 * num(this.params, "octave"));
    const at = t + pace * rnd(this.eng.rng, 0.5, 0.9);
    this.eng.emit(
      this.node.id,
      {
        midi,
        dur: pace * num(this.params, "hold") * rnd(this.eng.rng, 0.7, 1.1),
        vel: vel * 0.55,
      },
      at,
    );
    this.eng.notify(this.node.id, noteName(midi), at);
    this.counterCooldown = 3;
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
      const harmony = sc.harmonyAt(t);
      const chordDegree = harmony?.degree ?? 0;
      const chordTones = harmony?.tones ?? [];
      const phrasePos = harmony?.phrasePos ?? 0;
      const pace = num(p, "pace");
      this.count++;
      // Movement section change: restate, develop or reprise the theme.
      // A new exposition after a return starts a genuinely new movement.
      if (sc.section !== this.lastSection) {
        if (sc.section === "exposition" && this.lastSection === "return") {
          this.themeSteps = [];
          this.themeRhythm = [];
          this.motifSteps = [];
          this.rhythmCell = [];
        }
        this.refreshMotif(chordDegree, sc.section, chordTones);
        this.lastSection = sc.section;
      }
      // Cadence breath: when the chord phrase wraps (7→0), end the
      // melodic phrase too and start a fresh (or mutated) motif.
      let breath = false;
      if (this.lastPhrasePos >= 0 && phrasePos < this.lastPhrasePos) {
        breath = true;
        this.refreshMotif(chordDegree, sc.section, chordTones);
      }
      this.lastPhrasePos = phrasePos;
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
      // Sections thin or press the texture beyond the user's rest knob:
      // the calm rests more, the climax less.
      const rest = Math.min(
        0.95,
        Math.max(
          0,
          num(p, "rest") +
            (sc.section === "calm" ? 0.18 : sc.section === "climax" ? -0.08 : 0),
        ),
      );
      // Choose the note first, but emit after its rhythmic gap is known so
      // short cells get short notes and phrase endings leave room to breathe.
      let note: { midi: number; pos: number; vel: number; articulation: number } | null =
        null;
      if (this.eng.rng() >= rest) {
        if (this.motifSteps.length === 0)
          this.refreshMotif(chordDegree, sc.section, chordTones);
        const target = this.pickWithMotif(chordDegree, sc.section, chordTones);
        const pos = shapeMelodyPosition(
          target,
          num(p, "range"),
          chordDegree,
          slot === 0 && rhythmAmt > 0,
          this.lastMelodyPos,
          this.lastMelodyInterval,
          chordTones,
        );
        this.pos = pos;
        this.lastMelodyInterval =
          this.lastMelodyPos === null ? 0 : pos - this.lastMelodyPos;
        const midi = sc.midi(pos + 7 * num(p, "octave"));
        const accent = 1 + (rhythmAccent(slot) - 1) * rhythmAmt * sc.intensity;
        const vel =
          num(p, "level") *
          rnd(this.eng.rng, 0.7, 1.2) *
          (0.6 + 0.6 * sc.intensity) *
          accent;
        note = { midi, pos, vel, articulation: rnd(this.eng.rng, 0.8, 1.4) };
      }
      const density = (1.2 - 0.55 * sc.intensity) * movementDensity(sc.section);
      let baseGap: number;
      if (rhythmAmt > 0) {
        const cellVal = this.rhythmCell[slot] ?? 1;
        baseGap =
          pace *
          (1 + (cellVal - 1) * rhythmAmt) *
          rnd(this.eng.rng, 0.92, 1.08) *
          density;
      } else {
        baseGap = pace * rnd(this.eng.rng, 0.55, 1.45) * density;
      }
      const phraseEnd = this.count % this.phrase === 0;
      let gap = baseGap;
      if (breath) gap += pace * rnd(this.eng.rng, 1.5, 3.5);
      if (phraseEnd) gap += pace * rnd(this.eng.rng, 1.5, 4);
      if (note) {
        const held = baseGap * num(p, "hold") * note.articulation;
        const dur = breath || phraseEnd ? Math.min(held, gap * 0.75) : held;
        this.eng.emit(this.node.id, { midi: note.midi, dur, vel: note.vel }, t);
        this.eng.notify(this.node.id, noteName(note.midi), t);
        // An answer on the final note could fill the intended phrase breath.
        this.maybeCounterpoint(sc, t, pace, note.vel, !breath && !phraseEnd);
        this.lastMelodyPos = note.pos;
      }
      this.rhythmIdx++;
      if (phraseEnd) {
        this.phrase = 4 + Math.floor(this.eng.rng() * 6);
        this.refreshMotif(chordDegree, sc.section, chordTones);
      }
      this.next = t + gap;
    }
  }
}
