/**
 * External (Web MIDI) note input and output.
 *
 * The organ is a *performance* instrument, so an external keyboard is the
 * most natural input next to the mouse. Notes are injected into the graph
 * as note events on a "virtual scale" edge — reusing the engine's existing
 * routing instead of adding another signal path.
 *
 * Release 24 adds the other direction: generator notes (melody, chords,
 * pedal) are mirrored to a chosen MIDI output so an external
 * synth can play along. Only generator notes go out — external keyboard
 * input and note processors are not mirrored. External routing can still
 * create feedback, so users should avoid routing the synth output back in.
 *
 * Browser support: Chrome/Edge/Opera; Firefox/Safari do not ship Web MIDI.
 * `requestMIDIAccess` also requires a secure context (https or localhost),
 * so this is an enhancement, never a requirement.
 */

/** Minimal Web MIDI shapes we depend on (kept local to avoid lib.dom.timing). */
export interface MidiMessageLike {
  data: ArrayLike<number>;
}
export interface MidiInputLike {
  id: string;
  name?: string | null;
  onmidimessage: ((ev: MidiMessageLike) => void) | null;
}
export interface MidiOutputLike {
  id: string;
  name?: string | null;
  /** Send a message; `timestamp` is in the `performance.now()` timebase. */
  send: (data: ArrayLike<number>, timestamp?: number) => void;
  /** Cancel queued future messages before silencing. */
  clear: () => void;
}
export interface MidiAccessLike {
  inputs: Map<string, MidiInputLike>;
  outputs: Map<string, MidiOutputLike>;
  onstatechange: ((ev: unknown) => void) | null;
}

/** Multiplex the property handler so connections can disconnect in any order. */
const stateListeners = new WeakMap<
  MidiAccessLike,
  {
    original: MidiAccessLike["onstatechange"];
    dispatch: (ev: unknown) => void;
    listeners: Set<() => void>;
  }
>();
function subscribeState(access: MidiAccessLike, listener: () => void): () => void {
  let entry = stateListeners.get(access);
  if (!entry) {
    const original = access.onstatechange;
    const listeners = new Set<() => void>();
    const dispatch = (ev: unknown) => {
      original?.(ev);
      for (const fn of listeners) fn();
    };
    entry = { original, dispatch, listeners };
    stateListeners.set(access, entry);
    access.onstatechange = dispatch;
  }
  const current = entry;
  current.listeners.add(listener);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    current.listeners.delete(listener);
    if (!current.listeners.size) {
      if (access.onstatechange === current.dispatch)
        access.onstatechange = current.original;
      stateListeners.delete(access);
    }
  };
}

/** Normalised note event decoded from a MIDI message. */
export interface MidiNote {
  midi: number;
  /** Normalised velocity 0…1. Velocity-0 note-on is reported as note-off. */
  velocity: number;
  on: boolean;
}

/**
 * Decode one MIDI message. Returns `null` for everything that is not a
 * note-on/note-off (CC, pitch-bend, clock, sysex…) so callers can ignore it.
 * `data` is a `Uint8Array`-like: [status, data1, data2].
 */
export function decodeMidiMessage(data: ArrayLike<number>): MidiNote | null {
  const status = data[0] ?? 0;
  const type = status & 0xf0;
  const note = data[1] ?? 0;
  const velocity = data[2] ?? 0;
  if (type === 0x90) {
    if (velocity === 0) return { midi: note, velocity: 0, on: false };
    return { midi: note, velocity: velocity / 127, on: true };
  }
  if (type === 0x80) return { midi: note, velocity: velocity / 127, on: false };
  return null;
}

/** Normalised control-change event decoded from a MIDI message. */
export interface MidiCc {
  /** Controller number 0–127. */
  cc: number;
  /** Controller value 0–127. */
  value: number;
  /** MIDI channel 0–15 (learn/mapping is omni: stored without channel). */
  channel: number;
}

/**
 * Decode one MIDI message as a control change. Returns `null` for
 * everything else (notes, pitch-bend, clock, sysex…).
 */
export function decodeMidiCc(data: ArrayLike<number>): MidiCc | null {
  const status = data[0] ?? 0;
  if ((status & 0xf0) !== 0xb0) return null;
  return { cc: data[1] ?? 0, value: data[2] ?? 0, channel: status & 0x0f };
}

