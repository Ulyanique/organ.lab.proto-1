import { GEdge, GNode, Params, PITCHES, SCALES } from "../graph/defs";

/* ------------------------------------------------------------------ */
/*  утилиты                                                            */
/* ------------------------------------------------------------------ */

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const pcName = (m: number) => PITCHES[((m % 12) + 12) % 12];
const noteName = (m: number) => pcName(m) + (Math.floor(m / 12) - 1);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const num = (p: Params, k: string) => Number(p[k]);
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII"];

export interface NoteEv {
  midi: number;
  dur: number;
  vel: number;
}

type Sub = (msg: string) => void;

/* ------------------------------------------------------------------ */
/*  базовый класс рантайм-ноды                                         */
/* ------------------------------------------------------------------ */

abstract class RT {
  audioIn?: AudioNode;
  audioOut?: AudioNode;
  constructor(protected eng: Engine, public node: GNode) {}
  protected get ctx(): AudioContext {
    return this.eng.ctx!;
  }
  abstract update(p: Params): void;
  tick?(until: number): void;
  receive?(ev: NoteEv, t: number): void;
  dispose(): void {
    try {
      this.audioOut?.disconnect();
      this.audioIn?.disconnect();
    } catch {
      /* ignore */
    }
  }
}

/* ------------------------------------------------------------------ */
/*  ГАММА                                                              */
/* ------------------------------------------------------------------ */

class ScaleRT extends RT {
  basePc = 0;
  shift = 0;
  iv: number[] = SCALES.phrygian.iv;
  modeKey = "phrygian";
  chordDeg = 0;
  drift = 0;
  nextDrift: number;

  constructor(eng: Engine, node: GNode) {
    super(eng, node);
    this.nextDrift = this.ctx.currentTime + rnd(25, 50);
    this.update(node.params);
  }

  get pc() {
    return (((this.basePc + this.shift) % 12) + 12) % 12;
  }

  midi(n: number) {
    const i = ((n % 7) + 7) % 7;
    const o = Math.floor(n / 7);
    return 36 + this.pc + this.iv[i] + 12 * o;
  }

  label() {
    return `${PITCHES[this.pc]} ${SCALES[this.modeKey].label}`;
  }

  update(p: Params) {
    const root = num(p, "root");
    if (root !== this.basePc) {
      this.basePc = root;
      this.shift = 0;
    }
    this.modeKey = SCALES[p.mode as string] ? (p.mode as string) : "phrygian";
    this.iv = SCALES[this.modeKey].iv;
    this.drift = num(p, "drift");
    this.eng.notify(this.node.id, this.label(), this.ctx.currentTime);
  }

  tick() {
    const now = this.ctx.currentTime;
    if (now < this.nextDrift) return;
    this.nextDrift = now + rnd(30, 70);
    if (Math.random() >= this.drift) return;
    if (this.shift !== 0 && Math.random() < 0.45) {
      this.shift = 0;
    } else {
      const moves = [7, 5, 11, 1, 10];
      this.shift = (this.shift + moves[Math.floor(Math.random() * moves.length)]) % 12;
    }
    this.eng.notify(this.node.id, this.label(), now + 0.1);
  }
}

/* ------------------------------------------------------------------ */
/*  АККОРДЫ                                                            */
/* ------------------------------------------------------------------ */

const TRANS = [
  [0, 2, 1, 3, 3, 3, 2],
  [4, 0, 0, 1, 1, 1, 1],
  [2, 0, 0, 2, 2, 3, 1],
  [4, 1, 1, 0, 3, 2, 1],
  [4, 1, 1, 2, 0, 3, 1],
  [3, 2, 1, 3, 2, 0, 2],
  [4, 1, 1, 2, 2, 2, 0],
];

function pickWeighted(weights: number[]): number {
  const sum = weights.reduce((a, b) => a + b, 0);
  let x = Math.random() * sum;
  for (let i = 0; i < weights.length; i++) {
    x -= weights[i];
    if (x <= 0) return i;
  }
  return weights.length - 1;
}

