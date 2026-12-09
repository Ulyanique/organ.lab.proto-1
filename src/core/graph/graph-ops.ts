import { defaultParams } from "./params";
import type { GEdge, GNode, Graph, NodeType, ParamValue, PortType } from "./types";

/**
 * Pure, immutable graph operations.
 *
 * Every function returns a new graph (or the *same reference* when the
 * operation is a no-op) so React state updates and memoisation stay cheap.
 * These functions are the unit-tested core of all editing interactions.
 */

let uidCounter = 0;

/** Generate a node id. Uses `crypto.randomUUID` when available. */
export function newId(): string {
  const cryptoObj = globalThis.crypto as Crypto | undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return `n-${cryptoObj.randomUUID()}`;
  }
  return `n${Date.now().toString(36)}${(uidCounter++).toString(36)}`;
}

/** Edge id derived from its endpoints (unique per ordered pair). */
export function edgeId(from: string, to: string): string {
  return `${from}>${to}`;
}

/** True when `target` is reachable from `from` following edge direction. */
export function hasPath(edges: readonly GEdge[], from: string, target: string): boolean {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length > 0) {
    const current = stack.pop() ?? "";
    if (current === target) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const e of edges) if (e.from === current) stack.push(e.to);
  }
  return false;
}

/**
 * Try to connect `from → to`. Returns the original edge list unchanged when
 * the connection would be a self-loop, a duplicate, or would create a cycle.
 * `scale` inputs accept a single incoming cable: the previous one is replaced.
 */
export function connectEdges(
  edges: readonly GEdge[],
  from: string,
  to: string,
  type: PortType,
): GEdge[] {
  if (from === to) return edges as GEdge[];
  if (edges.some((e) => e.from === from && e.to === to)) return edges as GEdge[];
  if (hasPath(edges, to, from)) return edges as GEdge[];
  const base = type === "scale" ? edges.filter((e) => e.to !== to) : [...edges];
  return [...base, { id: edgeId(from, to), from, to }];
}

/** Create a node of `type` at world position `(x, y)` with default params. */
export function createNode(
  type: NodeType,
  x: number,
  y: number,
  id: string = newId(),
): GNode {
  return { id, type, x, y, params: defaultParams(type) };
}

export function addNode(graph: Graph, node: GNode): Graph {
  return { ...graph, nodes: [...graph.nodes, node] };
}

/** Remove a node and every edge touching it. */
export function removeNode(graph: Graph, id: string): Graph {
  return {
    nodes: graph.nodes.filter((n) => n.id !== id),
    edges: graph.edges.filter((e) => e.from !== id && e.to !== id),
  };
}

export function removeEdge(graph: Graph, id: string): Graph {
  return { ...graph, edges: graph.edges.filter((e) => e.id !== id) };
}

/** Set one parameter; untouched nodes keep their object identity. */
export function setNodeParam(
  graph: Graph,
  id: string,
  key: string,
  value: ParamValue,
): Graph {
  return {
    ...graph,
    nodes: graph.nodes.map((n) =>
      n.id === id ? { ...n, params: { ...n.params, [key]: value } } : n,
    ),
  };
}

/** Move a node; untouched nodes keep their object identity. */
export function moveNode(graph: Graph, id: string, x: number, y: number): Graph {
  return {
    ...graph,
    nodes: graph.nodes.map((n) => (n.id === id ? { ...n, x, y } : n)),
  };
}

/** Move a node to the end of the list (rendered on top). No-op if already last. */
export function bringNodeToFront(graph: Graph, id: string): Graph {
  const index = graph.nodes.findIndex((n) => n.id === id);
  if (index === -1 || index === graph.nodes.length - 1) return graph;
  const nodes = [...graph.nodes];
  const [node] = nodes.splice(index, 1);
  if (node) nodes.push(node);
  return { ...graph, nodes };
}

export function connect(graph: Graph, from: string, to: string, type: PortType): Graph {
  const edges = connectEdges(graph.edges, from, to, type);
  return edges === graph.edges ? graph : { ...graph, edges };
}