/** Feature detection — never throws, also on browsers without Web MIDI. */
export function midiSupported(): boolean {
  return typeof navigator !== "undefined" && "requestMIDIAccess" in navigator;
}

/**
 * Request MIDI access and subscribe `onNote` to every connected input.
 * Returns an unsubscribe/disconnect function; on failure returns `null` and
 * reports the reason through `onError` (silently when unsupported).
 *
 * State changes are re-attached automatically, so hot-plugging a keyboard
 * works without reloading the page.
 */
export async function connectMidi(options: {
  onNote: (note: MidiNote) => void;
  /** Control changes, for MIDI-learn parameter control (release 23). */
  onCc?: (cc: MidiCc) => void;
  onError?: (message: string) => void;
  /** Injectable for tests. */
  requestAccess?: () => Promise<MidiAccessLike>;
}): Promise<(() => void) | null> {
  const request =
    options.requestAccess ??
    (() =>
      (
        navigator as unknown as { requestMIDIAccess: () => Promise<MidiAccessLike> }
      ).requestMIDIAccess());

  let access: MidiAccessLike;
  try {
    access = await request();
  } catch (err) {
    options.onError?.(err instanceof Error ? err.message : String(err));
    return null;
  }

  const handler = (ev: MidiMessageLike) => {
    const note = decodeMidiMessage(ev.data);
    if (note) {
      options.onNote(note);
      return;
    }
    const cc = decodeMidiCc(ev.data);
    if (cc) options.onCc?.(cc);
  };

  const attached = new Set<MidiInputLike>();
  const attach = () => {
    for (const input of attached) {
      if (![...access.inputs.values()].includes(input)) {
        if (input.onmidimessage === handler) input.onmidimessage = null;
        attached.delete(input);
      }
    }
    access.inputs.forEach((input) => {
      input.onmidimessage = handler;
      attached.add(input);
    });
  };
  attach();
  const unsubscribe = subscribeState(access, attach);

  return () => {
    unsubscribe();
    attached.forEach((input) => {
      if (input.onmidimessage === handler) input.onmidimessage = null;
    });
    attached.clear();
  };
}

/** Short human label for the toolbar: `MIDI · 2` or `MIDI`/`—`. */
export function midiLabel(count: number): string {
  return count > 0 ? `MIDI · ${count}` : "MIDI";
}

/* ---- MIDI output (release 24): generators → external synth ---- */

/** Clamp helpers keep the encoders total: garbage in, valid bytes out. */
function clampByte(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : lo;
}

/** Note-on bytes `[0x90|ch, note, velocity]`; velocity is 1–127 (0 = off). */
export function encodeNoteOn(
  channel: number,
  midi: number,
  velocity127: number,
): number[] {
  return [
    0x90 | clampByte(channel, 0, 15),
    clampByte(midi, 0, 127),
    clampByte(velocity127, 1, 127),
  ];
}

/** Note-off bytes `[0x80|ch, note, 0]`. */
export function encodeNoteOff(channel: number, midi: number): number[] {
  return [0x80 | clampByte(channel, 0, 15), clampByte(midi, 0, 127), 0];
}

/** All-notes-off (CC 123) bytes — the stuck-note safety net. */
export function encodeAllNotesOff(channel: number): number[] {
  return [0xb0 | clampByte(channel, 0, 15), 123, 0];
}

/**
 * Request MIDI access and report the available outputs, refreshing the
 * list on every statechange (hot-plug). State handlers are shared with
 * input connections. Returns a disconnect function; `null` on failure.
 */
export async function connectMidiOut(options: {
  onOutputs?: (outputs: MidiOutputLike[]) => void;
  onError?: (message: string) => void;
  /** Injectable for tests. */
  requestAccess?: () => Promise<MidiAccessLike>;
}): Promise<(() => void) | null> {
  const request =
    options.requestAccess ??
    (() =>
      (
        navigator as unknown as { requestMIDIAccess: () => Promise<MidiAccessLike> }
      ).requestMIDIAccess());

  let access: MidiAccessLike;
  try {
    access = await request();
  } catch (err) {
    options.onError?.(err instanceof Error ? err.message : String(err));
    return null;
  }

  const list = () => [...access.outputs.values()];
  options.onOutputs?.(list());

  return subscribeState(access, () => options.onOutputs?.(list()));
}
