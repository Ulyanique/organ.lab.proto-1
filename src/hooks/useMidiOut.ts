import { useCallback, useEffect, useRef, useState } from "react";
import { engine } from "../audio/engine";
import {
  connectMidiOut,
  encodeAllNotesOff,
  encodeNoteOff,
  encodeNoteOn,
  midiSupported,
  type MidiAccessLike,
  type MidiOutputLike,
} from "../lib/midi";

/**
 * MIDI output (release 24): generator notes → external synth.
 *
 * The hook taps the engine's generator-note stream (`addNoteListener`)
 * and mirrors every note to the selected Web MIDI output on the chosen
 * channel. External keyboard input and processors are not mirrored;
 * routing in external hardware must still be configured to avoid loops.
 *
 * Timing: generators emit notes with future audio timestamps (up to the
 * scheduling horizon). Web MIDI `send` accepts a `performance.now()`
 * timestamp, so both note-on and note-off are scheduled on the same
 * clock the synth will hear — no setTimeout drift.
 *
 * Stuck-note safety: clear the output queue and send all-notes-off on stop, on output
 * or channel change, and on unmount.
 *
 * The selection and channel are player preferences, not patch data, so
 * they persist under their own storage key (like MIDI-learn mappings).
 */

export const MIDI_OUT_STORAGE_KEY = "organum.midi-out.v1";

export interface MidiOutPrefs {
  /** Selected output id, or `null` when MIDI output is off. */
  selectedId: string | null;
  /** MIDI channel 1–16. */
  channel: number;
}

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

export function loadMidiOutPrefs(
  storage: KeyValueStorage | null = defaultStorage(),
): MidiOutPrefs {
  const fallback: MidiOutPrefs = { selectedId: null, channel: 1 };
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(MIDI_OUT_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return fallback;
    const { selectedId, channel } = parsed as Partial<MidiOutPrefs>;
    return {
      selectedId: typeof selectedId === "string" ? selectedId : null,
      channel:
        typeof channel === "number" &&
        Number.isInteger(channel) &&
        channel >= 1 &&
        channel <= 16
          ? channel
          : 1,
    };
  } catch {
    return fallback;
  }
}

