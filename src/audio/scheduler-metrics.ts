/**
 * Scheduler gap metrics (release 22).
 *
 * The engine schedules notes on a 150 ms heartbeat looking 2.4 s ahead,
 * so a single late tick is harmless: the audible failure needs a
 * main-thread stall longer than the whole horizon. Until this release
 * the only evidence was an EMA of tick lag in the load line — enough to
 * feel, not enough to decide. These metrics record the gap story
 * properly:
 *
 * - `lagEmaMs` — the smoothed lateness the АВТО quality already eats;
 * - `peakGapMs` — the worst inter-tick gap, decaying slowly so a stall
 *   stays visible for ~20 s instead of vanishing next tick;
 * - `lateTicks` — gaps over twice the interval (timer throttling);
 * - `dangerTicks` — gaps longer than the scheduling horizon itself:
 *   the only events that can actually starve the audio thread.
 *
 * The AudioWorklet question is answered by `dangerTicks`: moving the
 * generators into a worklet is a rewrite of the graph runtime, and it
 * is justified only when danger ticks actually occur. With a 2.4 s
 * horizon they require a >2.4 s main-thread freeze; the peak/late
 * counters exist so that decision stays measurable, not doctrinal.
 */
export interface SchedulerSnapshot {
  ticks: number;
  lateTicks: number;
  dangerTicks: number;
  lastGapMs: number;
  lagEmaMs: number;
  peakGapMs: number;
}

const PEAK_DECAY = 0.995;

export class SchedulerMetrics {
  private lastMs: number | null = null;
  private ticksCount = 0;
  private lateCount = 0;
  private dangerCount = 0;
  private lastGap = 0;
  private ema = 0;
  private peak = 0;

  private readonly intervalMs: number;
  private readonly horizonMs: number;

  constructor(intervalMs = 150, horizonMs = 2400) {
    this.intervalMs = intervalMs;
    this.horizonMs = horizonMs;
  }

  /** Feed one heartbeat timestamp (ms, monotone clock). */
  observe(nowMs: number): void {
    if (this.lastMs !== null) {
      const gap = Math.max(0, nowMs - this.lastMs);
      this.lastGap = gap;
      const lag = Math.max(0, gap - this.intervalMs);
      this.ema = this.ema * 0.7 + lag * 0.3;
      this.peak = Math.max(gap, this.peak * PEAK_DECAY);
      if (gap > this.intervalMs * 2) this.lateCount++;
      if (gap > this.horizonMs) this.dangerCount++;
    }
    this.lastMs = nowMs;
    this.ticksCount++;
  }

  /** Smoothed tick lateness (ms) — the АВТО quality input. */
  get lagEmaMs(): number {
    return this.ema;
  }

  snapshot(): SchedulerSnapshot {
    return {
      ticks: this.ticksCount,
      lateTicks: this.lateCount,
      dangerTicks: this.dangerCount,
      lastGapMs: this.lastGap,
      lagEmaMs: this.ema,
      peakGapMs: this.peak,
    };
  }

  /** Forget everything (new engine session). */
  reset(): void {
    this.lastMs = null;
    this.ticksCount = 0;
    this.lateCount = 0;
    this.dangerCount = 0;
    this.lastGap = 0;
    this.ema = 0;
    this.peak = 0;
  }
}
