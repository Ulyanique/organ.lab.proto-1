import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useGraph } from "./useGraph";

describe("useGraph", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("loads the factory patch by default", () => {
    const { result } = renderHook(() => useGraph());
    expect(result.current.graph.nodes.length).toBeGreaterThan(0);
    expect(result.current.graph.nodes.some((n) => n.type === "scale")).toBe(true);
  });

  it("supports the full editing cycle", () => {
    const { result } = renderHook(() => useGraph());

    act(() => result.current.addNodeAt("organ", 10, 20));
    const added = result.current.graph.nodes.at(-1);
    expect(added?.type).toBe("organ");
    if (!added) throw new Error("node was not added");

    act(() => result.current.setParam(added.id, "level", 0.42));
    expect(result.current.graph.nodes.find((n) => n.id === added.id)?.params.level).toBe(
      0.42,
    );

    act(() => result.current.moveNode(added.id, 99, 88));
    expect(result.current.graph.nodes.find((n) => n.id === added.id)).toMatchObject({
      x: 99,
      y: 88,
    });

    act(() => result.current.connect("scale", added.id, "audio"));
    expect(
      result.current.graph.edges.some((e) => e.from === "scale" && e.to === added.id),
    ).toBe(true);

    act(() => result.current.bringToFront(added.id));
    expect(result.current.graph.nodes.at(-1)?.id).toBe(added.id);

    act(() => result.current.removeEdge(`scale>${added.id}`));
    expect(result.current.graph.edges.some((e) => e.to === added.id)).toBe(false);

    act(() => result.current.removeNode(added.id));
    expect(result.current.graph.nodes.some((n) => n.id === added.id)).toBe(false);
  });

  it("resetGraph replaces the whole graph", () => {
    const { result } = renderHook(() => useGraph());
    act(() => result.current.resetGraph({ nodes: [], edges: [] }));
    expect(result.current.graph).toEqual({ nodes: [], edges: [] });
  });

  it("has empty history on load", () => {
    const { result } = renderHook(() => useGraph());
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);
  });

  it("undoes and redoes a node deletion", () => {
    const { result } = renderHook(() => useGraph());
    act(() => result.current.addNodeAt("organ", 5, 5));
    const added = result.current.graph.nodes.at(-1);
    if (!added) throw new Error("node was not added");

    act(() => result.current.removeNode(added.id));
    expect(result.current.graph.nodes.some((n) => n.id === added.id)).toBe(false);
    expect(result.current.canUndo).toBe(true);

    act(() => result.current.undo());
    expect(result.current.graph.nodes.some((n) => n.id === added.id)).toBe(true);
    expect(result.current.canRedo).toBe(true);

    act(() => result.current.redo());
    expect(result.current.graph.nodes.some((n) => n.id === added.id)).toBe(false);
    expect(result.current.canRedo).toBe(false);
  });

  it("undo is a no-op with empty history", () => {
    const { result } = renderHook(() => useGraph());
    const before = result.current.graph;
    act(() => result.current.undo());
    act(() => result.current.redo());
    expect(result.current.graph).toBe(before);
  });

  it("a new edit clears the redo stack", () => {
    const { result } = renderHook(() => useGraph());
    act(() => result.current.addNodeAt("organ", 1, 1));
    act(() => result.current.undo());
    expect(result.current.canRedo).toBe(true);

    act(() => result.current.addNodeAt("doubler", 2, 2));
    expect(result.current.canRedo).toBe(false);
  });

  it("coalesces a continuous gesture into one history entry", () => {
    const { result } = renderHook(() => useGraph());
    const node = result.current.graph.nodes[0];
    if (!node) throw new Error("factory patch is empty");

    act(() => result.current.moveNode(node.id, 100, 100));
    act(() => result.current.moveNode(node.id, 200, 200));
    act(() => result.current.moveNode(node.id, 300, 300));
    expect(result.current.graph.nodes.find((n) => n.id === node.id)).toMatchObject({
      x: 300,
      y: 300,
    });

    act(() => result.current.undo());
    expect(result.current.graph.nodes.find((n) => n.id === node.id)).toMatchObject({
      x: node.x,
      y: node.y,
    });
    expect(result.current.canUndo).toBe(false);
  });

  it("undoes a whole preset replacement", () => {
    const { result } = renderHook(() => useGraph());
    const before = result.current.graph;
    act(() => result.current.resetGraph({ nodes: [], edges: [] }));
    act(() => result.current.undo());
    expect(result.current.graph).toBe(before);
  });
});