class ChordsRT extends RT {
  p: Params = {};
  next: number;
  deg = 0;
  first = true;

  constructor(eng: Engine, node: GNode) {
    super(eng, node);
    this.next = this.ctx.currentTime + 0.6;
    this.update(node.params);
  }
  update(p: Params) {
    this.p = p;
  }
  tick(until: number) {
    const sc = this.eng.scaleFor(this.node.id);
    const now = this.ctx.currentTime;
    if (!sc) {
      this.next = Math.max(this.next, now + 0.2);
      return;
    }
    if (this.next < now) this.next = now + 0.1;
    while (this.next < until) {
      const t = this.next;
      const p = this.p;
      const deg = this.first ? 0 : pickWeighted(TRANS[this.deg]);
      this.first = false;
      this.deg = deg;
      const len = num(p, "length");
      const base = 7 * num(p, "octave");
      let degs: number[];
      switch (p.voicing) {
        case "fifths":
          degs = [deg, deg + 4, deg + 7];
          break;
        case "sevenths":
          degs = [deg, deg + 2, deg + 4, deg + 6];
          break;
        case "ninths":
          degs = [deg, deg + 4, deg + 6, deg + 8];
          break;
        case "sus":
          degs = [deg, deg + 3, deg + 4, deg + 7];
          break;
        default:
          degs = [deg, deg + 2, deg + 4, deg + 7];
      }
      const notes = degs.map((d) => sc.midi(d + base));
      const spread = num(p, "spread");
      const level = num(p, "level");
      notes.forEach((m, i) => {
        this.eng.emit(
          this.node.id,
          { midi: m, dur: len * 1.1 + 1, vel: level * rnd(0.8, 1.2) },
          t + (i === 0 ? 0 : spread * rnd(0.3, 1) * i)
        );
      });
      this.eng.at(t, () => {
        sc.chordDeg = deg;
      });
      this.eng.notify(
        this.node.id,
        `${ROMAN[deg]} · ${notes.map(pcName).join(" ")}`,
        t
      );
      this.next = t + len * rnd(0.85, 1.15);
    }
  }
}

/* ------------------------------------------------------------------ */
/*  МЕЛОДИЯ                                                            */
/* ------------------------------------------------------------------ */

const STEP_W = [0.4, 3, 1.6, 0.7, 0.4];

class MelodyRT extends RT {
  p: Params = {};
  next: number;
  pos = 4;
  count = 0;
  phrase = 5;

  constructor(eng: Engine, node: GNode) {
    super(eng, node);
    this.next = this.ctx.currentTime + 5;
    this.update(node.params);
  }
  update(p: Params) {
    this.p = p;
  }
  pick(chordDeg: number) {
    const range = num(this.p, "range");
    const chord = [chordDeg % 7, (chordDeg + 2) % 7, (chordDeg + 4) % 7];
    const cands: number[] = [];
    const ws: number[] = [];
    for (let step = -4; step <= 4; step++) {
      const pos = this.pos + step;
      let w = STEP_W[Math.abs(step)];
      if (pos < 0 || pos > range) w *= 0.03;
      const m = ((pos % 7) + 7) % 7;
      if (chord.includes(m)) w *= 3;
      if (m === 0) w *= 1.4;
      const c = (pos - range / 2) / (range * 0.7);
      w *= Math.exp(-c * c);
      cands.push(pos);
      ws.push(w);
    }
    this.pos = cands[pickWeighted(ws)];
    return this.pos;
  }
  tick(until: number) {
    const sc = this.eng.scaleFor(this.node.id);
    const now = this.ctx.currentTime;
    if (!sc) {
      this.next = Math.max(this.next, now + 0.2);
      return;
    }
    if (this.next < now) this.next = now + 0.1;
    while (this.next < until) {
      const t = this.next;
      const p = this.p;
      const pace = num(p, "pace");
      this.count++;
      if (Math.random() >= num(p, "rest")) {
        const pos = this.pick(sc.chordDeg);
        const midi = sc.midi(pos + 7 * num(p, "octave"));
        this.eng.emit(
          this.node.id,
          {
            midi,
            dur: pace * num(p, "hold") * rnd(0.8, 1.4),
            vel: num(p, "level") * rnd(0.7, 1.2),
          },
          t
        );
        this.eng.notify(this.node.id, noteName(midi), t);
      }
      let gap = pace * rnd(0.55, 1.45);
      if (this.count % this.phrase === 0) {
        gap += pace * rnd(1.5, 4);
        this.phrase = 4 + Math.floor(Math.random() * 6);
      }
      this.next = t + gap;
    }
  }
}

