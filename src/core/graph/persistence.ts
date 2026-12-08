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
 * on load. Malformed data is sanitised or replaced with the default
 * patch. Unreadable or unsupported stored envelopes are not overwritten
 * until the user explicitly chooses to replace them.
 *
 * The graph schema version is independent of the application SemVer:
 * bump it only for breaking changes to the stored shape, and add a
 * migration path from the previous version.
 */
export const GRAPH_SCHEMA_VERSION = 3;
export const GRAPH_STORAGE_KEY = "organum.graph.v3";
export const LEGACY_STORAGE_KEY = "organum.graph.v2";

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
    // Refuse unknown envelopes; accepting a future schema would silently
    // discard fields and then autosave the damaged graph as v3.
    return parsed.version === GRAPH_SCHEMA_VERSION ? sanitizeGraph(parsed.graph) : null;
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

/** True when sanitisation keeps every value present in the stored graph.
 * Missing fields may be filled with defaults, but removed or changed values
 * must remain recoverable instead of being silently overwritten. */
function preservesInput(input: unknown, output: unknown): boolean {
  if (Array.isArray(input)) {
    return (
      Array.isArray(output) &&
      input.length === output.length &&
      input.every((value, i) => preservesInput(value, output[i]))
    );
  }
  if (isRecord(input)) {
    return (
      isRecord(output) &&
      Object.keys(input).every(
        (key) => Object.hasOwn(output, key) && preservesInput(input[key], output[key]),
      )
    );
  }
  return Object.is(input, output);
}

function safeStoredGraph(raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return false;
    const wrapped = "graph" in parsed;
    if (
      wrapped &&
      (parsed.version !== GRAPH_SCHEMA_VERSION ||
        Object.keys(parsed).some((key) => !["version", "savedAt", "graph"].includes(key)))
    )
      return false;
    const input = wrapped ? parsed.graph : parsed;
    const graph = sanitizeGraph(input);
    return graph !== null && preservesInput(input, graph);
  } catch {
    return false;
  }
}

/** Autosave must not bypass an unreadable or newer stored entry without consent. */
export type GraphStorageStatus = "ready" | "protected" | "unavailable";

export function graphStorageStatus(
  storage: KeyValueStorage | null = defaultStorage(),
): GraphStorageStatus {
  if (!storage) return "unavailable";
  try {
    const raw = storage.getItem(GRAPH_STORAGE_KEY) ?? storage.getItem(LEGACY_STORAGE_KEY);
    return raw !== null && !safeStoredGraph(raw) ? "protected" : "ready";
  } catch {
    return "unavailable";
  }
}

/** Unmodified saved value, for a user-requested recovery download. */
export function rawStoredGraph(
  storage: KeyValueStorage | null = defaultStorage(),
): string | null {
  try {
    return (
      storage?.getItem(GRAPH_STORAGE_KEY) ?? storage?.getItem(LEGACY_STORAGE_KEY) ?? null
    );
  } catch {
    return null;
  }
}

/** Persist the graph. Protected entries require explicit overwrite consent. */
export function saveGraph(
  graph: Graph,
  storage: KeyValueStorage | null = defaultStorage(),
  expectedProtectedRaw?: string,
): boolean {
  if (!storage) return false;
  try {
    const existing =
      storage.getItem(GRAPH_STORAGE_KEY) ?? storage.getItem(LEGACY_STORAGE_KEY);
    if (expectedProtectedRaw !== undefined) {
      // A different tab may have changed the saved value during confirmation.
      if (existing !== expectedProtectedRaw || safeStoredGraph(existing)) return false;
    } else if (existing !== null && !safeStoredGraph(existing)) {
      return false;
    }
    storage.setItem(GRAPH_STORAGE_KEY, serializeGraph(graph));
    return true;
  } catch {
    return false;
  }
}

/** Snapshot includes the selected key so removal/fallback cannot be mistaken for a match. */
export type GraphSnapshot = { key: string; raw: string | null };
export type SyncStatus = GraphStorageStatus | "conflict";
export type SyncResult = { status: SyncStatus; snapshot?: GraphSnapshot };

export function readGraphSnapshot(
  storage: KeyValueStorage | null = defaultStorage(),
): GraphSnapshot | undefined {
  if (!storage) return undefined;
  try {
    const current = storage.getItem(GRAPH_STORAGE_KEY);
    if (current !== null) return { key: GRAPH_STORAGE_KEY, raw: current };
    return { key: LEGACY_STORAGE_KEY, raw: storage.getItem(LEGACY_STORAGE_KEY) };
  } catch {
    return undefined;
  }
}

function sameSnapshot(a: GraphSnapshot, b: GraphSnapshot): boolean {
  return a.key === b.key && a.raw === b.raw;
}

function snapshotMatchesGraph(snapshot: GraphSnapshot, graph: Graph): boolean {
  if (snapshot.raw === null || !safeStoredGraph(snapshot.raw)) return false;
  return JSON.stringify(parsePersistedGraph(snapshot.raw)) === JSON.stringify(graph);
}

/** Best-effort optimistic conflict detection; localStorage has no atomic CAS. */
export function graphSyncStatus(
  graph: Graph,
  expected: GraphSnapshot | undefined,
  storage: KeyValueStorage | null = defaultStorage(),
): SyncResult {
  const current = readGraphSnapshot(storage);
  if (!current) return { status: "unavailable" };
  if (current.raw !== null && !safeStoredGraph(current.raw))
    return { status: "protected" };
  if (
    !expected ||
    (!sameSnapshot(expected, current) && !snapshotMatchesGraph(current, graph))
  ) {
    return { status: "conflict" };
  }
  return { status: "ready", snapshot: current };
}

/** Write only if the observed value is unchanged, or explicitly confirmed as replacement. */
export function saveGraphSnapshot(
  graph: Graph,
  expected: GraphSnapshot | undefined,
  replace = false,
  storage: KeyValueStorage | null = defaultStorage(),
): SyncResult {
  if (!storage) return { status: "unavailable" };
  const current = readGraphSnapshot(storage);
  if (!current) return { status: "unavailable" };
  if (!expected || !sameSnapshot(expected, current)) {
    if (!replace && snapshotMatchesGraph(current, graph))
      return { status: "ready", snapshot: current };
    return {
      status:
        current.raw !== null && !safeStoredGraph(current.raw) ? "protected" : "conflict",
    };
  }
  if (!replace && current.raw !== null && !safeStoredGraph(current.raw))
    return { status: "protected" };
  // Avoid a new timestamp (and a false conflict in another tab) for no-op saves.
  if (
    !replace &&
    current.key === GRAPH_STORAGE_KEY &&
    snapshotMatchesGraph(current, graph)
  ) {
    return { status: "ready", snapshot: current };
  }
  try {
    const raw = serializeGraph(graph);
    storage.setItem(GRAPH_STORAGE_KEY, raw);
    return { status: "ready", snapshot: { key: GRAPH_STORAGE_KEY, raw } };
  } catch {
    return { status: "unavailable" };
  }
}
