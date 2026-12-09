import type { GNode, Params } from "../../core/graph/types";
import type { EnginePort, NoteEv } from "../types";
import { BaseRuntimeNode, num } from "./base";
import { PEDAL_MAX_MIDI } from "../organ/registrations";
import {
  STD_QUALITY,
  QUALITY_PRESETS,
  nextAutoQualityTier,
  type QualityPreset,
  type QualityTier,
} from "../organ/quality";
import {
  windDemandFactor,
  velocityAttack,
  windDemandForVoice,
} from "../organ/voice-model";
import { planVoice } from "../organ/voice-plan";
import { createVoice, type VoiceRec } from "../organ/voice";
import { createChiff } from "../organ/chiff";
import {
  createReflections,
  createRotor,
  type ReflectionNodes,
  type RotorNodes,
} from "../organ/effects";
export type { VoiceRec } from "../organ/voice";

// Preserve the existing public imports while the implementation lives by responsibility.
export * from "../organ/registrations";
export * from "../organ/quality";
export * from "../organ/pipe-speech-profile";
export * from "../organ/voice-model";

const TREMOLO_RATE_HZ = 4.6;
/** Case resonance: peaking-filter centre and low shelf (Hz). */
const BODY_PEAK_HZ = 480;
const BODY_SHELF_HZ = 180;
/** Wind rumble: low-pass corner, peak gain at wind=1, bellows swell rate. */
const WIND_CUTOFF_HZ = 350;
const WIND_GAIN = 0.06;
const WIND_SWELL_HZ = 0.07;

/** Speaker rotation (Leslie): rotation rate, mean horn delay, depth (s). */
const ROTOR_DEPTH_S = 0.0028;

/**
 * ОРГАН — additive pipe voice. Each drawn rank is one oscillator per
 * partial (peak-normalized, so drawbar levels stay comparable), through a
 * case-resonance body, a tremulant, and a continuous wind supply. Strong
 * partials get fixed-detune celeste copies panned left/right (stable
 * beating and stereo width, unlike the old per-note random detune), plus
 * optional chiff (breath) noise per note. After the tremulant the signal
 * splits three ways: dry, a rotating-speaker path (counter-modulated
 * delays + amplitude modulation, L/R in antiphase), and a bank of short
 * feedback delays modelling early reflections in the case/room.
 */