export function saveMidiOutPrefs(
  prefs: MidiOutPrefs,
  storage: KeyValueStorage | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(MIDI_OUT_STORAGE_KEY, JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}

export interface MidiOutDevice {
  id: string;
  name: string;
}

export interface MidiOutController {
  supported: boolean;
  /** Available outputs (empty until connected / none connected). */
  outputs: MidiOutDevice[];
  selectedId: string | null;
  /** MIDI channel 1–16. */
  channel: number;
  error: string | null;
  connected: boolean;
  /**
   * Connect lazily on first interaction with the output selector:
   * requesting access on page load would prompt every visitor, while
   * the input side deliberately waits for ПУСК. Idempotent.
   */
  ensureConnected: () => void;
  select: (id: string | null) => void;
  setChannel: (channel: number) => void;
}

export function useMidiOut(options: {
  /** Only mirror notes while the engine runs. */
  running: boolean;
  /** Injectable access for tests. */
  requestAccess?: () => Promise<MidiAccessLike>;
}): MidiOutController {
  const { running, requestAccess } = options;
  const supported = midiSupported();
  const [outputs, setOutputs] = useState<MidiOutputLike[]>([]);
  const [prefs, setPrefs] = useState<MidiOutPrefs>(() => loadMidiOutPrefs());
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);

  const outputsRef = useRef(outputs);
  useEffect(() => {
    outputsRef.current = outputs;
  }, [outputs]);
  const prefsRef = useRef(prefs);
  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  // The requestAccess ref pattern mirrors useMidi: inline test doubles
  // must not tear the connection.
  const requestRef = useRef(requestAccess);
  useEffect(() => {
    requestRef.current = requestAccess;
  }, [requestAccess]);

  const disconnectRef = useRef<(() => void) | null>(null);
  const connectingRef = useRef(false);
  const generation = useRef(0);

  const ensureConnected = useCallback(() => {
    if (!supported || connectingRef.current || disconnectRef.current) return;
    connectingRef.current = true;
    const token = generation.current;
    setError(null);
    void connectMidiOut({
      onOutputs: (list) => {
        if (generation.current !== token) return;
        // When a device disappears, attempt to silence it and clear its queue.
        const previous = outputsRef.current.find(
          (o) => o.id === prefsRef.current.selectedId,
        );
        if (previous && !list.some((o) => o.id === previous.id)) {
          try {
            previous.clear();
            previous.send(encodeAllNotesOff(prefsRef.current.channel - 1));
          } catch {
            /* unplugged */
          }
        }
        outputsRef.current = list;
        setOutputs(list);
      },
      onError: (message) => {
        if (generation.current === token) setError(message);
      },
      ...(requestRef.current ? { requestAccess: requestRef.current } : {}),
    }).then((disconnect) => {
      if (generation.current !== token) {
        disconnect?.();
        return;
      }
      connectingRef.current = false;
      disconnectRef.current = disconnect;
      setConnected(!!disconnect);
    });
  }, [supported]);

  useEffect(() => {
    const lifecycle = generation;
    return () => {
      lifecycle.current++;
      connectingRef.current = false;
      disconnectRef.current?.();
      disconnectRef.current = null;
    };
  }, []);

  // Reconnect a saved selection on transport start, not on page load.
  useEffect(() => {
    if (running && prefs.selectedId) ensureConnected();
  }, [running, prefs.selectedId, ensureConnected]);

  // Reads refs only, so it is stable across renders.
  const selectedOutput = useCallback((): MidiOutputLike | null => {
    return outputsRef.current.find((o) => o.id === prefsRef.current.selectedId) ?? null;
  }, []);

  const allNotesOff = useCallback(() => {
    const out = selectedOutput();
    if (out) {
      try {
        out.clear(); // cancel future note-ons before all-notes-off
        out.send(encodeAllNotesOff(prefsRef.current.channel - 1));
      } catch {
        /* device may have been disconnected */
      }
    }
  }, [selectedOutput]);

  // Mirror generator notes to the selected output.
  useEffect(() => {
    return engine.addNoteListener((_fromId, ev, t) => {
      const ctx = engine.ctx;
      const out = selectedOutput();
      if (
        !ctx ||
        !out ||
        !Number.isFinite(ev.vel) ||
        ev.vel <= 0 ||
        !Number.isFinite(ev.midi) ||
        !Number.isFinite(ev.dur) ||
        ev.dur <= 0 ||
        !Number.isFinite(t)
      )
        return;
      const ch = prefsRef.current.channel - 1;
      // Audio time → performance.now() timebase for scheduled sends.
      const now = performance.now();
      const onAt = now + (t - ctx.currentTime) * 1000;
      const offAt = now + (t + ev.dur - ctx.currentTime) * 1000;
      try {
        out.send(
          encodeNoteOn(ch, ev.midi, Math.round(ev.vel * 127)),
          Math.max(now, onAt),
        );
        out.send(encodeNoteOff(ch, ev.midi), Math.max(now, offAt));
      } catch {
        /* disconnected devices must not break the scheduler */
      }
    });
  }, [selectedOutput]);

  // Stop silences the synth: scheduled note-offs alone would leave
  // notes hanging if the engine halts mid-phrase.
  useEffect(() => {
    if (!running) allNotesOff();
  }, [running, allNotesOff]);

  // Unmount silences too.
  useEffect(() => allNotesOff, [allNotesOff]);

  const updatePrefs = useCallback((next: MidiOutPrefs) => {
    prefsRef.current = next;
    setPrefs(next);
    saveMidiOutPrefs(next);
  }, []);

  const select = useCallback(
    (id: string | null) => {
      allNotesOff(); // silence the old output before switching
      updatePrefs({ ...prefsRef.current, selectedId: id });
    },
    [allNotesOff, updatePrefs],
  );

  const setChannel = useCallback(
    (channel: number) => {
      if (!Number.isFinite(channel)) return;
      const ch = Math.min(16, Math.max(1, Math.round(channel)));
      if (ch === prefsRef.current.channel) return;
      allNotesOff(); // notes on the old channel must not hang
      updatePrefs({ ...prefsRef.current, channel: ch });
    },
    [allNotesOff, updatePrefs],
  );

  return {
    supported,
    outputs: outputs.map((o) => ({ id: o.id, name: o.name ?? o.id })),
    selectedId: prefs.selectedId,
    channel: prefs.channel,
    error,
    connected,
    ensureConnected,
    select,
    setChannel,
  };
}