/* ------------------------------------------------------------------ */
/*  ПЕДАЛЬ                                                             */
/* ------------------------------------------------------------------ */

class PedalRT extends RT {
  p: Params = {};
  next: number;

  constructor(eng: Engine, node: GNode) {
    super(eng, node);
    this.next = this.ctx.currentTime + 0.4;
    this.update(node.params);
  }
  update(p: Params) {
    this.p = p;
  }
  tick(until: number) {
    const sc = this.eng.scaleFor(this.node.id);
    const now = this.ctx.currentTime;
    if (!sc) {
      this.next = Math.max(this.next, now + 0.2);
      return;
    }
    if (this.next < now) this.next = now + 0.1;
    while (this.next < until) {
      const t = this.next;
      const p = this.p;
      const len = num(p, "length");
      const deg = Math.random() < num(p, "follow") ? sc.chordDeg : 0;
      const degs =
        p.tone === "root" ? [deg] : p.tone === "fifth" ? [deg + 4] : [deg, deg + 4];
      const notes = degs.map((d) => sc.midi(d) + 12);
      notes.forEach((m, i) =>
        this.eng.emit(
          this.node.id,
          { midi: m, dur: len * 1.3 + 1, vel: num(p, "level") * rnd(0.85, 1.1) },
          t + i * rnd(0.5, 2)
        )
      );
      this.eng.notify(this.node.id, notes.map(noteName).join(" "), t);
      this.next = t + len;
    }
  }
}

/* ------------------------------------------------------------------ */
/*  ДУБЛЁР                                                             */
/* ------------------------------------------------------------------ */

class DoublerRT extends RT {
  p: Params = {};
  constructor(eng: Engine, node: GNode) {
    super(eng, node);
    this.update(node.params);
  }
  update(p: Params) {
    this.p = p;
  }
  receive(ev: NoteEv, t: number) {
    this.eng.emit(this.node.id, ev, t);
    if (Math.random() >= num(this.p, "chance")) return;
    const midi = ev.midi + num(this.p, "interval");
    const lag = num(this.p, "lag");
    this.eng.emit(
      this.node.id,
      { midi, dur: ev.dur, vel: ev.vel * num(this.p, "level") },
      t + lag
    );
    this.eng.notify(this.node.id, noteName(midi), t + lag);
  }
}

/* ------------------------------------------------------------------ */
/*  ОРГАН                                                              */
/* ------------------------------------------------------------------ */

// дроулбары: 16', 8', 5⅓', 4', 2⅔', 2', 1⅗', 1'
const REGS: Record<string, number[]> = {
  principal: [0, 8, 0, 6, 0, 4, 0, 2],
  diapason: [6, 8, 2, 5, 0, 2, 0, 0],
  bourdon: [8, 5, 0, 1, 0, 0, 0, 0],
  flute: [2, 8, 0, 3, 0, 1, 0, 0],
  reed: [4, 8, 6, 8, 6, 7, 5, 4],
  plenum: [8, 8, 5, 7, 4, 6, 3, 4],
};
const HARM = [1, 2, 3, 4, 6, 8, 10, 16];

