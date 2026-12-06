import { mulberry32 } from "../../src/lib/rng";
import type { EnginePort, NoteEv, ScaleLike } from "../../src/audio/types";

/**
 * Minimal fake WebAudio implementation for unit tests.
 *
 * It records connections and parameter automation so engine/node tests can
 * assert wiring and envelopes without a real `AudioContext` (jsdom has none).
 */

export interface FakeAutomationEvent {
  method: string;
  value: number;
  time: number;
  tau?: number;
}

export class FakeAudioParam {
  value: number;
  /** Automation calls in order, for envelope assertions in tests. */
  events: FakeAutomationEvent[] = [];
  constructor(initial = 0) {
    this.value = initial;
  }
  setValueAtTime(value: number, time = 0): this {
    this.value = value;
    this.events.push({ method: "setValueAtTime", value, time });
    return this;
  }
  linearRampToValueAtTime(value: number, time = 0): this {
    this.value = value;
    this.events.push({ method: "linearRampToValueAtTime", value, time });
    return this;
  }
  exponentialRampToValueAtTime(value: number, time = 0): this {
    this.value = value;
    this.events.push({ method: "exponentialRampToValueAtTime", value, time });
    return this;
  }
  setTargetAtTime(value: number, time = 0, tau = 0): this {
    this.value = value;
    this.events.push({ method: "setTargetAtTime", value, time, tau });
    return this;
  }
  cancelScheduledValues(time = 0): this {
    this.events.push({ method: "cancelScheduledValues", value: 0, time });
    return this;
  }
}

export class FakeAudioBuffer {
  channels: Float32Array[];
  length: number;
  sampleRate: number;
  constructor(channels: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: channels }, () => new Float32Array(length));
  }
  getChannelData(channel: number): Float32Array {
    return this.channels[channel] ?? new Float32Array(0);
  }
}

export class FakePeriodicWave {
  real: Float32Array;
  imag: Float32Array;
  constructor(real: Float32Array, imag: Float32Array) {
    this.real = real;
    this.imag = imag;
  }
}

export class FakeNode {
  context: FakeAudioContext;
  connections: FakeNode[] = [];
  disconnectCalls: (FakeNode | undefined)[] = [];
  constructor(context: FakeAudioContext) {
    this.context = context;
  }
  connect(destination?: FakeNode): FakeNode {
    if (destination) {
      this.connections.push(destination);
      this.context.allConnections.push([this, destination]);
      return destination;
    }
    return this;
  }
  disconnect(destination?: FakeNode): void {
    this.disconnectCalls.push(destination);
    if (destination) {
      this.connections = this.connections.filter((c) => c !== destination);
      this.context.allConnections = this.context.allConnections.filter(
        ([a, b]) => !(a === this && b === destination),
      );
    } else {
      this.connections = [];
    }
  }
}

export class FakeGainNode extends FakeNode {
  gain = new FakeAudioParam(1);
}

export class FakeBiquadFilterNode extends FakeNode {
  type = "lowpass";
  frequency = new FakeAudioParam(1000);
  Q = new FakeAudioParam(1);
  detune = new FakeAudioParam(0);
  gain = new FakeAudioParam(0);
}

export class FakeOscillatorNode extends FakeNode {
  type = "sine";
  frequency = new FakeAudioParam(440);
  detune = new FakeAudioParam(0);
  onended: (() => void) | null = null;
  wave: FakePeriodicWave | null = null;
  startCalls: (number | undefined)[] = [];
  stopCalls: (number | undefined)[] = [];
  setPeriodicWave(wave: PeriodicWave): void {
    this.wave = wave as unknown as FakePeriodicWave;
  }
  start(when?: number): void {
    this.startCalls.push(when);
  }
  stop(when?: number): void {
    this.stopCalls.push(when);
  }
}

export class FakeDelayNode extends FakeNode {
  delayTime = new FakeAudioParam(0);
}

export class FakeConvolverNode extends FakeNode {
  buffer: FakeAudioBuffer | null = null;
}

export class FakeAnalyserNode extends FakeNode {
  fftSize = 0;
  smoothingTimeConstant = 0;
  get frequencyBinCount(): number {
    return this.fftSize / 2;
  }
  getByteFrequencyData(array: Uint8Array): void {
    array.fill(0);
  }
  getByteTimeDomainData(array: Uint8Array): void {
    array.fill(128);
  }
}

export class FakeDynamicsCompressorNode extends FakeNode {
  threshold = new FakeAudioParam(-24);
  knee = new FakeAudioParam(30);
  ratio = new FakeAudioParam(12);
  attack = new FakeAudioParam(0.003);
  release = new FakeAudioParam(0.25);
  reduction = new FakeAudioParam(0);
}

export class FakeStereoPannerNode extends FakeNode {
  pan = new FakeAudioParam(0);
}

export class FakeWaveShaperNode extends FakeNode {
  curve: Float32Array | null = null;
  oversample: string = "none";
}

export class FakeChannelSplitterNode extends FakeNode {
  numberOfOutputs = 2;
}

export class FakeChannelMergerNode extends FakeNode {
  numberOfInputs = 2;
}

