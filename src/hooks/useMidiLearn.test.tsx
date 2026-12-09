import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createNode } from "../core/graph/graph-ops";
import { loadMidiMap, saveMidiMap } from "../lib/midi-learn";
import { useMidiLearn } from "./useMidiLearn";

describe("useMidiLearn", () => {
  beforeEach(() => localStorage.clear());

  it("learns, persists, routes and clears a CC mapping", () => {
    const graph = { nodes: [createNode("organ", 0, 0, "organ")], edges: [] };
    const setParam = vi.fn();
    const { result } = renderHook(() => useMidiLearn(graph, setParam));
    act(() => result.current.onMidiToggle("organ", "level"));
    expect(result.current.learnTarget).toEqual({ nodeId: "organ", param: "level" });
    act(() => result.current.handleCc({ cc: 74, value: 127, channel: 2 }));
    expect(result.current.learnTarget).toBeNull();
    expect(loadMidiMap()).toEqual({ "organ:level": 74 });
    expect(result.current.midiCcsByNode.get("organ")).toEqual({ level: 74 });
    expect(setParam).not.toHaveBeenCalled(); // learning doesn't modify the node
    act(() => result.current.handleCc({ cc: 74, value: 0, channel: 0 }));
    expect(setParam).toHaveBeenCalledWith("organ", "level", 0);
    act(() => result.current.onMidiClear("organ", "level"));
    expect(loadMidiMap()).toEqual({});
    expect(result.current.midiCcsByNode.size).toBe(0);
  });

  it("excludes mappings for deleted nodes and cancels learn on Escape", () => {
    saveMidiMap({ "old:level": 7, "organ:level": 7 });
    const graph = { nodes: [createNode("organ", 0, 0, "organ")], edges: [] };
    const setParam = vi.fn();
    const { result, rerender } = renderHook(
      ({ current }) => useMidiLearn(current, setParam),
      {
        initialProps: { current: graph },
      },
    );
    act(() => result.current.handleCc({ cc: 7, value: 0, channel: 1 }));
    expect(setParam).toHaveBeenCalledTimes(1);
    act(() => result.current.onMidiToggle("organ", "level"));
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(result.current.learnTarget).toBeNull();
    rerender({ current: { nodes: [], edges: [] } });
    expect(result.current.midiCcsByNode.size).toBe(0);
    act(() => result.current.handleCc({ cc: 7, value: 127, channel: 1 }));
    expect(setParam).toHaveBeenCalledTimes(1);
  });
});
