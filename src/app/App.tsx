import { useCallback, useRef } from "react";
import { Canvas, type CanvasHandle } from "../components/Canvas";
import { Footer } from "../components/Footer";
import { TopBar } from "../components/TopBar";
import { defaultGraph } from "../core/graph/default-graph";
import { NODE_W } from "../core/graph/layout";
import type { NodeType } from "../core/graph/types";
import { useEngineSync } from "../hooks/useEngineSync";
import { useGraph } from "../hooks/useGraph";
import { useTransport } from "../hooks/useTransport";
import { formatClock } from "../lib/format";

/**
 * Composition root: wires graph state, audio sync, transport and layout
 * together. All behaviour lives in hooks/modules — this component only
 * assembles the interface.
 */
export default function App() {
  const {
    graph,
    setParam,
    moveNode,
    bringToFront,
    addNodeAt,
    removeNode,
    removeEdge,
    connect,
    resetGraph,
  } = useGraph();
  useEngineSync(graph);
  const { running, elapsedSeconds, toggle } = useTransport();
  const canvasRef = useRef<CanvasHandle>(null);

  const addNode = useCallback(
    (type: NodeType) => {
      const centre = canvasRef.current?.getCenterWorld() ?? { x: 0, y: 0 };
      const jitter = (graph.nodes.length % 6) * 18;
      addNodeAt(type, centre.x - NODE_W / 2 + jitter, centre.y - 80 + jitter);
    },
    [addNodeAt, graph.nodes.length],
  );

  const fit = useCallback(() => {
    canvasRef.current?.fitToNodes(graph.nodes);
  }, [graph.nodes]);

  const reset = useCallback(() => {
    const next = defaultGraph();
    resetGraph(next);
    requestAnimationFrame(() => canvasRef.current?.fitToNodes(next.nodes));
  }, [resetGraph]);

  return (
    <div className="flex h-full flex-col bg-[#050505] text-[#cfcfcf]">
      <TopBar
        running={running}
        elapsedLabel={formatClock(elapsedSeconds)}
        onToggle={toggle}
        onAdd={addNode}
        onFit={fit}
        onReset={reset}
      />
      <Canvas
        ref={canvasRef}
        graph={graph}
        running={running}
        onMoveNode={moveNode}
        onConnect={connect}
        onBringToFront={bringToFront}
        onRemoveEdge={removeEdge}
        onParam={setParam}
        onDelete={removeNode}
      />
      <Footer />
    </div>
  );
}
