import { OrganRuntimeNode } from "./nodes/organ-node";
import { OutputRuntimeNode } from "./nodes/output-node";
import type { RuntimeNode } from "./types";
import type { SchedulerMetrics } from "./scheduler-metrics";

/**
 * Load line for the output node's status (release 16): live voices and
 * oscillators across every organ — the render-thread cost the user can
 * actually act on (КАЧЕСТВО / ГОЛОСА) — plus the scheduler lag and the
 * worst recent tick gap in ms (release 22: the gap, not the average,
 * is what could ever starve the 2.4 s scheduling horizon).
 */
export function formatLoadStats(
  voices: number,
  oscillators: number,
  lagMs: number,
  peakGapMs = 0,
): string {
  return `ПОТОК: ГОЛОСОВ ${voices} · ОСЦ ${oscillators} · ЛАГ ${lagMs} · ПИК ${peakGapMs} МС`;
}

/** Schedule harmony producers before the dependent generators. */
export function tickGenerators(
  rts: ReadonlyMap<string, RuntimeNode>,
  until: number,
): void {
  rts.forEach((rt) => {
    if (rt.node.type === "scale") rt.tick?.(until);
  });
  rts.forEach((rt) => {
    if (rt.node.type === "chords") rt.tick?.(until);
  });
  rts.forEach((rt) => {
    if (rt.node.type !== "scale" && rt.node.type !== "chords") rt.tick?.(until);
  });
}

/** Publish scheduler and organ load statistics, and feed automatic quality. */
export function reportRuntimeLoad(
  rts: ReadonlyMap<string, RuntimeNode>,
  scheduler: SchedulerMetrics,
  time: number,
  notify: (id: string, msg: string, time: number) => void,
): void {
  let voices = 0;
  let oscillators = 0;
  const outputs: string[] = [];
  for (const rt of rts.values()) {
    if (rt instanceof OrganRuntimeNode) {
      voices += rt.active;
      oscillators += rt.oscLoad;
      // КАЧЕСТВО=АВТО consumes the same once-a-second evaluation:
      // no extra timer, and changes affect only future voices.
      const budget = rt.effectiveQuality().osc;
      rt.updateAutoQuality(scheduler.lagEmaMs, budget > 0 ? rt.oscLoad / budget : 0);
    } else if (rt instanceof OutputRuntimeNode) {
      outputs.push(rt.node.id);
    }
  }
  const snap = scheduler.snapshot();
  const msg = formatLoadStats(
    voices,
    oscillators,
    Math.round(snap.lagEmaMs),
    Math.round(snap.peakGapMs),
  );
  for (const id of outputs) notify(id, msg, time);
}
