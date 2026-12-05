import { useCallback, useState } from "react";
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
}

/**
 * Owns the graph state. Every action is a stable callback delegating to a
 * pure operation in `graph-ops.ts`, so components can be memoised and the
 * audio/persistence sync layers see referentially-stable handlers.
 */
export function useGraph(): GraphController {
  const [graph, setGraph] = useState<Graph>(loadGraph);

  const setParam = useCallback((id: string, key: string, value: ParamValue) => {
    setGraph((g) => setNodeParam(g, id, key, value));
  }, []);

  const moveNode = useCallback((id: string, x: number, y: number) => {
    setGraph((g) => moveNodeOp(g, id, x, y));
  }, []);

  const bringToFront = useCallback((id: string) => {
    setGraph((g) => bringNodeToFront(g, id));
  }, []);

  const addNodeAt = useCallback((type: NodeType, x: number, y: number) => {
    setGraph((g) => addNodeOp(g, createNode(type, x, y)));
  }, []);

  const removeNode = useCallback((id: string) => {
    setGraph((g) => removeNodeOp(g, id));
  }, []);

  const removeEdge = useCallback((id: string) => {
    setGraph((g) => removeEdgeOp(g, id));
  }, []);

  const connect = useCallback((from: string, to: string, type: PortType) => {
    setGraph((g) => connectOp(g, from, to, type));
  }, []);

  const resetGraph = useCallback((next: Graph) => {
    setGraph(next);
  }, []);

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
  };
}
