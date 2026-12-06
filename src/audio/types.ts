import type { Rng } from "../lib/rng";
import type { MovementSection } from "../core/music/movement";
import type { GNode, Params } from "../core/graph/types";

/** A note event travelling along `note` cables. */
export interface NoteEv {
  midi: number;
  dur: number;
  vel: number;
}

/**
 * The slice of the engine a runtime node is allowed to use.
 * Depending on this interface (not the concrete `Engine` class) keeps
 * runtime nodes unit-testable with a stub and avoids circular imports:
 * `engine → registry → nodes → types`.
 */
export interface EnginePort {
  readonly ctx: AudioContext | null;
  readonly master: GainNode | null;
  readonly noise: AudioBuffer | null;
  /** Randomness source (seedable in tests). */
  rng: Rng;
  /** Deliver a note event to every node connected from `fromId`. */
  emit: (fromId: string, ev: NoteEv, t: number) => void;
  /** Schedule a status-line update for a node at audio time `t`. */
  notify: (id: string, msg: string, t: number) => void;
  /** Run `fn` when audio time `t` is reached (best-effort, via timer). */
  at: (t: number, fn: () => void) => void;
  /** The scale node feeding `id`, if any. */
  scaleFor: (id: string) => ScaleLike | null;
}

/** Minimal scale contract used by generative note nodes. */
export interface ScaleLike {
  /** Degree (0–6) of the chord currently being played. */
  chordDeg: number;
  /**
   * Slot (0–7) of the currently sounding chord within the harmonic
   * phrase, published by the chords node. Melody uses the 7→0 wrap to
   * breathe with the cadence (release 5: the scale node coordinates).
   */
  phrasePos: number;
  /**
   * Shared intensity arc, 0–1, owned by the scale node: slow swells over
   * minutes that every voice scales its velocity (and the melody its
   * density) by, so independent nodes still share one dynamic shape.
   */
  intensity: number;
  /**
   * Movement section owned by ГАММА (release 20): exposition →
   * development → calm → climax → return, roughly 10–17 minutes in
   * total. Generators shape density, velocity, cadence strength and
   * thematic behaviour from it; `sectionIntensity` is the dynamic
   * centre the section pulls toward, `sectionPos` its 0–1 progress.
   */
  section: MovementSection;
  sectionIntensity: number;
  sectionPos: number;
  /** Map a scale degree to a MIDI note number. */
  midi: (degree: number) => number;
  /** Human-readable label, e.g. `D ФРИГИЙСКИЙ`. */
  label: () => string;
}

/** Contract implemented by every runtime node. */
export interface RuntimeNode {
  node: GNode;
  audioIn?: AudioNode;
  audioOut?: AudioNode;
  /** Analyser exposed for visualisation (output and visual nodes). */
  analyserNode?: AnalyserNode;
  /** Separate channel analysers exposed by level/phase visual nodes. */
  analyserPair?: [AnalyserNode, AnalyserNode];
  update: (params: Params) => void;
  tick?: (until: number) => void;
  receive?: (ev: NoteEv, t: number) => void;
  /** Release audio resources (stop LFOs, disconnect). */
  dispose: () => void;
  /** Graceful stop ahead of context teardown (e.g. stop LFOs at `when`). */
  shutdown?: (when: number) => void;
}
