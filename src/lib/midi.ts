/**
 * External (Web MIDI) note input.
 *
 * The organ is a *performance* instrument, so an external keyboard is the
 * most natural input next to the mouse. Notes are injected into the graph
 * as note events on a "virtual scale" edge — reusing the engine's existing
 * routing instead of adding another signal path.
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
export interface MidiAccessLike {
  inputs: Map<string, MidiInputLike>;
  onstatechange: ((ev: unknown) => void) | null;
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

  const attach = () => {
    access.inputs.forEach((input) => {
      input.onmidimessage = handler;
    });
  };
  attach();
  access.onstatechange = attach;

  return () => {
    access.onstatechange = null;
    access.inputs.forEach((input) => {
      input.onmidimessage = null;
    });
  };
}

/** Short human label for the toolbar: `MIDI · 2` or `MIDI`/`—`. */
export function midiLabel(count: number): string {
  return count > 0 ? `MIDI · ${count}` : "MIDI";
}
