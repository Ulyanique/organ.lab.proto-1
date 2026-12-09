import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SchedulerClock } from "./scheduler-clock";

class TestWorker {
  static instances: TestWorker[] = [];
  onmessage: (() => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    TestWorker.instances.push(this);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  TestWorker.instances = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("SchedulerClock", () => {
  it("falls back to an interval and stops or restarts without duplicate timers", () => {
    vi.stubGlobal("Worker", undefined);
    const tick = vi.fn();
    const clock = new SchedulerClock(150, tick, () => true);
    clock.start();
    vi.advanceTimersByTime(300);
    expect(tick).toHaveBeenCalledTimes(2);
    clock.start();
    vi.advanceTimersByTime(150);
    expect(tick).toHaveBeenCalledTimes(3);
    clock.stop();
    vi.advanceTimersByTime(300);
    expect(tick).toHaveBeenCalledTimes(3);
  });

  it("uses a worker and falls back once if that worker fails", () => {
    const revoke = vi.fn();
    vi.stubGlobal("Worker", TestWorker);
    vi.stubGlobal("URL", {
      createObjectURL: () => "blob:clock",
      revokeObjectURL: revoke,
    });
    let running = true;
    const tick = vi.fn();
    const clock = new SchedulerClock(150, tick, () => running);
    clock.start();
    const worker = TestWorker.instances[0]!;
    expect(worker.postMessage).toHaveBeenCalledWith("start");
    worker.onmessage?.();
    expect(tick).toHaveBeenCalledTimes(1);
    worker.onerror?.();
    expect(worker.postMessage).toHaveBeenCalledWith("stop");
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith("blob:clock");
    worker.onerror?.(); // stale error cannot install a second timer
    vi.advanceTimersByTime(300);
    expect(tick).toHaveBeenCalledTimes(3);
    running = false;
    clock.stop();
    worker.onmessage?.();
    vi.advanceTimersByTime(300);
    expect(tick).toHaveBeenCalledTimes(3);
  });
});
