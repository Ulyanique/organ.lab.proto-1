import { defaultRng, type Rng } from "../lib/rng";
import { NODE_DEFS } from "../core/graph/node-defs";
import type { GEdge, GNode, Params } from "../core/graph/types";
import { createRuntimeNode } from "./nodes/registry";
import { SchedulerMetrics } from "./scheduler-metrics";
import { OrganRuntimeNode } from "./nodes/organ-node";
import { OutputRuntimeNode } from "./nodes/output-node";
import { ScaleRuntimeNode } from "./nodes/scale-node";
import type { EnginePort, NoteEv, RuntimeNode, ScaleLike } from "./types";

type Subscriber = (msg: string) => void;
/** Tap on generator note events (MIDI output, release 24). */
export type NoteListener = (fromId: string, ev: NoteEv, t: number) => void;

export interface EngineOptions {
  /** Randomness source; defaults to `Math.random`. Seed it in tests. */
  rng?: Rng;
  /** AudioContext factory; injectable for tests. */
  createContext?: () => AudioContext;
}

const TICK_INTERVAL_MS = 150;
const SCHEDULE_AHEAD_S = 2.4;
const FADE_IN_S = 2.5;
const FADE_OUT_TAU_S = 0.3;
const TEARDOWN_DELAY_MS = 2200;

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

/**
 * Audio engine: owns the `AudioContext`, the runtime-node instances and the
 * wiring between them. The graph is pushed in via {@link Engine.sync};
 * parameter/edge changes are diffed so dragging nodes is effectively free
 * (parameter signatures are cached by object identity in a `WeakMap`).
 *
 * Scheduling uses a 150 ms interval timer looking 2.4 s ahead (release 15:
 * finer ticks and a deeper horizon, so a busy main thread delivers notes
 * in smaller, on-time batches instead of late bursts) — generative nodes
 * emit note events with future timestamps, the audio thread renders.
 */
export class Engine implements EnginePort {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  noise: AudioBuffer | null = null;
  running = false;
  rng: Rng;

  private readonly createContext: () => AudioContext;
  private readonly rts = new Map<string, RuntimeNode>();
  private readonly paramSig = new WeakMap<Params, string>();
  private readonly paramSigById = new Map<string, string>();
  private readonly subs = new Map<string, Set<Subscriber>>();
  /** Generator-note taps (MIDI output, release 24): see `addNoteListener`. */
  private readonly noteListeners = new Set<NoteListener>();
  private graphNodes: GNode[] = [];
  private graphEdges: GEdge[] = [];
  private conns: [AudioNode, AudioNode][] = [];
  private edgeSig = "";
  private timer: number | undefined;
  private schedulerWorker: Worker | null = null;
  private schedulerUrl: string | null = null;
  /** Gap metrics behind the load line and the АВТО quality input (R22). */
  readonly scheduler = new SchedulerMetrics(TICK_INTERVAL_MS, SCHEDULE_AHEAD_S * 1000);
  private tickCount = 0;

  constructor(options: EngineOptions = {}) {
    this.rng = options.rng ?? defaultRng;
    this.createContext =
      options.createContext ?? (() => new AudioContext({ latencyHint: "playback" }));
  }

  async start(): Promise<void> {
    if (this.running) return;
    const ctx = this.createContext();
    await ctx.resume();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.setValueAtTime(0, ctx.currentTime);
    this.master.gain.linearRampToValueAtTime(1, ctx.currentTime + FADE_IN_S);
    this.master.connect(ctx.destination);

    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = this.rng() * 2 - 1;

    this.running = true;
    this.scheduler.reset();
    this.rts.clear();
    this.paramSigById.clear();
    this.conns = [];
    this.edgeSig = "";
    this.sync(this.graphNodes, this.graphEdges);
    this.startScheduler();
    this.tick();
  }

