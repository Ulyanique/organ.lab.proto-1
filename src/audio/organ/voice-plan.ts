import { temperedFrequency, type TemperamentKey } from "../../core/music/temperament";
import type { Params } from "../../core/graph/types";
import type { NoteEv } from "../types";
import { num } from "../nodes/base";
import {
  buildPartials,
  buildPartialsWithRanks,
  type Partial,
  type RankSpec,
} from "./pipe-partials";
import {
  PEDAL_MAX_MIDI,
  PEDAL_RANK,
  REGISTRATION_RANKS,
  REGISTRATIONS,
} from "./registrations";
import { MAX_VOICES, type QualityPreset } from "./quality";
import { velocityTilt, compassTilt } from "./voice-model";

/** Partials at or above this normalized gain get a detuned celeste copy. */
const CHORUS_MIN_GAIN = 0.2;

/** Frequency, pedal amount, partials, cap, celeste indices, estimated cost. */
export type VoicePlan = readonly [
  frequency: number,
  pedal: number,
  partials: Partial[],
  voiceCap: number,
  celesteIndices: Set<number>,
  oscillatorCost: number,
];

/** Derive a note's spectral recipe and allocation cost without creating audio nodes. */
export function planVoice(ev: NoteEv, p: Params, q: QualityPreset): VoicePlan | null {
  const levels = REGISTRATIONS[p.reg as string] ?? REGISTRATIONS.diapason ?? [];
  // Historical tuning (release 21): the whole pipe is retuned, so the
  // fundamental, every partial, the celeste copies and the chiff all
  // follow from this one frequency. Temperament tables are anchored
  // at C (a property of the instrument), pitch is the A4 standard;
  // older patches without the keys fall back to Vallotti at 440 Hz.
  const temperKey = (
    typeof p.temper === "string" ? p.temper : "vallotti"
  ) as TemperamentKey;
  const pitchRaw = Number(p.pitch);
  const pitchA4 = Number.isFinite(pitchRaw)
    ? Math.min(465, Math.max(415, pitchRaw))
    : 440;
  const f0 = temperedFrequency(ev.midi, temperKey, pitchA4); // 8′ fundamental
  // Extra ranks (mixture/reed per registration, pedal 32′ for low
  // notes) are summed with the drawbars before normalization.
  const ranks: RankSpec[] = [...(REGISTRATION_RANKS[p.reg as string] ?? [])];
  const pedal = num(p, "pedal");
  if (pedal > 0.01 && ev.midi <= PEDAL_MAX_MIDI) {
    ranks.push({ ...PEDAL_RANK, level: pedal });
  }
  const tilt = num(p, "tilt") + velocityTilt(ev.vel) + compassTilt(ev.midi);
  const partials =
    ranks.length > 0
      ? buildPartialsWithRanks(levels, tilt, ranks, f0)
      : buildPartials(levels, tilt);
  if (partials.length === 0) return null;
  // User quality: render budget, celeste richness, tail length and the
  // voice ceiling (ГОЛОСА) all scale from the node params (release 16).
  const voicesRaw = Number(p.voices);
  const voiceCap = Number.isFinite(voicesRaw)
    ? Math.min(36, Math.max(4, Math.round(voicesRaw)))
    : MAX_VOICES;
  // Celeste copies go to the strongest partials only (budget audit).
  const copySet = new Set(
    partials
      .map((pt, i) => ({ g: pt.gain, i }))
      .filter((x) => x.g >= CHORUS_MIN_GAIN)
      .sort((a, b) => b.g - a.g)
      .slice(0, Math.floor(q.celeste / 2))
      .map((x) => x.i),
  );
  const estCopies = num(p, "chorus") * 0.4 > 0.01 ? copySet.size * 2 : 0;
  const estOsc = partials.length + estCopies + 1;
  return [f0, pedal, partials, voiceCap, copySet, estOsc] as const;
}
