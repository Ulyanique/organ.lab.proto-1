import { describe, expect, it } from "vitest";
import { defaultGraph } from "./default-graph";
import {
  addNode,
  bringNodeToFront,
  connect,
  connectEdges,
  createNode,
  edgeId,
  hasPath,
  moveNode,
  newId,
  removeEdge,
  removeNode,
  setNodeParam,
} from "./graph-ops";
import { defaultParams } from "./params";
import type { GEdge, Graph } from "./types";

const e = (from: string, to: string): GEdge => ({ id: edgeId(from, to), from, to });

function smallGraph(): Graph {
  return {
    nodes: [
      createNode("scale", 0, 0, "a"),
      createNode("chords", 100, 0, "b"),
      createNode("organ", 200, 0, "c"),
    ],
    edges: [e("a", "b"), e("b", "c")],
  };
}

describe("newId / edgeId", () => {
  it("generates unique ids", () => {
    const ids = new Set(Array.from({ length: 100 }, () => newId()));
    expect(ids.size).toBe(100);
    for (const id of ids) expect(id.length).toBeGreaterThan(0);
  });

  it("edgeId encodes the ordered pair", () => {
    expect(edgeId("a", "b")).toBe("a>b");
  });
});

describe("hasPath", () => {
  const edges = [e("a", "b"), e("b", "c"), e("a", "c")];

  it("finds direct and transitive paths", () => {
    expect(hasPath(edges, "a", "b")).toBe(true);
    expect(hasPath(edges, "a", "c")).toBe(true);
  });

  it("respects direction", () => {
    expect(hasPath(edges, "c", "a")).toBe(false);
    expect(hasPath(edges, "b", "a")).toBe(false);
  });

  it("handles missing nodes and cycles without looping", () => {
    expect(hasPath([], "a", "b")).toBe(false);
    const cyclic = [e("a", "b"), e("b", "a")];
    expect(hasPath(cyclic, "a", "zzz")).toBe(false);
    expect(hasPath(cyclic, "a", "b")).toBe(true);
  });
});

describe("connectEdges", () => {
  it("adds a valid edge", () => {
    const edges = connectEdges([e("a", "b")], "b", "c", "note");
    expect(edges).toEqual([e("a", "b"), e("b", "c")]);
  });

  it("rejects self-loops, duplicates and cycles (same reference)", () => {
    const edges = [e("a", "b"), e("b", "c")];
    expect(connectEdges(edges, "a", "a", "note")).toBe(edges);
    expect(connectEdges(edges, "a", "b", "note")).toBe(edges);
    expect(connectEdges(edges, "c", "a", "note")).toBe(edges);
    expect(connectEdges(edges, "c", "b", "note")).toBe(edges);
  });

  it("replaces the previous incoming cable for scale inputs", () => {
    const edges = [e("x", "b"), e("b", "c")];
    const next = connectEdges(edges, "a", "b", "scale");
    expect(next).toEqual([e("b", "c"), e("a", "b")]);
  });

  it("allows multiple incoming cables for note/audio inputs", () => {
    const edges = [e("x", "c")];
    expect(connectEdges(edges, "b", "c", "note")).toHaveLength(2);
    expect(connectEdges(edges, "b", "c", "audio")).toHaveLength(2);
  });
});

describe("createNode / addNode", () => {
  it("creates a node with default params", () => {
    const node = createNode("melody", 10, 20, "m1");
    expect(node).toEqual({
      id: "m1",
      type: "melody",
      x: 10,
      y: 20,
      params: defaultParams("melody"),
    });
  });

  it("appends immutably", () => {
    const g = smallGraph();
    const node = createNode("pedal", 0, 100, "p");
    const next = addNode(g, node);
    expect(next.nodes).toHaveLength(4);
    expect(next.nodes[3]).toBe(node);
    expect(g.nodes).toHaveLength(3);
  });
});

describe("removeNode / removeEdge", () => {
  it("removes the node and all touching edges", () => {
    const g = smallGraph();
    const next = removeNode(g, "b");
    expect(next.nodes.map((n) => n.id)).toEqual(["a", "c"]);
    expect(next.edges).toEqual([]);
  });

  it("removes a single edge", () => {
    const g = smallGraph();
    expect(removeEdge(g, "a>b").edges).toEqual([e("b", "c")]);
  });
});

describe("setNodeParam / moveNode", () => {
  it("updates only the target node (others keep identity)", () => {
    const g = smallGraph();
    const next = setNodeParam(g, "b", "length", 20);
    expect(next.nodes[1]?.params.length).toBe(20);
    expect(next.nodes[0]).toBe(g.nodes[0]);
    expect(next.nodes[2]).toBe(g.nodes[2]);
    expect(g.nodes[1]?.params.length).not.toBe(20);
  });

  it("moves only the target node", () => {
    const g = smallGraph();
    const next = moveNode(g, "a", 55, 66);
    expect(next.nodes[0]).toMatchObject({ x: 55, y: 66 });
    expect(next.nodes[1]).toBe(g.nodes[1]);
  });
});

describe("bringNodeToFront", () => {
  it("moves the node to the end", () => {
    const g = smallGraph();
    expect(bringNodeToFront(g, "a").nodes.map((n) => n.id)).toEqual(["b", "c", "a"]);
  });

  it("is a no-op (same reference) when already last or missing", () => {
    const g = smallGraph();
    expect(bringNodeToFront(g, "c")).toBe(g);
    expect(bringNodeToFront(g, "missing")).toBe(g);
  });
});

describe("connect (graph level)", () => {
  it("returns the same graph for invalid connections", () => {
    const g = smallGraph();
    expect(connect(g, "c", "a", "audio")).toBe(g);
    expect(connect(g, "a", "c", "scale").nodes).toBe(g.nodes);
  });
});

describe("defaultGraph", () => {
  it("produces a coherent factory patch", () => {
    const g = defaultGraph();
    const ids = new Set(g.nodes.map((n) => n.id));
    expect(ids.size).toBe(g.nodes.length);
    for (const edge of g.edges) {
      expect(ids.has(edge.from)).toBe(true);
      expect(ids.has(edge.to)).toBe(true);
    }
    expect(g.nodes.map((n) => n.type)).toContain("scale");
    expect(g.nodes.map((n) => n.type)).toContain("output");
    // The factory patch must be acyclic.
    for (const edge of g.edges) {
      expect(hasPath(g.edges, edge.to, edge.from)).toBe(false);
    }
  });

  it("returns fresh objects on each call", () => {
    const a = defaultGraph();
    const b = defaultGraph();
    expect(a).toEqual(b);
    expect(a.nodes[0]).not.toBe(b.nodes[0]);
  });
});
