/** Planned chord state in scale degrees. Tones include the chosen voicing. */
export interface Harmony {
  degree: number;
  phrasePos: number;
  tones: readonly number[];
}

type Event = { time: number; harmony: Harmony };

/** Per-source schedule; future events are visible to look-ahead generators. */
export class HarmonyTimeline {
  private sources = new Map<string, Event[]>();

  schedule(source: string, time: number, harmony: Harmony, now: number): void {
    const events = this.sources.get(source) ?? [];
    // Keep the latest event at/before now plus the future, independently for
    // each source. Old entries cannot affect any future note and are bounded.
    let keep = 0;
    while (keep + 1 < events.length && (events[keep + 1]?.time ?? Infinity) <= now)
      keep++;
    if (keep) events.splice(0, keep);
    events.push({ time, harmony });
    this.sources.set(source, events);
  }

  at(time: number): Harmony | null {
    let chosen: Event | undefined;
    let chosenSource = "";
    for (const [source, events] of this.sources) {
      for (const event of events) {
        if (event.time > time) break;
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
    return chosen?.harmony ?? null;
  }

  retainSources(sources: ReadonlySet<string>): void {
    for (const source of this.sources.keys()) {
      if (!sources.has(source)) this.sources.delete(source);
    }
  }
}