class OrganRT extends RT {
  p: Params = {};
  bus: GainNode;
  filt: BiquadFilterNode;
  trem: GainNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
  out: GainNode;
  waves = new Map<string, PeriodicWave>();
  active = 0;

  constructor(eng: Engine, node: GNode) {
    super(eng, node);
    const c = this.ctx;
    this.bus = c.createGain();
    this.filt = c.createBiquadFilter();
    this.filt.type = "lowpass";
    this.filt.Q.value = 0.5;
    this.trem = c.createGain();
    this.lfo = c.createOscillator();
    this.lfo.frequency.value = 4.6;
    this.lfoGain = c.createGain();
    this.out = c.createGain();
    this.bus.connect(this.filt).connect(this.trem).connect(this.out);
    this.lfo.connect(this.lfoGain).connect(this.trem.gain);
    this.lfo.start();
    this.audioOut = this.out;
    this.update(node.params);
  }

  wave(reg: string) {
    let w = this.waves.get(reg);
    if (!w) {
      const bars = REGS[reg] ?? REGS.diapason;
      const real = new Float32Array(18);
      const imag = new Float32Array(18);
      bars.forEach((b, i) => {
        imag[HARM[i]] = b / 8;
      });
      w = this.ctx.createPeriodicWave(real, imag);
      this.waves.set(reg, w);
    }
    return w;
  }

  update(p: Params) {
    this.p = p;
    const t = this.ctx.currentTime;
    this.filt.frequency.setTargetAtTime(num(p, "bright"), t, 0.05);
    const depth = num(p, "trem") * 0.3;
    this.trem.gain.setTargetAtTime(1 - depth, t, 0.05);
    this.lfoGain.gain.setTargetAtTime(depth, t, 0.05);
    this.out.gain.setTargetAtTime(num(p, "level"), t, 0.05);
  }

  receive(ev: NoteEv, t: number) {
    if (this.active >= 36) return;
    const c = this.ctx;
    const p = this.p;
    const f = mtof(ev.midi) / 2; // база — 16'
    const wave = this.wave(p.reg as string);
    const atk = Math.max(0.02, num(p, "attack"));
    const rel = Math.max(0.1, num(p, "release"));
    const amp = 0.17 * ev.vel;
    const end = t + Math.max(ev.dur, atk + 0.1);

    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(amp, t + atk);
    g.gain.setValueAtTime(amp, end);
    g.gain.setTargetAtTime(0, end, rel / 4);
    g.connect(this.bus);

    const stopAt = end + rel * 1.6 + 0.2;
    const mkOsc = (detune: number, gain: number) => {
      const o = c.createOscillator();
      o.setPeriodicWave(wave);
      o.frequency.value = f;
      o.detune.value = detune;
      const og = c.createGain();
      og.gain.value = gain;
      o.connect(og).connect(g);
      o.start(t);
      o.stop(stopAt);
      return o;
    };
    const o1 = mkOsc(rnd(-2, 2), 1);
    mkOsc(rnd(3, 7), 0.55);

    this.active++;
    o1.onended = () => {
      this.active--;
      g.disconnect();
    };
    this.eng.notify(this.node.id, `ГОЛОСОВ ${this.active}`, t);

    const chiff = num(p, "chiff");
    if (chiff > 0.02) {
      const src = c.createBufferSource();
      src.buffer = this.eng.noise;
      const bp = c.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = Math.min(9000, mtof(ev.midi) * 2);
      bp.Q.value = 3;
      const cg = c.createGain();
      cg.gain.setValueAtTime(0, t);
      cg.gain.linearRampToValueAtTime(chiff * 0.35 * ev.vel, t + Math.min(0.03, atk));
      cg.gain.setTargetAtTime(0, t + 0.03, 0.08);
      src.connect(bp).connect(cg).connect(this.bus);
      src.start(t, Math.random() * 0.5);
      src.stop(t + 0.7);
      src.onended = () => cg.disconnect();
    }
  }