export class OrganRuntimeNode
  extends BaseRuntimeNode
  implements RotorNodes, ReflectionNodes
{
  params: Params = {};
  bus: GainNode;
  filt: BiquadFilterNode;
  bodyPeak: BiquadFilterNode;
  bodyShelf: BiquadFilterNode;
  trem: GainNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
  /** Shared slow bellows sway (one oscillator per organ, not per voice). */
  bellows: OscillatorNode;
  out: GainNode;
  windSrc?: AudioBufferSourceNode;
  windFilt?: BiquadFilterNode;
  windGain?: GainNode;
  windLfo?: OscillatorNode;
  windLfoGain?: GainNode;
  dryGain: GainNode;
  rotorIn!: GainNode;
  rotorDelayL!: DelayNode;
  rotorDelayR!: DelayNode;
  rotorDepthL!: GainNode;
  rotorDepthR!: GainNode;
  rotorAmL!: GainNode;
  rotorAmR!: GainNode;
  rotorAmDepthL!: GainNode;
  rotorAmDepthR!: GainNode;
  rotorGain!: GainNode;
  rotorOsc!: OscillatorNode;
  roomIn!: GainNode;
  roomGain!: GainNode;
  reflDelays: DelayNode[] = [];
  active = 0;
  oscLoad = 0;
  voices: VoiceRec[] = [];
  /** Stateful wind-chest pressure, 1 = fully recovered (release 19). */
  windPressure = 1;
  /** Sum of the demand units of all currently open voices. */
  windDemandUnits = 0;
  private windLastT = 0;
  /** Current КАЧЕСТВО=АВТО step; changed only by the engine's 1 s check. */
  autoTier: QualityTier = "std";
  private autoCalmEvaluations = 0;

  constructor(eng: EnginePort, node: GNode) {
    super(eng, node);
    const c = this.ctx;
    this.bus = c.createGain();
    this.filt = c.createBiquadFilter();
    this.filt.type = "lowpass";
    this.filt.Q.value = 0.5;
    this.bodyPeak = c.createBiquadFilter();
    this.bodyPeak.type = "peaking";
    this.bodyPeak.frequency.value = BODY_PEAK_HZ;
    this.bodyPeak.Q.value = 0.9;
    this.bodyShelf = c.createBiquadFilter();
    this.bodyShelf.type = "lowshelf";
    this.bodyShelf.frequency.value = BODY_SHELF_HZ;
    this.trem = c.createGain();
    this.lfo = c.createOscillator();
    this.lfo.frequency.value = TREMOLO_RATE_HZ;
    this.lfoGain = c.createGain();
    this.out = c.createGain();
    this.bus
      .connect(this.filt)
      .connect(this.bodyPeak)
      .connect(this.bodyShelf)
      .connect(this.trem);
    this.lfo.connect(this.lfoGain).connect(this.trem.gain);
    this.lfo.start();
    // One slow bellows oscillator for the whole organ: per voice it only
    // fed two depth gains, and a 0.1 Hz sway is a property of the shared
    // wind supply, not of an individual pipe. Per-voice copies cost an
    // oscillator each for no audible difference (release 14).
    this.bellows = c.createOscillator();
    this.bellows.frequency.value = 0.13;
    this.bellows.start();
    this.audioOut = this.out;

    // Dry path: tremulant straight to the output.
    this.dryGain = c.createGain();
    this.trem.connect(this.dryGain).connect(this.out);

    // Builders own the signal paths; this node owns their controls and teardown.
    Object.assign(this, createRotor(c, this.trem, this.out));
    Object.assign(this, createReflections(c, this.trem, this.out));

    // Continuous wind supply: looped noise through a low-pass, swelling
    // slowly like bellows. Joins the bus so it shares body and tremulant.
    const noise = eng.noise;
    if (noise) {
      this.windSrc = c.createBufferSource();
      this.windSrc.buffer = noise;
      this.windSrc.loop = true;
      this.windFilt = c.createBiquadFilter();
      this.windFilt.type = "lowpass";
      this.windFilt.frequency.value = WIND_CUTOFF_HZ;
      this.windFilt.Q.value = 0.5;
      this.windGain = c.createGain();
      // Start silent: a GainNode defaults to 1.0, and update()'s
      // setTargetAtTime would ramp down from there — an audible wind burst.
      this.windGain.gain.value = 0;
      this.windLfo = c.createOscillator();
      this.windLfo.frequency.value = WIND_SWELL_HZ;
      this.windLfoGain = c.createGain();
      this.windLfoGain.gain.value = 0;
      this.windSrc.connect(this.windFilt).connect(this.windGain).connect(this.bus);
      this.windLfo.connect(this.windLfoGain).connect(this.windGain.gain);
      this.windSrc.start();
      this.windLfo.start();
    }
    this.update(node.params);
  }

  update(params: Params): void {
    this.params = params;
    const t = this.ctx.currentTime;
    this.filt.frequency.setTargetAtTime(num(params, "bright"), t, 0.05);
    const depth = num(params, "trem") * 0.3;
    this.trem.gain.setTargetAtTime(1 - depth, t, 0.05);
    this.lfoGain.gain.setTargetAtTime(depth, t, 0.05);
    this.out.gain.setTargetAtTime(num(params, "level"), t, 0.05);
    const body = num(params, "body");
    this.bodyPeak.gain.setTargetAtTime(body * 6, t, 0.05);
    this.bodyShelf.gain.setTargetAtTime(body * 4, t, 0.05);
    this.updateWind();
    const rotor = num(params, "rotor");
    this.dryGain.gain.setTargetAtTime(1 - rotor * 0.25, t, 0.05);
    this.rotorIn.gain.setTargetAtTime(rotor * 0.85, t, 0.05);
    this.rotorDepthL.gain.setTargetAtTime(ROTOR_DEPTH_S * (0.3 + rotor), t, 0.05);
    this.rotorDepthR.gain.setTargetAtTime(-ROTOR_DEPTH_S * (0.3 + rotor), t, 0.05);
    this.rotorAmL.gain.setTargetAtTime(0.85, t, 0.05);
    this.rotorAmR.gain.setTargetAtTime(0.85, t, 0.05);
    this.rotorAmDepthL.gain.setTargetAtTime(rotor * 0.3, t, 0.05);
    this.rotorAmDepthR.gain.setTargetAtTime(-rotor * 0.3, t, 0.05);
    this.roomGain.gain.setTargetAtTime(num(params, "room") * 0.5, t, 0.05);
  }

  /**
   * Advance the shared wind-chest state to `toT`. This is a lazy,
   * event-driven reservoir model — updated on note on/off, never by a
   * timer or an audio-rate node. Demand lowers the equilibrium pressure;
   * pressure falls faster than it recovers, as a real chest does when a
   * large chord opens and then the bellows catch up.
   */
  advanceWind(toT: number): number {
    if (!Number.isFinite(toT)) return this.windPressure;
    if (this.windLastT === 0) {
      this.windLastT = toT;
      return this.windPressure;
    }
    if (toT <= this.windLastT) return this.windPressure;
    const dt = Math.min(3, toT - this.windLastT);
    const equilibrium = 1 - Math.min(0.28, Math.max(0, this.windDemandUnits) * 0.016);
    const tau = equilibrium < this.windPressure ? 0.45 : 0.95;
    this.windPressure += (equilibrium - this.windPressure) * (1 - Math.exp(-dt / tau));
    this.windPressure = Math.min(1, Math.max(0.68, this.windPressure));
    this.windLastT = toT;
    return this.windPressure;
  }

  /** Wind noise follows the wind param and how many pipes are open. */
  updateWind(): void {
    if (!this.windGain || !this.windLfoGain) return;
    const t = this.ctx.currentTime;
    this.advanceWind(t);
    const base =
      num(this.params, "wind") *
      WIND_GAIN *
      windDemandFactor(this.active) *
      (1 + (1 - this.windPressure) * 1.1);
    // Prune before re-targeting (release 17): updateWind runs on every
    // note on/off, and an uncancelled setTargetAtTime chain would grow
    // the automation timeline for hours. Freezing the current value and
    // cancelling first keeps it at two events; the trajectory is the
    // same, since setTarget starts from the current value anyway.
    for (const param of [this.windGain.gain, this.windLfoGain.gain]) {
      param.cancelScheduledValues(t);
      param.setValueAtTime(param.value, t);
    }
    this.windGain.gain.setTargetAtTime(base, t, 0.15);
    this.windLfoGain.gain.setTargetAtTime(base * 0.35, t, 0.15);
  }

  /** Feed one periodic load evaluation into КАЧЕСТВО=АВТО. */
  updateAutoQuality(lagMs: number, loadRatio: number): void {
    if (this.params.quality !== "auto") return;
    const next = nextAutoQualityTier(
      this.autoTier,
      lagMs,
      loadRatio,
      this.autoCalmEvaluations,
    );
    this.autoTier = next.tier;
    this.autoCalmEvaluations = next.calmEvaluations;
  }

  /** Preset that newly started voices should use right now. */
  effectiveQuality(): QualityPreset {
    if (this.params.quality === "auto") {
      return QUALITY_PRESETS[this.autoTier] ?? STD_QUALITY;
    }
    return QUALITY_PRESETS[this.params.quality as string] ?? STD_QUALITY;
  }

  /**
   * Fade the oldest sounding voice out in ~40 ms and stop it, freeing
   * budget. Sounding voices are never cut hard — a hard stop at
   * non-zero gain is exactly the click this replaces.
   */
  stealOldest(now: number): boolean {
    const rec = this.voices.find((v) => !v.stolen);
    if (!rec) return false;
    rec.stolen = true;
    this.oscLoad -= rec.cost;
    rec.gain.gain.cancelScheduledValues(now);
    rec.gain.gain.setTargetAtTime(0, now, 0.012);
    for (const osc of rec.oscillators) {
      try {
        osc.stop(now + 0.18);
      } catch {
        /* already stopped */
      }
    }
    return true;
  }

  receive(ev: NoteEv, t: number): void {
    const c = this.ctx;
    const p = this.params;
    const q = this.effectiveQuality();
    const plan = planVoice(ev, p, q);
    if (!plan) return;
    const [f0, pedal, partials, voiceCap, copySet, estOsc] = plan;
    // Active includes voices still fading after a steal. Count only allocated
    // voices against the cap, otherwise one new note steals up to four voices
    // while waiting for onended callbacks. Those fades still count as active
    // for wind/diagnostics and may briefly exceed the physical budget.
    let allocated = this.active - this.voices.filter((v) => v.stolen).length;
    // When a user lowers the cap below the current allocation, let existing
    // voices finish rather than abruptly emptying the texture in one tick.
    if (allocated > voiceCap) return;
    let guard = 0;
    while (allocated >= voiceCap || (allocated >= 4 && this.oscLoad + estOsc > q.osc)) {
      if (guard++ >= 4 || !this.stealOldest(c.currentTime)) return;
      allocated--;
    }
    // Click hardening: the engine schedules 2.4 s ahead; if the main
    // thread stalls, t lands in the past and envelopes would start at
    // peak instantly — a click. Never start a voice in the past.
    const start = Math.max(t, c.currentTime + 0.01);
    const atk = velocityAttack(Math.max(0.02, num(p, "attack")), ev.vel);
    const rel = Math.max(0.1, num(p, "release"));
    // Open this pipe in the shared wind state before sampling pressure:
    // advance with the old load, add this pipe's demand, then take the
    // immediate partial dip toward the new equilibrium. Later pipes in
    // the same chord therefore speak from slightly lower pressure.
    this.advanceWind(start);
    const windDemand = windDemandForVoice(
      ev.midi,
      p.reg as string,
      pedal > 0.01 && ev.midi <= PEDAL_MAX_MIDI,
      ev.vel,
    );
    this.windDemandUnits += windDemand;
    const windEquilibrium = 1 - Math.min(0.28, Math.max(0, this.windDemandUnits) * 0.016);
    this.windPressure += (windEquilibrium - this.windPressure) * 0.32;
    this.windPressure = Math.min(1, Math.max(0.68, this.windPressure));
    const pressure = this.windPressure;
    const rec = createVoice({
      c,
      p,
      rng: this.eng.rng,
      bus: this.bus,
      bellows: this.bellows,
      ev,
      start,
      atk,
      rel,
      pressure,
      f0,
      pedal,
      q,
      partials,
      copySet,
      windDemand,
    });
    const { oscillators } = rec;
    this.voices.push(rec);
    this.active++;
    this.oscLoad += rec.cost;
    this.updateWind();
    let remaining = oscillators.length;
    for (const osc of oscillators) {
      osc.onended = () => {
        remaining--;
        if (remaining === 0 && !rec.released) {
          rec.released = true;
          this.active--;
          if (!rec.stolen) this.oscLoad -= rec.cost;
          const ix = this.voices.indexOf(rec);
          if (ix >= 0) this.voices.splice(ix, 1);
          // Return this pipe's air to the shared chest; pressure then
          // recovers toward equilibrium on the next event (release 19).
          this.advanceWind(this.ctx.currentTime);
          this.windDemandUnits = Math.max(0, this.windDemandUnits - rec.windDemand);
          if (this.windDemandUnits < 1e-9) this.windDemandUnits = 0;
          this.updateWind();
          this.teardownVoice(rec);
        }
      };
    }
    this.eng.notify(
      this.node.id,
      `ГОЛОСОВ ${this.active}/${voiceCap} · ОСЦ ${this.oscLoad}/${q.osc}`,
      t,
    );

    createChiff(
      c,
      p,
      this.eng.rng,
      this.bus,
      this.eng.noise,
      ev,
      start,
      atk,
      f0,
      pressure,
    );
  }

  /**
   * Disconnect a finished voice from the audio graph: every per-voice
   * node (partial gains, bands, formant, pan, shaper, master) plus the
   * shared-bellows taps. Oscillators themselves are single-use and are
   * collected once ended and unreferenced; the next note builds fresh
   * ones — that create/destroy cycle is the WebAudio idiom, and it is
   * what keeps idle voices at exactly zero render cost.
   */
  teardownVoice(rec: VoiceRec): void {
    // Detach this voice's taps from the shared bellows LFO —
    // disconnecting the tap gains alone would leave the shared
    // oscillator connected to dead nodes forever (a slow leak).
    for (const tap of rec.bellowsTaps) {
      try {
        this.bellows.disconnect(tap);
      } catch {
        /* already disconnected */
      }
    }
    for (const n of rec.nodes) n.disconnect();
  }

  shutdown(when: number): void {
    for (const osc of [
      this.lfo,
      this.bellows,
      this.rotorOsc,
      this.windLfo,
      this.windSrc,
    ]) {
      try {
        osc?.stop(when);
      } catch {
        /* already stopped */
      }
    }
  }

  override dispose(): void {
    const now = this.eng.ctx?.currentTime ?? 0;
    // Free every sounding voice immediately: a removed organ must not
    // keep rendering its release tails into a disconnected output for
    // up to ~20 s (release 17). Output disconnect (super.dispose) makes
    // the quick stop inaudible; `released` keeps the pending onended
    // handlers from double-counting afterwards.
    for (const rec of this.voices) {
      rec.released = true;
      for (const osc of rec.oscillators) {
        try {
          osc.stop(now + 0.05);
        } catch {
          /* already stopped */
        }
      }
      this.teardownVoice(rec);
    }
    this.voices = [];
    this.active = 0;
    this.oscLoad = 0;
    this.windDemandUnits = 0;
    this.windPressure = 1;
    this.windLastT = now;
    this.shutdown(now);
    super.dispose();
  }
}
