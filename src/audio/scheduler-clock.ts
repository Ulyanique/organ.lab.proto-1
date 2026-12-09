/** Owns the heartbeat worker and interval fallback, not musical scheduling. */
export class SchedulerClock {
  private timer: number | undefined;
  private schedulerWorker: Worker | null = null;
  private schedulerUrl: string | null = null;
  private readonly intervalMs: number;
  private readonly onTick: () => void;
  private readonly isRunning: () => boolean;

  constructor(intervalMs: number, onTick: () => void, isRunning: () => boolean) {
    this.intervalMs = intervalMs;
    this.onTick = onTick;
    this.isRunning = isRunning;
  }

  /**
   * Scheduler heartbeat. A tiny Blob Worker owns the 150 ms interval so
   * the wake-up does not depend on a window timer; the actual scheduling
   * still runs here because runtime nodes and WebAudio objects live on
   * the main thread. Any Worker failure falls back to `setInterval`.
   */
  start(): void {
    this.stop();
    try {
      if (
        typeof Worker !== "undefined" &&
        typeof Blob !== "undefined" &&
        typeof URL !== "undefined"
      ) {
        const source = [
          "let timer;",
          "self.onmessage = (event) => {",
          '  if (event.data === "start") {',
          "    clearInterval(timer);",
          `    timer = setInterval(() => postMessage("tick"), ${this.intervalMs});`,
          "  }",
          '  if (event.data === "stop") clearInterval(timer);',
          "};",
        ].join("\n");
        this.schedulerUrl = URL.createObjectURL(
          new Blob([source], { type: "text/javascript" }),
        );
        const worker = new Worker(this.schedulerUrl);
        worker.onmessage = () => {
          if (this.isRunning()) this.onTick();
        };
        worker.onerror = () => {
          if (this.schedulerWorker !== worker) return;
          this.stop();
          if (this.isRunning()) this.startIntervalScheduler();
        };
        this.schedulerWorker = worker;
        worker.postMessage("start");
        return;
      }
    } catch {
      this.schedulerWorker = null;
    }
    this.startIntervalScheduler();
  }

  private startIntervalScheduler(): void {
    if (this.timer !== undefined) return;
    this.timer = window.setInterval(() => this.onTick(), this.intervalMs);
  }

  stop(): void {
    if (this.schedulerWorker) {
      try {
        this.schedulerWorker.postMessage("stop");
      } catch {
        /* worker already gone */
      }
      this.schedulerWorker.terminate();
      this.schedulerWorker = null;
    }
    if (this.schedulerUrl) {
      URL.revokeObjectURL(this.schedulerUrl);
      this.schedulerUrl = null;
    }
    if (this.timer !== undefined) {
      window.clearInterval(this.timer);
      this.timer = undefined;
    }
  }
}