  dispose() {
    try {
      this.lfo.stop();
    } catch {
      /* ignore */
    }
    super.dispose();
  }
}

/* ------------------------------------------------------------------ */
/*  ФИЛЬТР                                                             */
/* ------------------------------------------------------------------ */

class FilterRT extends RT {
  f: BiquadFilterNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
  constructor(eng: Engine, node: GNode) {
    super(eng, node);
    const c = this.ctx;
    this.f = c.createBiquadFilter();
    this.f.type = "lowpass";
    this.lfo = c.createOscillator();
    this.lfoGain = c.createGain();
    this.lfo.connect(this.lfoGain).connect(this.f.detune);
    this.lfo.start();
    this.audioIn = this.f;
    this.audioOut = this.f;
    this.update(node.params);
  }
  update(p: Params) {
    const t = this.ctx.currentTime;
    this.f.frequency.setTargetAtTime(num(p, "cutoff"), t, 0.05);
    this.f.Q.setTargetAtTime(num(p, "q"), t, 0.05);
    this.lfoGain.gain.setTargetAtTime(num(p, "sweep") * 600, t, 0.05);
    this.lfo.frequency.setTargetAtTime(num(p, "rate"), t, 0.05);
  }
  dispose() {
    try {
      this.lfo.stop();
    } catch {
      /* ignore */
    }
    super.dispose();
  }
}

/* ------------------------------------------------------------------ */
/*  ЭХО                                                                */
/* ------------------------------------------------------------------ */

class DelayRT extends RT {
  inp: GainNode;
  out: GainNode;
  dry: GainNode;
  wet: GainNode;
  d: DelayNode;
  fb: GainNode;
  tone: BiquadFilterNode;
  constructor(eng: Engine, node: GNode) {
    super(eng, node);
    const c = this.ctx;
    this.inp = c.createGain();
    this.out = c.createGain();
    this.dry = c.createGain();
    this.wet = c.createGain();
    this.d = c.createDelay(4);
    this.fb = c.createGain();
    this.tone = c.createBiquadFilter();
    this.tone.type = "lowpass";
    this.inp.connect(this.dry).connect(this.out);
    this.inp.connect(this.d);
    this.d.connect(this.tone);
    this.tone.connect(this.fb).connect(this.d);
    this.tone.connect(this.wet).connect(this.out);
    this.audioIn = this.inp;
    this.audioOut = this.out;
    this.update(node.params);
  }
  update(p: Params) {
    const t = this.ctx.currentTime;
    const mix = num(p, "mix");
    this.d.delayTime.setTargetAtTime(num(p, "time"), t, 0.3);
    this.fb.gain.setTargetAtTime(num(p, "feedback"), t, 0.05);
    this.tone.frequency.setTargetAtTime(num(p, "tone"), t, 0.05);
    this.wet.gain.setTargetAtTime(mix, t, 0.05);
    this.dry.gain.setTargetAtTime(1 - mix * 0.4, t, 0.05);
  }
}

/* ------------------------------------------------------------------ */
/*  РЕВЕРБ                                                             */
/* ------------------------------------------------------------------ */

