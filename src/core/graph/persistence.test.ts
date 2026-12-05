import { describe, expect, it } from "vitest";
import { defaultGraph } from "./default-graph";
import { createNode } from "./graph-ops";
import {
  GRAPH_SCHEMA_VERSION,
  GRAPH_STORAGE_KEY,
  loadGraph,
  parsePersistedGraph,
  sanitizeGraph,
  saveGraph,
  serializeGraph,
  type KeyValueStorage,
} from "./persistence";

class MemoryStorage implements KeyValueStorage {
  data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

describe("serializeGraph / parsePersistedGraph", () => {
  it("round-trips through the v3 envelope", () => {
    const graph = defaultGraph();
    const raw = serializeGraph(graph, new Date("2026-01-01T00:00:00.000Z"));
    const envelope = JSON.parse(raw) as Record<string, unknown>;
    expect(envelope.version).toBe(GRAPH_SCHEMA_VERSION);
    expect(envelope.savedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(parsePersistedGraph(raw)).toEqual(graph);
  });

  it("migrates legacy v2 bare-graph payloads", () => {
    const legacy = JSON.stringify(defaultGraph());
    expect(parsePersistedGraph(legacy)).toEqual(defaultGraph());
  });

  it("returns null for garbage instead of throwing", () => {
    expect(parsePersistedGraph(null)).toBeNull();
    expect(parsePersistedGraph("")).toBeNull();
    expect(parsePersistedGraph("{not json")).toBeNull();
    expect(parsePersistedGraph(JSON.stringify({ hello: "world" }))).toBeNull();
    expect(parsePersistedGraph(JSON.stringify([1, 2, 3]))).toBeNull();
  });
});

describe("sanitizeGraph", () => {
  it("fills missing params with defaults and clamps ranges", () => {
    const g = sanitizeGraph({
      nodes: [
        { id: "o", type: "organ", x: 1, y: 2, params: { bright: 999999, bogus: 1 } },
      ],
      edges: [],
    });
    expect(g?.nodes[0]?.params.bright).toBe(9000);
    expect(g?.nodes[0]?.params.level).toBe(0.7);
    expect(g?.nodes[0]?.params).not.toHaveProperty("bogus");
  });

  it("drops unknown node types, duplicate ids and invalid positions", () => {
    const g = sanitizeGraph({
      nodes: [
        { id: "a", type: "nope", x: 0, y: 0, params: {} },
        { id: "b", type: "scale", x: "left", y: null, params: {} },
        { id: "b", type: "scale", x: 5, y: 5, params: {} },
        { id: "", type: "scale", x: 0, y: 0, params: {} },
        "junk",
      ],
      edges: [],
    });
    expect(g?.nodes).toHaveLength(1);
    expect(g?.nodes[0]).toMatchObject({ id: "b", x: 0, y: 0 });
  });

  it("drops dangling, duplicate and self-loop edges", () => {
    const g = sanitizeGraph({
      nodes: [
        { id: "a", type: "scale", x: 0, y: 0, params: {} },
        { id: "b", type: "chords", x: 0, y: 0, params: {} },
      ],
      edges: [
        { id: "a>b", from: "a", to: "b" },
        { id: "dup", from: "a", to: "b" },
        { id: "self", from: "a", to: "a" },
        { id: "ghost", from: "a", to: "missing" },
        { nope: true },
      ],
    });
    expect(g?.edges).toEqual([{ id: "a>b", from: "a", to: "b" }]);
  });

  it("regenerates a missing edge id", () => {
    const g = sanitizeGraph({
      nodes: [
        { id: "a", type: "scale", x: 0, y: 0, params: {} },
        { id: "b", type: "chords", x: 0, y: 0, params: {} },
      ],
      edges: [{ from: "a", to: "b" }],
    });
    expect(g?.edges[0]?.id).toBe("a>b");
  });

  it("coerces invalid select values back to defaults", () => {
    const g = sanitizeGraph({
      nodes: [
        { id: "s", type: "scale", x: 0, y: 0, params: { mode: "lydian-ish", root: "3" } },
      ],
      edges: [],
    });
    expect(g?.nodes[0]?.params.mode).toBe("phrygian");
    expect(g?.nodes[0]?.params.root).toBe("3");
  });
});

describe("loadGraph / saveGraph with storage", () => {
  it("returns the default patch when storage is empty", () => {
    expect(loadGraph(new MemoryStorage())).toEqual(defaultGraph());
  });

  it("saves under the v3 key and loads it back", () => {
    const storage = new MemoryStorage();
    const graph = { nodes: [createNode("scale", 3, 4, "only")], edges: [] };
    expect(saveGraph(graph, storage)).toBe(true);
    expect(storage.data.has(GRAPH_STORAGE_KEY)).toBe(true);
    expect(loadGraph(storage)).toEqual(graph);
  });

  it("migrates a legacy v2 entry when no v3 entry exists", () => {
    const storage = new MemoryStorage();
    storage.setItem("organum.graph.v2", JSON.stringify(defaultGraph()));
    expect(loadGraph(storage)).toEqual(defaultGraph());
  });

  it("survives a throwing storage", () => {
    const throwing: KeyValueStorage = {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("denied");
      },
    };
    expect(loadGraph(throwing)).toEqual(defaultGraph());
    expect(saveGraph(defaultGraph(), throwing)).toBe(false);
  });

  it("handles a null storage (SSR / privacy mode)", () => {
    expect(loadGraph(null)).toEqual(defaultGraph());
    expect(saveGraph(defaultGraph(), null)).toBe(false);
  });
});
