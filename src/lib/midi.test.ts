import { describe, expect, it, vi } from "vitest";
import {
  connectMidi,
  decodeMidiCc,
  decodeMidiMessage,
  midiLabel,
  midiSupported,
  type MidiAccessLike,
  type MidiInputLike,
} from "./midi";

describe("decodeMidiCc", () => {
  it("decodes control changes with their channel", () => {
    expect(decodeMidiCc([0xb0, 74, 100])).toEqual({ cc: 74, value: 100, channel: 0 });
    expect(decodeMidiCc([0xb3, 7, 0])).toEqual({ cc: 7, value: 0, channel: 3 });
  });

  it("ignores notes and other messages", () => {
    expect(decodeMidiCc([0x90, 60, 127])).toBeNull();
    expect(decodeMidiCc([0xe0, 0, 64])).toBeNull();
    expect(decodeMidiCc([])).toBeNull();
  });
});

function access(inputs: MidiInputLike[] = []): MidiAccessLike {
  return {
    inputs: new Map(inputs.map((i) => [i.id, i])),
    outputs: new Map(),
    onstatechange: null,
  };
}

describe("decodeMidiMessage", () => {
  it("decodes note-on with normalised velocity", () => {
    expect(decodeMidiMessage([0x90, 60, 127])).toEqual({
      midi: 60,
      velocity: 1,
      on: true,
    });
    expect(decodeMidiMessage([0x90, 61, 64])).toEqual({
      midi: 61,
      velocity: 64 / 127,
      on: true,
    });
  });

  it("treats velocity-0 note-on as note-off (running-status keyboards)", () => {
    expect(decodeMidiMessage([0x90, 60, 0])).toEqual({
      midi: 60,
      velocity: 0,
      on: false,
    });
  });

  it("decodes note-off on any channel", () => {
    expect(decodeMidiMessage([0x83, 48, 40])).toEqual({
      midi: 48,
      velocity: 40 / 127,
      on: false,
    });
  });

  it("ignores non-note messages", () => {
    expect(decodeMidiMessage([0xb0, 7, 100])).toBeNull(); // CC
    expect(decodeMidiMessage([0xe0, 0, 64])).toBeNull(); // pitch bend
    expect(decodeMidiMessage([0xf8])).toBeNull(); // clock
    expect(decodeMidiMessage([])).toBeNull();
  });
});

describe("midiSupported", () => {
  it("detects requestMIDIAccess without throwing", () => {
    expect(midiSupported()).toBe(false);
    vi.stubGlobal("navigator", { requestMIDIAccess: () => Promise.resolve(access()) });
    expect(midiSupported()).toBe(true);
    vi.unstubAllGlobals();
  });
});

describe("midiLabel", () => {
  it("shows the input count only when there is one", () => {
    expect(midiLabel(0)).toBe("MIDI");
    expect(midiLabel(2)).toBe("MIDI · 2");
  });
});

describe("connectMidi", () => {
  it("routes every input to onNote and unsubscribes cleanly", async () => {
    const input: MidiInputLike = { id: "kbd", name: "Test Keys", onmidimessage: null };
    const fake = access([input]);
    const onNote = vi.fn();

    const off = await connectMidi({
      onNote,
      requestAccess: () => Promise.resolve(fake),
    });
    expect(off).not.toBeNull();
    expect(input.onmidimessage).not.toBeNull();

    input.onmidimessage?.({ data: [0x90, 57, 100] });
    expect(onNote).toHaveBeenCalledWith({ midi: 57, velocity: 100 / 127, on: true });

    input.onmidimessage?.({ data: [0xb0, 7, 100] }); // CC — filtered out
    expect(onNote).toHaveBeenCalledTimes(1);

    off?.();
    expect(input.onmidimessage).toBeNull();
    expect(fake.onstatechange).toBeNull();
  });

  it("re-attaches on hot-plug (state change)", async () => {
    const fake = access([]);
    const onNote = vi.fn();
    await connectMidi({ onNote, requestAccess: () => Promise.resolve(fake) });

    const plugged: MidiInputLike = { id: "new", onmidimessage: null };
    fake.inputs.set("new", plugged);
    fake.onstatechange?.(null);
    expect(plugged.onmidimessage).not.toBeNull();
  });

  it("reports errors instead of throwing when access is denied", async () => {
    const onError = vi.fn();
    const off = await connectMidi({
      onNote: () => undefined,
      onError,
      requestAccess: () => Promise.reject(new Error("MIDI access denied")),
    });
    expect(off).toBeNull();
    expect(onError).toHaveBeenCalledWith("MIDI access denied");
  });
});

describe("MIDI output", () => {
  it("encodes clamped channel, notes and velocity", async () => {
    const { encodeNoteOn, encodeNoteOff, encodeAllNotesOff } = await import("./midi");
    expect(encodeNoteOn(2, 60, 64)).toEqual([0x92, 60, 64]);
    expect(encodeNoteOn(99, -1, 0)).toEqual([0x9f, 0, 1]);
    expect(encodeNoteOff(0, 128)).toEqual([0x80, 127, 0]);
    expect(encodeAllNotesOff(15)).toEqual([0xbf, 123, 0]);
    expect(encodeNoteOn(NaN, NaN, NaN)).toEqual([0x90, 0, 1]);
  });

  it("shares hotplug notifications with input and supports either disconnect order", async () => {
    const { connectMidiOut } = await import("./midi");
    for (const inputFirst of [true, false]) {
      const a = access();
      const onOutputs = vi.fn();
      const onNote = vi.fn();
      const offIn = await connectMidi({
        onNote,
        requestAccess: () => Promise.resolve(a),
      });
      const offOut = await connectMidiOut({
        onOutputs,
        requestAccess: () => Promise.resolve(a),
      });
      const keyboard: MidiInputLike = { id: "new", onmidimessage: null };
      a.inputs.set(keyboard.id, keyboard);
      a.outputs.set("synth", { id: "synth", send: vi.fn(), clear: vi.fn() });
      a.onstatechange?.(null);
      expect(onOutputs).toHaveBeenLastCalledWith([a.outputs.get("synth")]);
      keyboard.onmidimessage?.({ data: [0x90, 60, 127] });
      expect(onNote).toHaveBeenCalledTimes(1);
      if (inputFirst) offIn?.();
      else offOut?.();
      a.onstatechange?.(null);
      if (inputFirst) expect(keyboard.onmidimessage).toBeNull();
      else expect(onOutputs).toHaveBeenCalledTimes(2);
      offIn?.();
      offOut?.();
      expect(a.onstatechange).toBeNull();
    }
  });
});
