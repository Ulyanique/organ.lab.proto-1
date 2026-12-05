import { useCallback, useRef, useState } from "react";
import {
  addNode as addNodeOp,
  bringNodeToFront,
  connect as connectOp,
  createNode,
  moveNode as moveNodeOp,
  removeEdge as removeEdgeOp,
  removeNode as removeNodeOp,
  setNodeParam,
} from "../core/graph/graph-ops";
import { graphFromHash } from "../core/graph/patch-codec";
import { loadGraph } from "../core/graph/persistence";
import type { Graph, NodeType, ParamValue, PortType } from "../core/graph/types";

export interface GraphController {
  graph: Graph;
  setParam: (id: string, key: string, value: ParamValue) => void;
  moveNode: (id: string, x: number, y: number) => void;
  bringToFront: (id: string) => void;
  addNodeAt: (type: NodeType, x: number, y: number) => void;
  removeNode: (id: string) => void;
  removeEdge: (id: string) => void;
  connect: (from: string, to: string, type: PortType) => void;
  resetGraph: (next: Graph) => void;
  /** Undo the last edit (LABS keymap `edit.undo`). */
  undo: () => void;
  /** Redo the last undone edit (`edit.redo`). */
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}

/** Maximum undo depth; snapshots share structure with live graphs (cheap). */
const HISTORY_LIMIT = 100;

/**
 * Owns the graph state plus its undo history. Every edit goes through
 * `commit`, which records the previous graph before applying a pure
 * operation — so undo/redo (and preset replacement) are uniform.
 * History stacks live in refs (no side effects inside state updaters);
 * a small state counter exposes availability for toolbar buttons.
 */
export function useGraph(): GraphController {
  // A shared `#patch=` link wins over the local auto-save on first load;
  // resolving it in the initializer keeps the import out of an effect.
  const [graph, setGraph] = useState<Graph>(() => {
    const shared =
      typeof window === "undefined" ? null : graphFromHash(window.location.hash);
    return shared ?? loadGraph();
  });
  const graphRef = useRef(graph);
  const pastRef = useRef<Graph[]>([]);
  const futureRef = useRef<Graph[]>([]);
  const [availability, setAvailability] = useState({ canUndo: false, canRedo: false });

  const syncAvailability = useCallback(() => {
    setAvailability({
      canUndo: pastRef.current.length > 0,
      canRedo: futureRef.current.length > 0,
    });
  }, []);

  // Coalescing: continuous gestures (node drag, slider drag, held arrow
  // key) share one history entry keyed by their target; any other edit,
  // undo or redo breaks the run.
  const lastCoalesceRef = useRef<string | null>(null);

  /** Apply a pure graph operation, recording the previous state for undo. */
  const commit = useCallback(
    (op: (g: Graph) => Graph, coalesceKey?: string) => {
      const prev = graphRef.current;
      const next = op(prev);
      if (next === prev) return; // operation was a no-op — no history entry
      const coalesce =
        coalesceKey !== undefined && lastCoalesceRef.current === coalesceKey;
      if (!coalesce) {
        pastRef.current = [...pastRef.current.slice(-(HISTORY_LIMIT - 1)), prev];
      }
      lastCoalesceRef.current = coalesceKey ?? null;
      futureRef.current = [];
      graphRef.current = next;
      setGraph(next);
      syncAvailability();
    },
    [syncAvailability],
  );

  const undo = useCallback(() => {
    const prev = pastRef.current[pastRef.current.length - 1];
    if (!prev) return;
    lastCoalesceRef.current = null;
    pastRef.current = pastRef.current.slice(0, -1);
    futureRef.current = [graphRef.current, ...futureRef.current];
    graphRef.current = prev;
    setGraph(prev);
    syncAvailability();
  }, [syncAvailability]);

  const redo = useCallback(() => {
    const next = futureRef.current[0];
    if (!next) return;
    lastCoalesceRef.current = null;
    futureRef.current = futureRef.current.slice(1);
    pastRef.current = [...pastRef.current, graphRef.current];
    graphRef.current = next;
    setGraph(next);
    syncAvailability();
  }, [syncAvailability]);

  const setParam = useCallback(
    (id: string, key: string, value: ParamValue) => {
      commit((g) => setNodeParam(g, id, key, value), `param:${id}:${key}`);
    },
    [commit],
  );

  const moveNode = useCallback(
    (id: string, x: number, y: number) => {
      commit((g) => moveNodeOp(g, id, x, y), `move:${id}`);
    },
    [commit],
  );

  const bringToFront = useCallback(
    (id: string) => {
      commit((g) => bringNodeToFront(g, id));
    },
    [commit],
  );

  const addNodeAt = useCallback(
    (type: NodeType, x: number, y: number) => {
      commit((g) => addNodeOp(g, createNode(type, x, y)));
    },
    [commit],
  );

  const removeNode = useCallback(
    (id: string) => {
      commit((g) => removeNodeOp(g, id));
    },
    [commit],
  );

  const removeEdge = useCallback(
    (id: string) => {
      commit((g) => removeEdgeOp(g, id));
    },
    [commit],
  );

  const connect = useCallback(
    (from: string, to: string, type: PortType) => {
      commit((g) => connectOp(g, from, to, type));
    },
    [commit],
  );

  /** Replace the whole graph (preset / import / reset) — itself undoable. */
  const resetGraph = useCallback(
    (next: Graph) => {
      commit(() => next);
    },
    [commit],
  );

  return {
    graph,
    setParam,
    moveNode,
    bringToFront,
    addNodeAt,
    removeNode,
    removeEdge,
    connect,
    resetGraph,
    undo,
    redo,
    canUndo: availability.canUndo,
    canRedo: availability.canRedo,
  };
}
