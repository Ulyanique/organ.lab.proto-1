import type { GEdge, GNode, NodeType } from "../core/graph/types";

/** Node types used for the fan-out part of the stress patch. */
const GENERATORS: NodeType[] = [
  "organ",
  "chords",
  "pedal",
  "melody",
  "doubler",
  "filter",
];

export interface StressGraphOptions {
  /** Columns before wrapping; 8 matches the factory patch's density. */
  cols?: number;
  nodeWidth?: number;
  rowHeight?: number;
}

/**
 * Synthetic patch for stress measurements: one ГАММА fans out to every other
 * node, which is the worst case for the per-tick `scaleFor` lookups that
 * generative nodes perform. Ids and positions are deterministic so numbers
 * are comparable between runs.
 *
 * Shared by `scripts/stress-check.mjs` (browser + node harness) and the
 * regression test, so the harness cannot drift from what the test measures.
 */
export function buildStressGraph(
  count: number,
  { cols = 8, nodeWidth = 236, rowHeight = 260 }: StressGraphOptions = {},
): { nodes: GNode[]; edges: GEdge[] } {
  const nodes: GNode[] = [];
  const edges: GEdge[] = [];
  if (count <= 0) return { nodes, edges };

  const scaleId = "stress-scale";
  nodes.push({ id: scaleId, type: "scale", x: 0, y: 0, params: {} });

  for (let i = 1; i < count; i++) {
    const type = GENERATORS[(i - 1) % GENERATORS.length] ?? "organ";
    const id = `stress-${i}`;
    nodes.push({
      id,
      type,
      x: (i % cols) * nodeWidth,
      y: Math.floor(i / cols) * rowHeight,
      params: {},
    });
    edges.push({ id: `${scaleId}>${id}`, from: scaleId, to: id });
  }
  return { nodes, edges };
}