  stop(): void {
    if (!this.running || !this.ctx || !this.master) return;
    this.running = false;
    this.stopScheduler();
    const ctx = this.ctx;
    const now = ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setValueAtTime(this.master.gain.value, now);
    this.master.gain.setTargetAtTime(0, now, FADE_OUT_TAU_S);
    this.rts.forEach((rt) => {
      try {
        rt.shutdown?.(now + 2);
      } catch {
        /* already stopped */
      }
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, TEARDOWN_DELAY_MS);
    this.ctx = null;
    this.master = null;
    this.rts.clear();
    this.conns = [];
  }

  /**
   * Push the current graph in. Creates/disposes runtime nodes and rewires
   * audio connections only when something relevant actually changed.
   */
  sync(nodes: GNode[], edges: GEdge[]): void {
    this.graphNodes = nodes;
    this.graphEdges = edges;
    if (!this.running || !this.ctx) return;

    let changed = false;
    const ids = new Set(nodes.map((n) => n.id));
    for (const [id, rt] of this.rts) {
      if (!ids.has(id)) {
        rt.dispose();
        this.rts.delete(id);
        this.paramSigById.delete(id);
        changed = true;
      }
    }
    for (const node of nodes) {
      const sig = this.signatureFor(node.params);
      const rt = this.rts.get(node.id);
      if (!rt) {
        this.rts.set(node.id, createRuntimeNode(this, node));
        this.paramSigById.set(node.id, sig);
        changed = true;
      } else if (this.paramSigById.get(node.id) !== sig) {
        this.paramSigById.set(node.id, sig);
        rt.node = node;
        rt.update(node.params);
      }
    }
    const edgeSig = edges
      .map((e) => `${e.from}>${e.to}`)
      .sort()
      .join("|");
    if (changed || edgeSig !== this.edgeSig) {
      this.edgeSig = edgeSig;
      // Disconnecting/removing a chord source must not leave its planned
      // harmony attached to the old scale. Audio already queued is untouched.
      for (const rt of this.rts.values()) {
        if (rt instanceof ScaleRuntimeNode) {
          const sources = new Set(
            edges
              .filter(
                (e) =>
                  e.from === rt.node.id && this.rts.get(e.to)?.node.type === "chords",
              )
              .map((e) => e.to),
          );
          rt.harmony.retainSources(sources);
        }
      }
      this.rewire();
    }
  }

  /** JSON signature of a params object, cached by identity (drag-friendly). */
  private signatureFor(params: Params): string {
    let sig = this.paramSig.get(params);
    if (sig === undefined) {
      sig = JSON.stringify(params);
      this.paramSig.set(params, sig);
    }
    return sig;
  }

  private rewire(): void {
    for (const [a, b] of this.conns) {
      try {
        a.disconnect(b);
      } catch {
        /* already disconnected */
      }
    }
    this.conns = [];
    for (const edge of this.graphEdges) {
      const from = this.rts.get(edge.from);
      const to = this.rts.get(edge.to);
      if (from?.audioOut && to?.audioIn) {
        from.audioOut.connect(to.audioIn);
        this.conns.push([from.audioOut, to.audioIn]);
      }
    }
  }

  /**
   * Scheduler heartbeat. A tiny Blob Worker owns the 150 ms interval so
   * the wake-up does not depend on a window timer; the actual scheduling
   * still runs here because runtime nodes and WebAudio objects live on
   * the main thread. Any Worker failure falls back to `setInterval`.
   */
  private startScheduler(): void {
    this.stopScheduler();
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
          `    timer = setInterval(() => postMessage("tick"), ${TICK_INTERVAL_MS});`,
          "  }",
          '  if (event.data === "stop") clearInterval(timer);',
          "};",
        ].join("\n");
        this.schedulerUrl = URL.createObjectURL(
          new Blob([source], { type: "text/javascript" }),
        );
        const worker = new Worker(this.schedulerUrl);
        worker.onmessage = () => {
          if (this.running) this.tick();
        };
        worker.onerror = () => {
          if (this.schedulerWorker !== worker) return;
          this.stopScheduler();
          if (this.running) this.startIntervalScheduler();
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
    this.timer = window.setInterval(() => this.tick(), TICK_INTERVAL_MS);
  }

  private stopScheduler(): void {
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

  private tick(): void {
    if (!this.ctx) return;
    // Scheduler gaps: how late this heartbeat fired versus its interval
    // — the main-thread half of the click story (release 22 metrics).
    this.scheduler.observe(performance.now());
    const until = this.ctx.currentTime + SCHEDULE_AHEAD_S;
    // Producers must fill the horizon before melody/pedal query it, even if
    // nodes were imported or added in a different order.
    this.rts.forEach((rt) => {
      if (rt.node.type === "scale") rt.tick?.(until);
    });
    this.rts.forEach((rt) => {
      if (rt.node.type === "chords") rt.tick?.(until);
    });
    this.rts.forEach((rt) => {
      if (rt.node.type !== "scale" && rt.node.type !== "chords") rt.tick?.(until);
    });
    // Load metrics ~once a second onto every output node's status line.
    if (++this.tickCount % 7 === 0) {
      let voices = 0;
      let oscillators = 0;
      const outputs: string[] = [];
      for (const rt of this.rts.values()) {
        if (rt instanceof OrganRuntimeNode) {
          voices += rt.active;
          oscillators += rt.oscLoad;
          // КАЧЕСТВО=АВТО consumes the same once-a-second evaluation:
          // no extra timer, and changes affect only future voices.
          const budget = rt.effectiveQuality().osc;
          rt.updateAutoQuality(
            this.scheduler.lagEmaMs,
            budget > 0 ? rt.oscLoad / budget : 0,
          );
        } else if (rt instanceof OutputRuntimeNode) {
          outputs.push(rt.node.id);
        }
      }
      const snap = this.scheduler.snapshot();
      const msg = formatLoadStats(
        voices,
        oscillators,
        Math.round(snap.lagEmaMs),
        Math.round(snap.peakGapMs),
      );
      for (const id of outputs) this.notify(id, msg, this.ctx.currentTime);
    }
  }

  emit(fromId: string, ev: NoteEv, t: number): void {
    for (const edge of this.graphEdges) {
      if (edge.from === fromId) this.rts.get(edge.to)?.receive?.(ev, t);
    }
    // Only original generators, not processors such as doubler: the latter
    // can also be driven by external MIDI and would otherwise echo input.
    const source = this.graphNodes.find((node) => node.id === fromId);
    if (source && ["melody", "chords", "pedal"].includes(source.type)) {
      for (const fn of this.noteListeners) fn(fromId, ev, t);
    }
  }

  /**
   * Subscribe to original generator note events (melody, chords, pedal). Returns an unsubscribe function. Listeners must be cheap:
   * they run synchronously inside the scheduler tick.
   */
  addNoteListener(fn: NoteListener): () => void {
    this.noteListeners.add(fn);
    return () => {
      this.noteListeners.delete(fn);
    };
  }

  /**
   * External note input (Web MIDI): deliver a note to every node that
   * accepts note events, as if it came from a generator upstream of it.
   * `t` defaults to now; nodes that only listen to `note` cables also get
   * the event through their own `receive`, which is exactly the internal path.
   */
  emitNotes(midi: number, dur: number, vel: number, t?: number): void {
    const ev: NoteEv = { midi, dur, vel };
    const when = t ?? this.ctx?.currentTime ?? 0;
    for (const rt of this.rts.values()) {
      // Only nodes with a `note` input are note targets; sending events to
      // filters/outputs would be meaningless work on every key press.
      if (NODE_DEFS[rt.node.type].input !== "note") continue;
      rt.receive?.(ev, when);
    }
  }

  scaleFor(id: string): ScaleLike | null {
    for (const edge of this.graphEdges) {
      if (edge.to === id) {
        const rt = this.rts.get(edge.from);
        if (rt instanceof ScaleRuntimeNode) return rt;
      }
    }
    return null;
  }

  at(t: number, fn: () => void): void {
    const ctx = this.ctx;
    const ms = ctx ? Math.max(0, (t - ctx.currentTime) * 1000) : 0;
    window.setTimeout(fn, ms);
  }

  notify(id: string, msg: string, t: number): void {
    this.at(t, () => this.subs.get(id)?.forEach((fn) => fn(msg)));
  }

  /** Subscribe to a node's status line. Returns an unsubscribe function. */
  subscribe(id: string, fn: Subscriber): () => void {
    let set = this.subs.get(id);
    if (!set) this.subs.set(id, (set = new Set()));
    set.add(fn);
    return () => {
      set.delete(fn);
    };
  }

  /** Analyser of a node that exposes one (output and visual nodes). */
  analyser(id: string): AnalyserNode | null {
    return this.rts.get(id)?.analyserNode ?? null;
  }

  /** Separate left/right analysers for level and phase visual nodes. */
  analyserPair(id: string): [AnalyserNode, AnalyserNode] | null {
    return this.rts.get(id)?.analyserPair ?? null;
  }
}

/** Application-wide engine instance (composition root: `App`). */
export const engine = new Engine();
