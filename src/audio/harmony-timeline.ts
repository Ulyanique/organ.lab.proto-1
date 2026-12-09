/** Harmony at a note's time: latest chord identity and currently held degrees. */
export interface Harmony {
  /** Root in the querying scale with octave, or null if chromatic to that scale. */
  degree: number | null;
  phrasePos: number;
  tones: readonly number[];
}

/** One emitted chord voice, with its actual scheduled note-on and note-off. */
export interface HarmonyVoice {
  degree: number;
  /** MIDI pitch emitted when this note was scheduled. */
  midi: number;
  start: number;
  end: number;
}

export interface HarmonyPlan {
  degree: number;
  /** Chord root MIDI in the scale's reference octave at scheduling time. */
  rootMidi: number;
  phrasePos: number;
  voices: readonly HarmonyVoice[];
}

type Event = { time: number; plan: HarmonyPlan };

/** Per-source schedule; future events are visible to look-ahead generators. */
export class HarmonyTimeline {
  private sources = new Map<string, Event[]>();

  schedule(source: string, time: number, plan: HarmonyPlan, now: number): void {
    const events = this.sources.get(source) ?? [];
    // Keep the last chord identity, future chords and any earlier chord
    // whose delayed/held voice can still overlap a future melody note.
    let latestPast = -1;
    for (let i = 0; i < events.length; i++) {
      if ((events[i]?.time ?? Infinity) <= now) latestPast = i;
    }
    const retained = events.filter(
      (event, i) =>
        i === latestPast ||
        event.time > now ||
        event.plan.voices.some((v) => v.end > now),
    );
    retained.push({ time, plan });
    this.sources.set(source, retained);
  }

  /**
   * Query at or after the latest pruning time. A resolver maps held MIDI
   * pitches to the caller's current scale; null means a chromatic pitch.
   */
  at(time: number, resolve?: (midi: number) => number | null): Harmony | null {
    let chosen: Event | undefined;
    let chosenSource = "";
    const tones: number[] = [];
    for (const [source, events] of this.sources) {
      for (const event of events) {
        if (event.time > time) break;
        for (const voice of event.plan.voices) {
          if (voice.start <= time && time < voice.end) {
            const degree = resolve ? resolve(voice.midi) : voice.degree;
            if (degree !== null) tones.push(degree);
          }
        }
        if (
          !chosen ||
          event.time > chosen.time ||
          (event.time === chosen.time && source < chosenSource)
        ) {
          chosen = event;
          chosenSource = source;
        }
      }
    }
    return chosen
      ? {
          degree: resolve ? resolve(chosen.plan.rootMidi) : chosen.plan.degree,
          phrasePos: chosen.plan.phrasePos,
          tones,
        }
      : null;
  }

  retainSources(sources: ReadonlySet<string>): void {
    for (const source of this.sources.keys()) {
      if (!sources.has(source)) this.sources.delete(source);
    }
  }
}