class ReverbRT extends RT {
  inp: GainNode;
  out: GainNode;
  dry: GainNode;
  wet: GainNode;
  conv: ConvolverNode;
  irKey = "";
  timer?: number;
  constructor(eng: Engine, node: GNode) {
    super(eng, node);
    const c = this.ctx;
    this.inp = c.createGain();
    this.out = c.createGain();
    this.dry = c.createGain();
    this.wet = c.createGain();
    this.conv = c.createConvolver();
    this.inp.connect(this.dry).connect(this.out);
    this.inp.connect(this.conv).connect(this.wet).connect(this.out);
    this.audioIn = this.inp;
    this.audioOut = this.out;
    this.makeIR(num(node.params, "decay"), num(node.params, "damp"));
    this.update(node.params);
  }
  makeIR(decay: number, damp: number) {
    const key = `${decay}|${damp}`;
    if (key === this.irKey) return;
    this.irKey = key;
    const c = this.ctx;
    const sr = c.sampleRate;
    const len = Math.floor(sr * decay);
    const buf = c.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let y = 0;
      for (let i = 0; i < len; i++) {
        const x = i / len;
        const env = Math.exp(-6.9 * x) * Math.min(1, i / (sr * 0.02));
        const a = Math.max(0.03, 1 - damp * (0.55 + 0.42 * x));
        y += a * ((Math.random() * 2 - 1) - y);
        d[i] = y * env;
      }
    }
    this.conv.buffer = buf;
  }
  update(p: Params) {
    const t = this.ctx.currentTime;
    const mix = num(p, "mix");
    this.wet.gain.setTargetAtTime(mix * 1.4, t, 0.05);
    this.dry.gain.setTargetAtTime(1 - mix * 0.5, t, 0.05);
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (this.eng.ctx === this.ctx) this.makeIR(num(p, "decay"), num(p, "damp"));
    }, 250);
  }
  dispose() {
    window.clearTimeout(this.timer);
    super.dispose();
  }
}

/* ------------------------------------------------------------------ */
/*  ВЫХОД                                                              */
/* ------------------------------------------------------------------ */

class OutputRT extends RT {
  gain: GainNode;
  comp: DynamicsCompressorNode;
  analyser: AnalyserNode;
  constructor(eng: Engine, node: GNode) {
    super(eng, node);
    const c = this.ctx;
    this.gain = c.createGain();
    this.comp = c.createDynamicsCompressor();
    this.comp.threshold.value = -20;
    this.comp.ratio.value = 3;
    this.comp.attack.value = 0.05;
    this.comp.release.value = 0.4;
    this.analyser = c.createAnalyser();
    this.analyser.fftSize = 2048;
    this.gain.connect(this.comp).connect(this.analyser).connect(eng.master!);
    this.audioIn = this.gain;
    this.update(node.params);
  }
  update(p: Params) {
    this.gain.gain.setTargetAtTime(num(p, "volume"), this.ctx.currentTime, 0.05);
  }
  dispose() {
    try {
      this.analyser.disconnect();
    } catch {
      /* ignore */
    }
    super.dispose();
  }
}

function createRT(eng: Engine, n: GNode): RT {
  switch (n.type) {
    case "scale":
      return new ScaleRT(eng, n);
    case "chords":
      return new ChordsRT(eng, n);
    case "melody":
      return new MelodyRT(eng, n);
    case "pedal":
      return new PedalRT(eng, n);
    case "doubler":
      return new DoublerRT(eng, n);
    case "organ":
      return new OrganRT(eng, n);
    case "filter":
      return new FilterRT(eng, n);
    case "delay":
      return new DelayRT(eng, n);
    case "reverb":
      return new ReverbRT(eng, n);
    case "output":
      return new OutputRT(eng, n);
  }
}

/* ------------------------------------------------------------------ */
/*  движок                                                             */
/* ------------------------------------------------------------------ */

export class Engine {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  noise!: AudioBuffer;
  running = false;
  private rts = new Map<string, RT>();
  private nodes: GNode[] = [];
  private edges: GEdge[] = [];
  private conns: [AudioNode, AudioNode][] = [];
  private edgeSig = "";
  private paramSig = new Map<string, string>();
  private timer: number | undefined;
  private subs = new Map<string, Set<Sub>>();

  async start() {
    if (this.running) return;
    const ctx = new AudioContext({ latencyHint: "playback" });
    await ctx.resume();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.setValueAtTime(0, ctx.currentTime);
    this.master.gain.linearRampToValueAtTime(1, ctx.currentTime + 2.5);
    this.master.connect(ctx.destination);

    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    this.running = true;
    this.rts.clear();
    this.paramSig.clear();
    this.conns = [];
    this.edgeSig = "";
    this.sync(this.nodes, this.edges);
    this.timer = window.setInterval(() => this.tick(), 200);
    this.tick();
  }

