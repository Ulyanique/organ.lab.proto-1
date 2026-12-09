import {
  DEFAULT_SCALE_KEY,
  PITCHES,
  SCALES,
  scaleDegreeToMidi,
  type ScaleDef,
} from "../../core/music/theory";
import {
  movementSectionDurationS,
  movementSectionIntensity,
  nextMovementSection,
  type MovementSection,
} from "../../core/music/movement";
import { positiveModulo } from "../../lib/math";
import { rnd } from "../../lib/rng";
import type { GNode, Params } from "../../core/graph/types";
import { HarmonyTimeline, type Harmony, type HarmonyPlan } from "../harmony-timeline";
import type { EnginePort, ScaleLike } from "../types";
import { BaseRuntimeNode, num } from "./base";

const DRIFT_MOVES = [7, 5, 11, 1, 10] as const;

const SECTION_LABELS: Record<MovementSection, string> = {
  exposition: "ЭКСПОЗИЦИЯ",
  development: "РАЗРАБОТКА",
  calm: "ЗАТИШЬЕ",
  climax: "КУЛЬМИНАЦИЯ",
  return: "РЕПРИЗА",
};

/**
 * ГАММА — holds the current tonic/mode and occasionally drifts to a new
 * tonic (weighted random walk, returning to the root with 45% probability).
 */
export class ScaleRuntimeNode extends BaseRuntimeNode implements ScaleLike {
  basePc = 0;
  shift = 0;
  iv: readonly number[] = SCALES[DEFAULT_SCALE_KEY]?.iv ?? [];
  modeKey: string = DEFAULT_SCALE_KEY;
  readonly harmony = new HarmonyTimeline();
  intensity = 0.55;
  drift = 0;
  nextDrift: number;
  arcTarget = 0.55;
  arcDepth = 0.5;
  nextArc: number;
  lastTickAt: number;
  /** Movement plan (release 20): section, its target and progress. */
  section: MovementSection = "exposition";
  sectionIntensity = movementSectionIntensity("exposition");
  sectionPos = 0;
  movementDepth = 0.7;
  sectionStartedAt = 0;
  sectionEndsAt = 0;

  constructor(eng: EnginePort, node: GNode) {
    super(eng, node);
    this.nextDrift = this.ctx.currentTime + rnd(this.eng.rng, 25, 50);
    this.nextArc = this.ctx.currentTime + rnd(this.eng.rng, 40, 80);
    this.lastTickAt = this.ctx.currentTime;
    this.update(node.params);
    this.sectionStartedAt = this.ctx.currentTime;
    this.sectionEndsAt =
      this.sectionStartedAt + movementSectionDurationS(this.section, this.eng.rng);
  }

  harmonyAt(time: number): Harmony | null {
    const pc = this.pc;
    return this.harmony.at(time, (midi) => {
      const interval = positiveModulo(midi - 36 - pc, 12);
      const degree = this.iv.indexOf(interval);
      // Keep the original octave as well as pitch class: the pedal's root
      // must not jump up an octave when a tonic changes underneath it.
      return degree < 0 ? null : degree + 7 * ((midi - 36 - pc - interval) / 12);
    });
  }

  scheduleHarmony(source: string, time: number, harmony: HarmonyPlan): void {
    this.harmony.schedule(source, time, harmony, this.ctx.currentTime);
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
    this.arcDepth = num(params, "arc");
    // Older saved patches have no movement key: fall back to the def.
    const movement = num(params, "movement");
    this.movementDepth = Number.isFinite(movement)
      ? Math.min(1, Math.max(0, movement))
      : 0.7;
    this.eng.notify(this.node.id, this.label(), this.ctx.currentTime);
  }

  tick(): void {
    const now = this.ctx.currentTime;
    const dt = Math.max(0, Math.min(5, now - this.lastTickAt));
    this.lastTickAt = now;
    // Intensity arc: a slow random walk of the target (re-picked every
    // 40–110 s), approached smoothly. arc=0 pins intensity to neutral.
    if (now >= this.nextArc) {
      this.nextArc = now + rnd(this.eng.rng, 40, 110);
      this.arcTarget = rnd(this.eng.rng, 0.1, 1);
    }
    // Movement sections (release 20): advance the plan, then blend the
    // section's dynamic centre with the free arc — the section leads,
    // the arc keeps it from feeling mechanical. ДВИЖЕНИЕ=0 disables the
    // plan and restores the pre-20 behaviour exactly.
    if (this.movementDepth > 0) {
      if (now >= this.sectionEndsAt) {
        this.section = nextMovementSection(this.section);
        this.sectionIntensity = movementSectionIntensity(this.section);
        this.sectionStartedAt = now;
        this.sectionEndsAt = now + movementSectionDurationS(this.section, this.eng.rng);
        this.eng.notify(
          this.node.id,
          `${this.label()} · ${SECTION_LABELS[this.section]}`,
          now + 0.1,
        );
      }
      const span = Math.max(1, this.sectionEndsAt - this.sectionStartedAt);
      this.sectionPos = Math.min(1, Math.max(0, (now - this.sectionStartedAt) / span));
    } else {
      this.section = "exposition";
      this.sectionIntensity = movementSectionIntensity("exposition");
      this.sectionPos = 0;
      this.sectionStartedAt = now;
      this.sectionEndsAt = now + movementSectionDurationS(this.section, this.eng.rng);
    }
    const arcGoal = 0.55 + (this.arcTarget - 0.55) * 2 * this.arcDepth;
    const sectionGoal = 0.55 + (this.sectionIntensity - 0.55) * 2 * this.movementDepth;
    const goal = this.movementDepth > 0 ? arcGoal * 0.45 + sectionGoal * 0.55 : arcGoal;
    this.intensity += (goal - this.intensity) * Math.min(1, dt / 18);
    this.intensity = Math.max(0.05, Math.min(1, this.intensity));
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
