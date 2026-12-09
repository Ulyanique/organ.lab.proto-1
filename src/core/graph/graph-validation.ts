import { edgeId } from "./graph-ops";
import { NODE_DEFS } from "./node-defs";
import { sanitizeParams } from "./params";
import type { GEdge, GNode, Graph, NodeType } from "./types";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeNode(raw: unknown): GNode | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.id !== "string" ||
    raw.id === "" ||
    typeof raw.type !== "string" ||
    !Object.hasOwn(NODE_DEFS, raw.type)
  )
    return null;
  const type = raw.type as NodeType;
  const finite = (v: unknown, fallback: number): number =>
    typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return {
    id: raw.id,
    type,
    x: finite(raw.x, 0),
    y: finite(raw.y, 0),
    params: sanitizeParams(type, raw.params),
  };
}

/**
 * Validate and repair an untrusted graph-shaped value.
 * Drops unknown/duplicate nodes, fills missing parameters with defaults,
 * and drops dangling, duplicate or self-loop edges.
 * Returns `null` when the shape is not a graph at all.
 */
export function sanitizeGraph(input: unknown): Graph | null {
  if (!isRecord(input) || !Array.isArray(input.nodes) || !Array.isArray(input.edges)) {
    return null;
  }
  const nodes: GNode[] = [];
  const seenIds = new Set<string>();
  for (const raw of input.nodes) {
    const node = sanitizeNode(raw);
    if (node && !seenIds.has(node.id)) {
      seenIds.add(node.id);
      nodes.push(node);
    }
  }
  const edges: GEdge[] = [];
  const seenEdges = new Set<string>();
  for (const raw of input.edges) {
    if (!isRecord(raw)) continue;
    const { from, to } = raw;
    if (typeof from !== "string" || typeof to !== "string") continue;
    if (from === to || !seenIds.has(from) || !seenIds.has(to)) continue;
    const key = `${from}>${to}`;
    if (seenEdges.has(key)) continue;
    seenEdges.add(key);
    edges.push({
      id: typeof raw.id === "string" && raw.id !== "" ? raw.id : edgeId(from, to),
      from,
      to,
    });
  }
  return { nodes, edges };
}
