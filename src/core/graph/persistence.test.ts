import { describe, expect, it } from "vitest";
import { defaultGraph } from "./default-graph";
import legacyFixture from "../../../tests/fixtures/graph-v2-factory.json";
import { createNode } from "./graph-ops";
import {
  GRAPH_SCHEMA_VERSION,
  GRAPH_STORAGE_KEY,
  loadGraph,
  graphStorageStatus,
  graphSyncStatus,
  readGraphSnapshot,
  saveGraphSnapshot,
  rawStoredGraph,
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

  it("preserves old overlapping positions in both legacy and v3 saves", () => {
    const saved = defaultGraph();
    saved.nodes.find((node) => node.id === "orgB")!.y = 230;
    saved.nodes.find((node) => node.id === "orgC")!.y = 460;
    for (const payload of [JSON.stringify(saved), serializeGraph(saved)]) {
      const storage = new MemoryStorage();
      storage.setItem(GRAPH_STORAGE_KEY, payload);
      expect(loadGraph(storage)).toEqual(saved);
      expect(storage.getItem(GRAPH_STORAGE_KEY)).toBe(payload);
    }
  });

  it("rejects future or malformed schema envelopes", () => {
    for (const version of [0, 2, 4, "3", null, undefined]) {
      expect(
        parsePersistedGraph(JSON.stringify({ version, graph: defaultGraph() })),
      ).toBeNull();
    }
  });

  it("never throws on hostile JSON fields and ignores inherited node names", () => {
    const raw = JSON.stringify({
      nodes: [
        { id: "x", type: "constructor", params: {} },
        { id: "y", type: "__proto__", params: {} },
        { id: "z", type: { toString: null, valueOf: null }, params: {} },
        { id: "p", type: "organ", params: 42 },
        { id: "q", type: "organ", params: { bright: { toString: null, valueOf: null } } },
      ],
      edges: [],
    });
    expect(() => parsePersistedGraph(raw)).not.toThrow();
    const parsed = parsePersistedGraph(raw);
    expect(parsed?.nodes.map((n) => n.id)).toEqual(["p", "q"]);
    expect(parsed?.nodes[1]?.params.bright).toBe(createNode("organ", 0, 0).params.bright);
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

  it("migrates the actual factory patch from the pre-v3 repository", () => {
    const storage = new MemoryStorage();
    const original = JSON.stringify(legacyFixture);
    storage.setItem("organum.graph.v2", original);
    expect(graphStorageStatus(storage)).toBe("ready");
    const migrated = loadGraph(storage);
    expect(migrated.nodes).toHaveLength(legacyFixture.nodes.length);
    expect(migrated.edges).toEqual(legacyFixture.edges);
    for (const node of legacyFixture.nodes) {
      const result = migrated.nodes.find((item) => item.id === node.id);
      expect(result).toMatchObject(node);
    }
    expect(saveGraph(migrated, storage)).toBe(true);
    expect(storage.getItem("organum.graph.v2")).toBe(original);
    expect(loadGraph(storage)).toEqual(migrated);
  });

  it("migrates a legacy v2 entry when no v3 entry exists", () => {
    const storage = new MemoryStorage();
    storage.setItem("organum.graph.v2", JSON.stringify(defaultGraph()));
    expect(loadGraph(storage)).toEqual(defaultGraph());
  });

  it("preserves newer, corrupt and lossy entries until explicitly replaced", () => {
    const originals = [
      "{broken",
      "",
      JSON.stringify({ version: 4, graph: defaultGraph() }),
      JSON.stringify({
        version: 3,
        graph: { nodes: [{ id: "f", type: "future-node" }], edges: [] },
      }),
      JSON.stringify({
        version: 3,
        graph: {
          nodes: [{ id: "f", type: "organ", x: 0, y: 0, params: { future: 42 } }],
          edges: [],
        },
      }),
      JSON.stringify({ version: 3, graph: defaultGraph(), futureField: 123 }),
    ];
    for (const original of originals) {
      const storage = new MemoryStorage();
      storage.setItem(GRAPH_STORAGE_KEY, original);
      expect(graphStorageStatus(storage)).toBe("protected");
      expect(saveGraph(defaultGraph(), storage)).toBe(false);
      expect(rawStoredGraph(storage)).toBe(original);
      expect(saveGraph(defaultGraph(), storage, "different old value")).toBe(false);
      expect(rawStoredGraph(storage)).toBe(original);
      expect(saveGraph(defaultGraph(), storage, original)).toBe(true);
      expect(graphStorageStatus(storage)).toBe("ready");
    }
  });

  it("accepts old v3 data missing newly added defaults without blocking autosave", () => {
    const storage = new MemoryStorage();
    storage.setItem(
      GRAPH_STORAGE_KEY,
      JSON.stringify({
        version: 3,
        savedAt: "old",
        graph: { nodes: [{ id: "s", type: "scale", x: 0, y: 0, params: {} }], edges: [] },
      }),
    );
    expect(graphStorageStatus(storage)).toBe("ready");
    const graph = loadGraph(storage);
    expect(graph.nodes[0]?.params).toEqual(createNode("scale", 0, 0).params);
    expect(saveGraph(graph, storage)).toBe(true);
  });

  it("protects lossy legacy data before writing a v3 migration", () => {
    const storage = new MemoryStorage();
    const raw = JSON.stringify({ nodes: [{ id: "old", type: "future" }], edges: [] });
    storage.setItem("organum.graph.v2", raw);
    expect(graphStorageStatus(storage)).toBe("protected");
    expect(rawStoredGraph(storage)).toBe(raw);
    expect(saveGraph(loadGraph(storage), storage)).toBe(false);
    expect(storage.getItem(GRAPH_STORAGE_KEY)).toBeNull();
    expect(saveGraph(defaultGraph(), storage, raw)).toBe(true);
    expect(storage.getItem("organum.graph.v2")).toBe(raw);
  });

  it("does not fall back to overwriting a rejected newer v3 when a legacy entry exists", () => {
    const storage = new MemoryStorage();
    const raw = JSON.stringify({ version: 4, graph: defaultGraph() });
    storage.setItem(GRAPH_STORAGE_KEY, raw);
    storage.setItem("organum.graph.v2", JSON.stringify(defaultGraph()));
    expect(loadGraph(storage)).toEqual(defaultGraph());
    expect(saveGraph(defaultGraph(), storage)).toBe(false);
    expect(storage.getItem(GRAPH_STORAGE_KEY)).toBe(raw);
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

describe("optimistic autosave snapshots", () => {
  it("detects another tab's changes on save even without a storage event", () => {
    const storage = new MemoryStorage();
    const graph = defaultGraph();
    saveGraph(graph, storage);
    const snapshot = readGraphSnapshot(storage);
    const newer = {
      ...graph,
      nodes: graph.nodes.map((node, i) => (i === 0 ? { ...node, x: node.x + 10 } : node)),
    };
    saveGraph(newer, storage);
    const original = storage.getItem(GRAPH_STORAGE_KEY);
    expect(graphSyncStatus(graph, snapshot, storage).status).toBe("conflict");
    expect(saveGraphSnapshot(graph, snapshot, false, storage).status).toBe("conflict");
    expect(storage.getItem(GRAPH_STORAGE_KEY)).toBe(original);
  });

  it("does not rewrite identical graphs and adopts identical changes from another tab", () => {
    const storage = new MemoryStorage();
    const graph = defaultGraph();
    saveGraph(graph, storage);
    const snapshot = readGraphSnapshot(storage);
    const original = storage.getItem(GRAPH_STORAGE_KEY);
    expect(saveGraphSnapshot(graph, snapshot, false, storage).status).toBe("ready");
    expect(storage.getItem(GRAPH_STORAGE_KEY)).toBe(original);
    const equivalent = serializeGraph(graph, new Date("2020-01-01"));
    storage.setItem(GRAPH_STORAGE_KEY, equivalent);
    expect(saveGraphSnapshot(graph, snapshot, false, storage)).toEqual({
      status: "ready",
      snapshot: { key: GRAPH_STORAGE_KEY, raw: equivalent },
    });
  });

  it("recognizes deletion, changed legacy fallback, and concurrent first save", () => {
    const storage = new MemoryStorage();
    const graph = defaultGraph();
    const empty = readGraphSnapshot(storage);
    saveGraph(
      {
        ...graph,
        nodes: graph.nodes.map((node, i) =>
          i === 0 ? { ...node, x: node.x + 10 } : node,
        ),
      },
      storage,
    );
    expect(saveGraphSnapshot(graph, empty, false, storage).status).toBe("conflict");
    const snapshot = readGraphSnapshot(storage);
    storage.setItem("organum.graph.v2", JSON.stringify(graph));
    storage.data.delete(GRAPH_STORAGE_KEY);
    expect(saveGraphSnapshot(graph, snapshot, false, storage).status).toBe("ready"); // same graph, safe to adopt
    storage.data.delete("organum.graph.v2");
    expect(saveGraphSnapshot(graph, snapshot, false, storage).status).toBe("conflict");
  });

  it("requires an unchanged snapshot even for a confirmed replacement", () => {
    const storage = new MemoryStorage();
    const graph = defaultGraph();
    storage.setItem(GRAPH_STORAGE_KEY, "broken");
    const snapshot = readGraphSnapshot(storage);
    storage.setItem(GRAPH_STORAGE_KEY, "changed");
    expect(saveGraphSnapshot(graph, snapshot, true, storage).status).toBe("protected");
    expect(storage.getItem(GRAPH_STORAGE_KEY)).toBe("changed");
    const fresh = readGraphSnapshot(storage);
    expect(saveGraphSnapshot(graph, fresh, true, storage).status).toBe("ready");
  });

  it("does not guess the original snapshot after a storage read failure", () => {
    const storage = new MemoryStorage();
    expect(graphSyncStatus(defaultGraph(), undefined, storage).status).toBe("conflict");
    expect(saveGraphSnapshot(defaultGraph(), undefined, false, storage).status).toBe(
      "conflict",
    );
    expect(
      saveGraphSnapshot(defaultGraph(), readGraphSnapshot(storage), true, storage).status,
    ).toBe("ready");
    expect(readGraphSnapshot(null)).toBeUndefined();
    expect(saveGraphSnapshot(defaultGraph(), undefined, false, null).status).toBe(
      "unavailable",
    );
  });
});
