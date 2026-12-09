import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { engine } from "../audio/engine";
import type { MidiAccessLike, MidiInputLike } from "../lib/midi";
import { useMidi } from "./useMidi";

/** Put the shared engine into a running state with a fake clock. */
function fakeEngine(now = 10): void {
  Object.assign(engine, {
    running: true,
    ctx: { currentTime: now, resume: () => Promise.resolve() },
  });
}

function fakeAccess(): { access: MidiAccessLike; input: MidiInputLike } {
  const input: MidiInputLike = { id: "kbd", onmidimessage: null };
  return {
    access: {
      inputs: new Map([["kbd", input]]),
      outputs: new Map(),
      onstatechange: null,
    },
    input,
  };
}

describe("useMidi", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", {
      requestMIDIAccess: () => Promise.resolve(fakeAccess().access),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Object.assign(engine, { running: false, ctx: null });
  });

  it("reports unsupported when the browser has no Web MIDI", () => {
    vi.stubGlobal("navigator", {});
    const { result } = renderHook(() => useMidi({ running: true }));
    expect(result.current.supported).toBe(false);
  });

  it("does not touch the engine while stopped", () => {
    const spy = vi.spyOn(engine, "emitNotes").mockImplementation(() => undefined);
    renderHook(() => useMidi({ running: false }));
    expect(spy).not.toHaveBeenCalled();
  });

  it("plays a held note and reports the label", async () => {
    fakeEngine(10);
    const { access, input } = fakeAccess();
    const emit = vi.spyOn(engine, "emitNotes").mockImplementation(() => undefined);

    const { result } = renderHook(() =>
      useMidi({ running: true, requestAccess: () => Promise.resolve(access) }),
    );
    // Let the connect promise resolve.
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.label).toBe("MIDI · 1");

    act(() => input.onmidimessage?.({ data: [0x90, 60, 127] }));
    expect(emit).toHaveBeenCalledWith(60, 0.6, 1);
    expect(result.current.lastNote).toBe("C4");
    expect(result.current.active).toBe(true);

    // Note-off after 0.25 s re-emits with the measured duration.
    Object.assign(engine, { ctx: { currentTime: 10.25 } });
    act(() => input.onmidimessage?.({ data: [0x80, 60, 0] }));
    expect(emit).toHaveBeenLastCalledWith(60, 0.25, 1);
    expect(result.current.active).toBe(false);
  });

  it("floors very soft velocities so keys stay audible", async () => {
    fakeEngine(1);
    const { access, input } = fakeAccess();
    const emit = vi.spyOn(engine, "emitNotes").mockImplementation(() => undefined);
    renderHook(() =>
      useMidi({ running: true, requestAccess: () => Promise.resolve(access) }),
    );
    await act(async () => {
      await Promise.resolve();
    });

    act(() => input.onmidimessage?.({ data: [0x90, 72, 2] }));
    expect(emit).toHaveBeenCalledWith(72, 0.6, 0.15);
  });

  it("forwards control changes to onCc and keeps notes working (release 23)", async () => {
    fakeEngine(1);
    const { access, input } = fakeAccess();
    const emit = vi.spyOn(engine, "emitNotes").mockImplementation(() => undefined);
    const onCc = vi.fn();
    renderHook(() =>
      useMidi({
        running: true,
        onCc,
        requestAccess: () => Promise.resolve(access),
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    act(() => input.onmidimessage?.({ data: [0xb0, 74, 100] }));
    expect(onCc).toHaveBeenCalledWith({ cc: 74, value: 100, channel: 0 });
    expect(emit).not.toHaveBeenCalled();
    act(() => input.onmidimessage?.({ data: [0x90, 60, 127] }));
    expect(emit).toHaveBeenCalledWith(60, 0.6, 1);
  });

  it("reports access errors and keeps working state clean", async () => {
    const { result } = renderHook(() =>
      useMidi({
        running: true,
        requestAccess: () => Promise.reject(new Error("denied")),
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.error).toBe("denied");
    expect(result.current.inputs).toBe(0);
  });
});
