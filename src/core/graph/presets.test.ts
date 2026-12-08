import { describe, expect, it } from "vitest";
import { defaultGraph } from "./default-graph";
import { hasPath } from "./graph-ops";
import { NODE_W, nodeHeight } from "./layout";
import { sanitizeGraph } from "./persistence";
import { PRESETS, getPreset } from "./presets";

describe("PRESETS", () => {
  it("has unique ids and includes the factory patch", () => {
    const ids = PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(getPreset("factory").build()).toEqual(defaultGraph());
  });

  it("getPreset falls back to the first preset", () => {
    expect(getPreset("no-such").id).toBe(PRESETS[0]?.id);
  });

  it.each(PRESETS.map((p) => [p.id, p] as const))(
    "preset %s is valid, sanitises to itself and is acyclic",
    (_id, preset) => {
      const graph = preset.build();
      expect(sanitizeGraph(graph)).toEqual(graph);
      const ids = new Set(graph.nodes.map((n) => n.id));
      for (const edge of graph.edges) {
        expect(ids.has(edge.from)).toBe(true);
        expect(ids.has(edge.to)).toBe(true);
        expect(hasPath(graph.edges, edge.to, edge.from)).toBe(false);
      }
    },
  );

  it.each(PRESETS.map((p) => [p.id, p] as const))(
    "preset %s gives every pair of nodes at least 20 world pixels of clearance",
    (_id, preset) => {
      const { nodes } = preset.build();
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i]!;
          const b = nodes[j]!;
          // DOM borders add two pixels to the height calculated by layout.
          const separated =
            a.x + NODE_W + 20 <= b.x ||
            b.x + NODE_W + 20 <= a.x ||
            a.y + nodeHeight(a) + 2 + 20 <= b.y ||
            b.y + nodeHeight(b) + 2 + 20 <= a.y;
          expect(separated, `${a.id} and ${b.id}`).toBe(true);
        }
      }
    },
  );

  it("timbre preset showcases the filter node", () => {
    const graph = getPreset("timbre").build();
    expect(graph.nodes.some((n) => n.type === "filter")).toBe(true);
    expect(graph.edges.some((e) => e.to === "filter")).toBe(true);
  });

  it("minimal preset is truly minimal", () => {
    const graph = getPreset("minimal").build();
    expect(graph.nodes).toHaveLength(4);
    expect(graph.nodes.map((n) => n.type)).toEqual(["scale", "pedal", "organ", "output"]);
  });

  it("builders return fresh objects each call", () => {
    const a = getPreset("timbre").build();
    const b = getPreset("timbre").build();
    expect(a).toEqual(b);
    expect(a.nodes[0]).not.toBe(b.nodes[0]);
  });
});