export class FakeBufferSourceNode extends FakeNode {
  buffer: FakeAudioBuffer | null = null;
  onended: (() => void) | null = null;
  startCalls: [number | undefined, number | undefined][] = [];
  stopCalls: (number | undefined)[] = [];
  start(when?: number, offset?: number): void {
    this.startCalls.push([when, offset]);
  }
  stop(when?: number): void {
    this.stopCalls.push(when);
  }
}

export class FakeAudioContext {
  currentTime = 0;
  sampleRate = 48000;
  destination: FakeNode;
  allConnections: [FakeNode, FakeNode][] = [];
  gains: FakeGainNode[] = [];
  filters: FakeBiquadFilterNode[] = [];
  oscillators: FakeOscillatorNode[] = [];
  delays: FakeDelayNode[] = [];
  convolvers: FakeConvolverNode[] = [];
  analysers: FakeAnalyserNode[] = [];
  bufferSources: FakeBufferSourceNode[] = [];
  compressors: FakeDynamicsCompressorNode[] = [];
  panners: FakeStereoPannerNode[] = [];
  shapers: FakeWaveShaperNode[] = [];
  splitters: FakeChannelSplitterNode[] = [];
  mergers: FakeChannelMergerNode[] = [];
  resumed = false;
  closed = false;

  constructor() {
    this.destination = new FakeNode(this);
  }
  createGain(): FakeGainNode {
    const node = new FakeGainNode(this);
    this.gains.push(node);
    return node;
  }
  createBiquadFilter(): FakeBiquadFilterNode {
    const node = new FakeBiquadFilterNode(this);
    this.filters.push(node);
    return node;
  }
  createOscillator(): FakeOscillatorNode {
    const node = new FakeOscillatorNode(this);
    this.oscillators.push(node);
    return node;
  }
  createDelay(): FakeDelayNode {
    const node = new FakeDelayNode(this);
    this.delays.push(node);
    return node;
  }
  createConvolver(): FakeConvolverNode {
    const node = new FakeConvolverNode(this);
    this.convolvers.push(node);
    return node;
  }
  createAnalyser(): FakeAnalyserNode {
    const node = new FakeAnalyserNode(this);
    this.analysers.push(node);
    return node;
  }
  createBuffer(channels: number, length: number, sampleRate: number): FakeAudioBuffer {
    return new FakeAudioBuffer(channels, length, sampleRate);
  }
  createPeriodicWave(real: Float32Array, imag: Float32Array): FakePeriodicWave {
    return new FakePeriodicWave(real, imag);
  }
  createDynamicsCompressor(): FakeDynamicsCompressorNode {
    const node = new FakeDynamicsCompressorNode(this);
    this.compressors.push(node);
    return node;
  }
  createBufferSource(): FakeBufferSourceNode {
    const node = new FakeBufferSourceNode(this);
    this.bufferSources.push(node);
    return node;
  }
  createStereoPanner(): FakeStereoPannerNode {
    const node = new FakeStereoPannerNode(this);
    this.panners.push(node);
    return node;
  }
  createWaveShaper(): FakeWaveShaperNode {
    const node = new FakeWaveShaperNode(this);
    this.shapers.push(node);
    return node;
  }
  createChannelSplitter(): FakeChannelSplitterNode {
    const node = new FakeChannelSplitterNode(this);
    this.splitters.push(node);
    return node;
  }
  createChannelMerger(): FakeChannelMergerNode {
    const node = new FakeChannelMergerNode(this);
    this.mergers.push(node);
    return node;
  }
  resume(): Promise<void> {
    this.resumed = true;
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.closed = true;
    return Promise.resolve();
  }
  /** Cast to the real `AudioContext` type for production code under test. */
  asAudioContext(): AudioContext {
    return this as unknown as AudioContext;
  }
}

export interface CapturedEmit {
  from: string;
  ev: NoteEv;
  t: number;
}

export interface CapturedNotify {
  id: string;
  msg: string;
  t: number;
}

export interface StubEngine extends EnginePort {
  fakeCtx: FakeAudioContext;
  emits: CapturedEmit[];
  notifies: CapturedNotify[];
  scheduled: { t: number; fn: () => void }[];
  scaleResult: ScaleLike | null;
}

/** Engine stub with seeded RNG and captured emit/notify/at calls. */
export function makeStubEngine(seed = 42): StubEngine {
  const fakeCtx = new FakeAudioContext();
  const stub: StubEngine = {
    fakeCtx,
    emits: [],
    notifies: [],
    scheduled: [],
    scaleResult: null,
    ctx: fakeCtx.asAudioContext(),
    master: fakeCtx.createGain() as unknown as GainNode,
    noise: fakeCtx.createBuffer(1, 4800, 48000) as unknown as AudioBuffer,
    rng: mulberry32(seed),
    emit(from, ev, t) {
      stub.emits.push({ from, ev, t });
    },
    notify(id, msg, t) {
      stub.notifies.push({ id, msg, t });
    },
    at(t, fn) {
      stub.scheduled.push({ t, fn });
    },
    scaleFor() {
      return stub.scaleResult;
    },
  };
  return stub;
}
