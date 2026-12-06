import { defaultGraph } from "./default-graph";
import { edgeId } from "./graph-ops";
import { NODE_DEFS } from "./node-defs";
import { sanitizeParams } from "./params";
import type { GEdge, GNode, Graph, NodeType } from "./types";

/**
 * Versioned graph persistence.
 *
 * Storage schema v3 wraps the graph in an envelope:
 * `{ version: 3, savedAt: <ISO>, graph: {...} }` under `organum.graph.v3`.
 * Legacy v2 payloads (a bare graph under `organum.graph.v2`) are migrated
 * on load. Anything malformed is sanitised or replaced with the default
 * patch — loading must never throw.
 *
 * The graph schema version is independent of the application SemVer:
 * bump it only for breaking changes to the stored shape, and add a
 * migration path from the previous version.
 */
export const GRAPH_SCHEMA_VERSION = 3;
export const GRAPH_STORAGE_KEY = "organum.graph.v3";
const LEGACY_STORAGE_KEY = "organum.graph.v2";

export interface PersistedGraph {
  version: number;
  savedAt: string;
  graph: Graph;
}

/** Minimal storage contract (satisfied by `localStorage`). Injectable for tests. */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function serializeGraph(graph: Graph, savedAt: Date = new Date()): string {
  const envelope: PersistedGraph = {
    version: GRAPH_SCHEMA_VERSION,
    savedAt: savedAt.toISOString(),
    graph,
  };
  return JSON.stringify(envelope);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeNode(raw: unknown): GNode | null {
  if (!isRecord(raw)) return null;
  const type = raw.type as NodeType;
  if (typeof raw.id !== "string" || raw.id === "" || !NODE_DEFS[type]) return null;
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

/** Parse a stored payload (v3 envelope or legacy v2 bare graph). Never throws. */
export function parsePersistedGraph(raw: string | null): Graph | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (isRecord(parsed) && "graph" in parsed) {
    // v3 envelope (or a future wrapper): sanitise the inner graph.
    return sanitizeGraph(parsed.graph);
  }
  // Legacy v2: the payload itself was the graph.
  return sanitizeGraph(parsed);
}

function defaultStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/** Load the stored graph, migrating legacy payloads; falls back to the default patch. */
export function loadGraph(storage: KeyValueStorage | null = defaultStorage()): Graph {
  if (!storage) return defaultGraph();
  try {
    const current = parsePersistedGraph(storage.getItem(GRAPH_STORAGE_KEY));
    if (current) return current;
    const legacy = parsePersistedGraph(storage.getItem(LEGACY_STORAGE_KEY));
    if (legacy) return legacy;
  } catch {
    /* storage unavailable — fall through to the default patch */
  }
  return defaultGraph();
}

/** Persist the graph. Returns `false` instead of throwing when storage fails. */
export function saveGraph(
  graph: Graph,
  storage: KeyValueStorage | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(GRAPH_STORAGE_KEY, serializeGraph(graph));
    return true;
  } catch {
    return false;
  }
}