  stop() {
    if (!this.running || !this.ctx || !this.master) return;
    this.running = false;
    window.clearInterval(this.timer);
    const ctx = this.ctx;
    const now = ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setValueAtTime(this.master.gain.value, now);
    this.master.gain.setTargetAtTime(0, now, 0.3);
    this.rts.forEach((r) => {
      try {
        if (r instanceof OrganRT || r instanceof FilterRT) r.lfo.stop(now + 2);
      } catch {
        /* ignore */
      }
    });
    window.setTimeout(() => ctx.close().catch(() => {}), 2200);
    this.ctx = null;
    this.master = null;
    this.rts.clear();
    this.conns = [];
  }

  sync(nodes: GNode[], edges: GEdge[]) {
    this.nodes = nodes;
    this.edges = edges;
    if (!this.running || !this.ctx) return;

    let changed = false;
    const ids = new Set(nodes.map((n) => n.id));
    for (const [id, rt] of this.rts) {
      if (!ids.has(id)) {
        rt.dispose();
        this.rts.delete(id);
        this.paramSig.delete(id);
        changed = true;
      }
    }
    for (const n of nodes) {
      const sig = JSON.stringify(n.params);
      const rt = this.rts.get(n.id);
      if (!rt) {
        this.rts.set(n.id, createRT(this, n));
        this.paramSig.set(n.id, sig);
        changed = true;
      } else if (this.paramSig.get(n.id) !== sig) {
        this.paramSig.set(n.id, sig);
        rt.node = n;
        rt.update(n.params);
      }
    }
    const esig = edges
      .map((e) => `${e.from}>${e.to}`)
      .sort()
      .join("|");
    if (changed || esig !== this.edgeSig) {
      this.edgeSig = esig;
      this.rewire();
    }
  }

  private rewire() {
    for (const [a, b] of this.conns) {
      try {
        a.disconnect(b);
      } catch {
        /* ignore */
      }
    }
    this.conns = [];
    for (const e of this.edges) {
      const a = this.rts.get(e.from);
      const b = this.rts.get(e.to);
      if (a?.audioOut && b?.audioIn) {
        a.audioOut.connect(b.audioIn);
        this.conns.push([a.audioOut, b.audioIn]);
      }
    }
  }

  private tick() {
    if (!this.ctx) return;
    const until = this.ctx.currentTime + 1.8;
    this.rts.forEach((rt) => rt.tick?.(until));
  }

  emit(from: string, ev: NoteEv, t: number) {
    for (const e of this.edges) {
      if (e.from === from) this.rts.get(e.to)?.receive?.(ev, t);
    }
  }

  scaleFor(id: string): ScaleRT | null {
    for (const e of this.edges) {
      if (e.to === id) {
        const rt = this.rts.get(e.from);
        if (rt instanceof ScaleRT) return rt;
      }
    }
    return null;
  }

  at(t: number, fn: () => void) {
    const ctx = this.ctx;
    const ms = ctx ? Math.max(0, (t - ctx.currentTime) * 1000) : 0;
    window.setTimeout(fn, ms);
  }

  notify(id: string, msg: string, t: number) {
    this.at(t, () => this.subs.get(id)?.forEach((f) => f(msg)));
  }

  subscribe(id: string, fn: Sub) {
    let s = this.subs.get(id);
    if (!s) this.subs.set(id, (s = new Set()));
    s.add(fn);
    return () => {
      s!.delete(fn);
    };
  }

  analyser(id: string): AnalyserNode | null {
    const rt = this.rts.get(id);
    return rt instanceof OutputRT ? rt.analyser : null;
  }
}

export const engine = new Engine();
