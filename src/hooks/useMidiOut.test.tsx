import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { engine, type NoteListener } from "../audio/engine";
import type { MidiAccessLike, MidiOutputLike } from "../lib/midi";
import { loadMidiOutPrefs, saveMidiOutPrefs, useMidiOut } from "./useMidiOut";

function fixture() {
  const output: MidiOutputLike = {
    id: "synth",
    name: "Synth",
    send: vi.fn(),
    clear: vi.fn(),
  };
  const access: MidiAccessLike = {
    inputs: new Map(),
    outputs: new Map([[output.id, output]]),
    onstatechange: null,
  };
  return { output, access };
}

describe("MIDI output", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("navigator", { requestMIDIAccess: vi.fn() });
  });
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Object.assign(engine, { ctx: null });
  });

  it("persists and validates settings independently of the patch", () => {
    expect(loadMidiOutPrefs()).toEqual({ selectedId: null, channel: 1 });
    expect(saveMidiOutPrefs({ selectedId: "synth", channel: 4 })).toBe(true);
    expect(loadMidiOutPrefs()).toEqual({ selectedId: "synth", channel: 4 });
    localStorage.setItem("organum.midi-out.v1", '{"channel":900}');
    expect(loadMidiOutPrefs()).toEqual({ selectedId: null, channel: 1 });
    localStorage.setItem("organum.midi-out.v1", "broken");
    expect(loadMidiOutPrefs().channel).toBe(1);
  });

  it("schedules notes on the MIDI clock, clears queued notes on channel change and stop", async () => {
    const { access, output } = fixture();
    const request = vi.fn(() => Promise.resolve(access));
    let listener: NoteListener | undefined;
    vi.spyOn(engine, "addNoteListener").mockImplementation((fn) => {
      listener = fn;
      return () => {
        listener = undefined;
      };
    });
    vi.spyOn(performance, "now").mockReturnValue(1000);
    Object.assign(engine, { ctx: { currentTime: 10 } });
    const { result, rerender, unmount } = renderHook(
      ({ running }) => useMidiOut({ running, requestAccess: request }),
      { initialProps: { running: false } },
    );
    expect(request).not.toHaveBeenCalled();
    await act(async () => {
      result.current.ensureConnected();
      await Promise.resolve();
    });
    act(() => {
      result.current.select("synth");
      result.current.setChannel(3);
    });
    expect(loadMidiOutPrefs()).toEqual({ selectedId: "synth", channel: 3 });
    rerender({ running: true });
    act(() => listener?.("mel", { midi: 60, vel: 0.5, dur: 2 }, 10.5));
    expect(output.send).toHaveBeenCalledWith([0x92, 60, 64], 1500);
    expect(output.send).toHaveBeenCalledWith([0x82, 60, 0], 3500);
    act(() => result.current.setChannel(4));
    expect(output.clear).toHaveBeenCalled();
    expect(output.send).toHaveBeenCalledWith([0xb2, 123, 0]);
    rerender({ running: false });
    expect(output.send).toHaveBeenCalledWith([0xb3, 123, 0]);
    unmount();
    expect(listener).toBeUndefined();
  });

  it("reconnects a saved output on start and handles unplug safely", async () => {
    const { access, output } = fixture();
    saveMidiOutPrefs({ selectedId: "synth", channel: 5 });
    const request = vi.fn(() => Promise.resolve(access));
    const hook = renderHook(
      ({ running }) => useMidiOut({ running, requestAccess: request }),
      { initialProps: { running: false } },
    );
    expect(request).not.toHaveBeenCalled();
    await act(async () => {
      hook.rerender({ running: true });
      await Promise.resolve();
    });
    expect(hook.result.current.outputs).toHaveLength(1);
    act(() => {
      access.outputs.clear();
      access.onstatechange?.(null);
    });
    expect(output.clear).toHaveBeenCalled();
    expect(output.send).toHaveBeenCalledWith([0xb4, 123, 0]);
    expect(hook.result.current.selectedId).toBe("synth");
    expect(hook.result.current.outputs).toHaveLength(0);
    act(() => {
      access.outputs.set("synth", output);
      access.onstatechange?.(null);
    });
    expect(hook.result.current.outputs).toHaveLength(1);
    hook.unmount();
  });

  it("can retry after permission denial and cleans up late connections", async () => {
    const { access } = fixture();
    const request = vi
      .fn()
      .mockRejectedValueOnce(new Error("denied"))
      .mockResolvedValueOnce(access);
    const { result, unmount } = renderHook(() =>
      useMidiOut({ running: false, requestAccess: request }),
    );
    await act(async () => {
      result.current.ensureConnected();
      await Promise.resolve();
    });
    expect(result.current.error).toBe("denied");
    await act(async () => {
      result.current.ensureConnected();
      await Promise.resolve();
    });
    expect(result.current.connected).toBe(true);
    unmount();
    expect(access.onstatechange).toBeNull();
    let resolve!: (value: MidiAccessLike) => void;
    const pending = new Promise<MidiAccessLike>((r) => {
      resolve = r;
    });
    const hook = renderHook(() =>
      useMidiOut({ running: false, requestAccess: () => pending }),
    );
    act(() => hook.result.current.ensureConnected());
    hook.unmount();
    await act(async () => {
      resolve(access);
      await pending;
    });
    expect(access.onstatechange).toBeNull();
  });
});
