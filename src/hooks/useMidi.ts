import { useCallback, useEffect, useRef, useState } from "react";
import { engine } from "../audio/engine";
import { noteName } from "../core/music/theory";
import {
  connectMidi,
  midiLabel,
  midiSupported,
  type MidiAccessLike,
  type MidiCc,
  type MidiNote,
} from "../lib/midi";

/** Fallback note length when a note-off never arrives (e.g. stuck key). */
const DEFAULT_NOTE_S = 0.6;
/** Upper bound for a held note, so a lost note-off cannot drone forever. */
const MAX_NOTE_S = 8;
/** Velocity floor: MIDI keyboards often send soft velocities; keep it audible. */
const MIN_VELOCITY = 0.15;

export interface MidiController {
  supported: boolean;
  /** Number of connected MIDI inputs (0 = none). */
  inputs: number;
  /** Label for the toolbar button / help line. */
  label: string;
  /** Last played note, e.g. `C4` — feedback that input works. */
  lastNote: string | null;
  /** True while at least one key is held. */
  active: boolean;
  error: string | null;
}

/**
 * Plays external MIDI notes through the running engine.
 *
 * Notes are delivered exactly like an internal generator's note event:
 * `engine.emitNotes` sends it to every node with a `note` input. That keeps
 * the audio path single-sourced: no second sound engine, no extra routing,
 * same tuning and voice code as the built-in generators.
 */
export function useMidi(options: {
  /** Only listen while the engine runs (a stopped graph is silent anyway). */
  running: boolean;
  /** Control changes (MIDI-learn, release 23): forwarded verbatim. */
  onCc?: (cc: MidiCc) => void;
  /** Injectable access for tests. */
  requestAccess?: () => Promise<MidiAccessLike>;
}): MidiController {
  const { running, requestAccess, onCc } = options;
  const [inputs, setInputs] = useState(0);
  const [lastNote, setLastNote] = useState<string | null>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(new Map<number, { t: number; vel: number }>());
  const supported = midiSupported();

  // Callers pass this inline; keeping it in a ref stops the connection
  // effect from tearing down (and dropping held notes) on every render.
  const requestRef = useRef(requestAccess);
  useEffect(() => {
    requestRef.current = requestAccess;
  }, [requestAccess]);
  const ccRef = useRef(onCc);
  useEffect(() => {
    ccRef.current = onCc;
  }, [onCc]);

  const handleNote = useCallback(
    (note: MidiNote) => {
      const ctx = engine.ctx;
      if (!ctx) return;
      const now = ctx.currentTime;

      if (note.on) {
        pending.current.set(note.midi, { t: now, vel: note.velocity });
        setActive(true);
        setLastNote(noteName(note.midi));
        // Emit from a virtual source: every node connected for notes
        // receives the event, identical to `Engine.emit` semantics.
        engine.emitNotes(
          note.midi,
          DEFAULT_NOTE_S,
          Math.max(note.velocity, MIN_VELOCITY),
        );
        return;
      }

      const started = pending.current.get(note.midi);
      pending.current.delete(note.midi);
      if (pending.current.size === 0) setActive(false);
      if (started) {
        const dur = Math.min(Math.max(now - started.t, 0.05), MAX_NOTE_S);
        // A short re-emit closes the gate: nodes re-trigger with the real length.
        engine.emitNotes(note.midi, dur, Math.max(started.vel, MIN_VELOCITY));
      }
    },
    [setActive, setLastNote],
  );

  useEffect(() => {
    if (!supported || !running) return;
    const held = pending.current;
    let disposed = false;
    let cleanup: (() => void) | null = null;

    void connectMidi({
      onNote: handleNote,
      onCc: (cc) => ccRef.current?.(cc),
      onError: (message) => setError(message),
      ...(requestRef.current ? { requestAccess: requestRef.current } : {}),
    }).then(
      (off) => {
        if (disposed) {
          off?.();
          return;
        }
        cleanup = off;
        setInputs(off ? 1 : 0);
      },
      (err: unknown) => {
        if (!disposed) setError(err instanceof Error ? err.message : String(err));
      },
    );

    return () => {
      disposed = true;
      cleanup?.();
      held.clear();
      setActive(false);
    };
  }, [supported, running, handleNote]);

  return {
    supported,
    inputs,
    label: midiLabel(inputs),
    lastNote,
    active,
    error,
  };
}
