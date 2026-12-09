import { expect, it, vi } from "vitest";
import { createNode } from "../core/graph/graph-ops";
import type { NodeType } from "../core/graph/types";
import type { RuntimeNode } from "./types";
import { tickGenerators } from "./runtime-scheduling";

it("ticks scale and chord producers before dependent generators regardless of graph order", () => {
  const order: string[] = [];
  const make = (type: NodeType, id: string): RuntimeNode => ({
    node: createNode(type, 0, 0, id),
    update: vi.fn(),
    dispose: vi.fn(),
    tick: (until) => order.push(`${id}:${until}`),
  });
  const map = new Map([
    ["melody", make("melody", "melody")],
    ["chords2", make("chords", "chords2")],
    ["pedal", make("pedal", "pedal")],
    ["scale", make("scale", "scale")],
    ["chords1", make("chords", "chords1")],
  ]);
  tickGenerators(map, 2.4);
  expect(order).toEqual([
    "scale:2.4",
    "chords2:2.4",
    "chords1:2.4",
    "melody:2.4",
    "pedal:2.4",
  ]);
});
