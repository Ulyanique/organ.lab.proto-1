import { useEffect, useMemo, useRef } from "react";
import { engine } from "../audio/engine";
import { saveGraph } from "../core/graph/persistence";
import type { Graph } from "../core/graph/types";

/** Debounce window for writing the graph to storage while editing. */
const PERSIST_DEBOUNCE_MS = 300;

/**
 * Structural signature: node identities/types/params + edges, deliberately
 * excluding positions. Pure position changes (dragging) therefore do not
 * re-sync the audio engine.
 */
function structuralSignature(graph: Graph): string {
  const nodes = graph.nodes
    .map((n) => `${n.id}:${n.type}:${JSON.stringify(n.params)}`)
    .join(";");
  const edges = graph.edges.map((e) => `${e.from}>${e.to}`).join(";");
  return `${nodes}#${edges}`;
}

/**
 * Bridges graph state to the outside world:
 * - pushes structural/parameter changes into the audio engine;
 * - persists the graph debounced (300 ms), flushing on page hide/unmount.
 *
 * This replaces the previous "write to localStorage on every pointermove"
 * behaviour, which blocked the main thread during drags.
 */
export function useEngineSync(graph: Graph): void {
  const graphRef = useRef(graph);
  useEffect(() => {
    graphRef.current = graph;
  }, [graph]);
  const signature = useMemo(() => structuralSignature(graph), [graph]);

  /* Audio sync — only when structure or parameters change. */
  useEffect(() => {
    const current = graphRef.current;
    engine.sync(current.nodes, current.edges);
  }, [signature]);

  /* Debounced persistence with flush on hide/unmount. */
  useEffect(() => {
    const flush = () => {
      saveGraph(graphRef.current);
    };
    const timer = window.setTimeout(flush, PERSIST_DEBOUNCE_MS);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        window.clearTimeout(timer);
        flush();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("beforeunload", flush);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("beforeunload", flush);
    };
  }, [graph]);

  /* Final flush on unmount. */
  useEffect(() => {
    return () => {
      saveGraph(graphRef.current);
    };
  }, []);
}
