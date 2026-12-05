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
});
