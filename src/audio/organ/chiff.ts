import type { Params } from "../../core/graph/types";
import type { Rng } from "../../lib/rng";
import type { NoteEv } from "../types";
import { num } from "../nodes/base";
import { pipeSpeechProfile } from "./pipe-speech-profile";
import { pipeSpeechTauS } from "./voice-model";

/** Schedule the separate chiff and breath-noise transient of a voice. */
export function createChiff(
  c: AudioContext,
  p: Params,
  rng: Rng,
  bus: GainNode,
  noise: AudioBuffer | null,
  ev: NoteEv,
  start: number,
  atk: number,
  f0: number,
  pressure: number,
): void {
  const chiff = num(p, "chiff");
  if (chiff > 0.02 && noise) {
    const src = c.createBufferSource();
    src.buffer = noise;
    const f0Hz = f0;
    // Chiff follows the pipe, not one fixed recipe (release 19): its
    // bands, sharpness, length and strength come from the registration
    // family, while low pressure darkens and stretches it and a harder
    // key drives more air across the labium (or reed tongue).
    const profile = pipeSpeechProfile(p.reg as string);
    const speechTau = pipeSpeechTauS(f0Hz, p.reg as string, ev.vel, pressure);
    const pressureDarken = 0.88 + 0.12 * pressure;
    const velocityDrive = 0.75 + 0.45 * Math.min(1, Math.max(0, ev.vel));
    const chiffLevel =
      chiff * ev.vel * profile.chiffGain * velocityDrive * (0.9 + (1 - pressure) * 0.5);
    // Short chiff click at the edge tone…
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = Math.min(
      10500,
      f0Hz * profile.chiffRatio * pressureDarken * (0.94 + 0.1 * ev.vel),
    );
    bp.Q.value = profile.chiffQ;
    const cg = c.createGain();
    cg.gain.setValueAtTime(0, start);
    cg.gain.linearRampToValueAtTime(chiffLevel * 0.35, start + Math.min(0.03, atk));
    cg.gain.setTargetAtTime(
      0,
      start + 0.03,
      Math.min(0.2, Math.max(0.02, speechTau * profile.chiffDecay * 0.35)),
    );
    // …and a longer breath that lasts as long as the pipe's speech
    // (big pipes breathe longer), lower and darker than the click.
    const bp2 = c.createBiquadFilter();
    bp2.type = "bandpass";
    bp2.frequency.value = Math.min(8500, f0Hz * profile.breathRatio * pressureDarken);
    bp2.Q.value = profile.breathQ;
    const cg2 = c.createGain();
    cg2.gain.setValueAtTime(0, start);
    cg2.gain.linearRampToValueAtTime(chiffLevel * 0.16, start + Math.min(0.05, atk));
    cg2.gain.setTargetAtTime(
      0,
      start + 0.04,
      speechTau * profile.chiffDecay * (1 + (1 - pressure) * 0.35),
    );
    src.connect(bp).connect(cg).connect(bus);
    src.connect(bp2).connect(cg2).connect(bus);
    src.start(start, rng() * 0.5);
    src.stop(start + Math.max(0.75, speechTau * profile.chiffDecay * 7));
    src.onended = () => {
      src.disconnect();
      bp.disconnect();
      bp2.disconnect();
      cg.disconnect();
      cg2.disconnect();
    };
  }
}
