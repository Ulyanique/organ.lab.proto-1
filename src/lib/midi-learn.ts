import type { ParamSpec, ParamValue } from "../core/graph/types";
import { clamp } from "./math";

/**
 * MIDI-learn parameter mappings (release 23).
 *
 * A mapping binds one node parameter (`nodeId:paramKey`) to a MIDI
 * control-change number. Channel is deliberately not stored: home
 * controllers send on whatever channel they like, and omni keeps the
 * organ playable without a channel-setup ritual. Several parameters may
 * share one controller (one knob, whole registration change).
 *
 * Mappings live apart from the patch (their own storage key): they
 * describe the player's controller, not the music, so exporting a patch
 * must not smuggle someone else's knob layout into it.
 */
export interface MidiLearnTarget {
  nodeId: string;
  param: string;
}

/** Map key → CC number. Key format: `${nodeId}:${paramKey}`. */
export type MidiMap = Record<string, number>;

export const MIDI_MAP_STORAGE_KEY = "organum.midi-map.v1";
const MAX_MAPPINGS = 256;

export function midiMapKey(target: MidiLearnTarget): string {
  return `${target.nodeId}:${target.param}`;
}

/** Inverse of {@link midiMapKey}; param keys never contain a colon. */
export function parseMidiMapKey(key: string): MidiLearnTarget | null {
  const at = key.lastIndexOf(":");
  if (at <= 0 || at === key.length - 1) return null;
  return { nodeId: key.slice(0, at), param: key.slice(at + 1) };
}

/**
 * Map a 7-bit controller value onto a parameter: the full CC travel is
 * the full parameter travel, log ranges stay log, values snap to the
 * parameter's step exactly like the slider does, selects walk their
 * options. Out-of-range CC data clamps instead of throwing.
 */
export function ccToParamValue(spec: ParamSpec, ccValue: number): ParamValue {
  const n = clamp(ccValue, 0, 127) / 127;
  if (spec.kind === "select") {
    const idx = Math.min(
      spec.options.length - 1,
      Math.max(0, Math.round(n * (spec.options.length - 1))),
    );
    return spec.options[idx]?.value ?? spec.def;
  }
  const raw = spec.log
    ? spec.min * Math.pow(spec.max / spec.min, n)
    : spec.min + n * (spec.max - spec.min);
  const snapped = Math.round(raw / spec.step) * spec.step;
  // Kill float dust (0.30000000000000004) so change detection stays exact.
  return clamp(Number(snapped.toFixed(6)), spec.min, spec.max);
}

/** Keep only well-formed entries from untrusted input. Never throws. */
export function sanitizeMidiMap(input: unknown): MidiMap {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return {};
  const out: MidiMap = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_MAPPINGS) break;
    if (!parseMidiMapKey(key)) continue;
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    const cc = Math.round(value);
    if (cc < 0 || cc > 127) continue;
    out[key] = cc;
  }
  return out;
}

/** All learn targets bound to one controller number (order: insertion). */
export function targetsForCc(map: MidiMap, cc: number): MidiLearnTarget[] {
  const out: MidiLearnTarget[] = [];
  for (const [key, mapped] of Object.entries(map)) {
    if (mapped !== cc) continue;
    const target = parseMidiMapKey(key);
    if (target) out.push(target);
  }
  return out;
}

/** Drop mappings whose node or parameter no longer exists in the patch. */
export function pruneMidiMap(map: MidiMap, validKeys: ReadonlySet<string>): MidiMap {
  const out: MidiMap = {};
  for (const [key, cc] of Object.entries(map)) {
    if (validKeys.has(key)) out[key] = cc;
  }
  return out;
}

/** Minimal storage contract (satisfied by `localStorage`). Injectable for tests. */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/** Load stored mappings; anything malformed becomes an empty map. */
export function loadMidiMap(storage: KeyValueStorage | null = defaultStorage()): MidiMap {
  if (!storage) return {};
  try {
    const raw = storage.getItem(MIDI_MAP_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeMidiMap(JSON.parse(raw) as unknown);
  } catch {
    return {};
  }
}

/** Persist mappings. Returns `false` instead of throwing on failure. */
export function saveMidiMap(
  map: MidiMap,
  storage: KeyValueStorage | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(MIDI_MAP_STORAGE_KEY, JSON.stringify(map));
    return true;
  } catch {
    return false;
  }
}
