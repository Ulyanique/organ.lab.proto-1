import { describe, expect, it } from "vitest";
import { SchedulerMetrics } from "./scheduler-metrics";

describe("SchedulerMetrics (release 22)", () => {
  it("a steady heartbeat has no lag, no late and no danger ticks", () => {
    const m = new SchedulerMetrics(150, 2400);
    for (let t = 0; t <= 1500; t += 150) m.observe(t);
    const s = m.snapshot();
    expect(s.ticks).toBe(11);
    expect(s.lastGapMs).toBe(150);
    expect(s.lagEmaMs).toBe(0);
    expect(s.lateTicks).toBe(0);
    expect(s.dangerTicks).toBe(0);
    expect(s.peakGapMs).toBe(150);
  });

  it("lag EMA follows lateness, not the raw gap", () => {
    const m = new SchedulerMetrics(150, 2400);
    m.observe(0);
    m.observe(150);
    m.observe(450); // 300 ms gap → 150 ms late, once
    expect(m.snapshot().lagEmaMs).toBeCloseTo(45); // 0.3 × 150
    expect(m.lagEmaMs).toBeCloseTo(45);
  });

  it("late and danger thresholds are the interval×2 and the horizon", () => {
    const m = new SchedulerMetrics(150, 2400);
    m.observe(0);
    m.observe(400); // gap 400 > 300: late, not dangerous
    m.observe(400 + 2500); // gap 2500 > 2400 horizon: danger
    const s = m.snapshot();
    expect(s.lateTicks).toBe(2);
    expect(s.dangerTicks).toBe(1);
    expect(s.peakGapMs).toBe(2500);
  });

  it("peak decays slowly so a stall stays visible", () => {
    const m = new SchedulerMetrics(150, 2400);
    m.observe(0);
    m.observe(1000); // peak 1000
    for (let t = 1150; t <= 10000; t += 150) m.observe(t);
    const s = m.snapshot();
    expect(s.peakGapMs).toBeLessThan(1000);
    expect(s.peakGapMs).toBeGreaterThan(500); // ~60 ticks × 0.995 ≈ 0.74
    expect(s.lastGapMs).toBe(150);
  });

  it("the first observation only arms the clock, and reset clears all", () => {
    const m = new SchedulerMetrics(150, 2400);
    m.observe(5000);
    expect(m.snapshot().ticks).toBe(1);
    expect(m.snapshot().lastGapMs).toBe(0);
    m.observe(5000 + 3000);
    expect(m.snapshot().dangerTicks).toBe(1);
    m.reset();
    expect(m.snapshot()).toEqual({
      ticks: 0,
      lateTicks: 0,
      dangerTicks: 0,
      lastGapMs: 0,
      lagEmaMs: 0,
      peakGapMs: 0,
    });
    // After reset the next observation is a fresh first tick again.
    m.observe(99999);
    expect(m.snapshot().dangerTicks).toBe(0);
  });
});
