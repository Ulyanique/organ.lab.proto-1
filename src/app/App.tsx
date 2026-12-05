import { useCallback, useEffect, useRef, useState } from "react";
import { Canvas, type CanvasHandle } from "../components/Canvas";
import { Footer } from "../components/Footer";
import { HelpOverlay } from "../components/HelpOverlay";
import { Toolbar } from "../components/Toolbar";
import { TopBar } from "../components/TopBar";
import { defaultGraph } from "../core/graph/default-graph";
import { NODE_W } from "../core/graph/layout";
import { graphFromHash } from "../core/graph/patch-codec";
import type { Graph, NodeType } from "../core/graph/types";
import { useEngineSync } from "../hooks/useEngineSync";
import { useGraph } from "../hooks/useGraph";
import { useKeyboardShortcuts } from "../hooks/useKeyboardShortcuts";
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
  const [helpOpen, setHelpOpen] = useState(false);

  // Shared patch link (#patch=…): import on first load, then fit the view.
  useEffect(() => {
    const shared = graphFromHash(window.location.hash);
    if (shared) {
      resetGraph(shared);
      requestAnimationFrame(() => canvasRef.current?.fitToNodes(shared.nodes));
    }
  }, [resetGraph]);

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

  // LABS keymap: ? help, Esc close, F fit, Space transport.
  useKeyboardShortcuts({
    onHelp: () => setHelpOpen((v) => !v),
    onClose: () => setHelpOpen(false),
    onFit: fit,
    onToggleTransport: toggle,
  });

  /** Replace the whole graph (preset / import / share link) and fit it. */
  const replaceGraph = useCallback(
    (next: Graph) => {
      resetGraph(next);
      requestAnimationFrame(() => canvasRef.current?.fitToNodes(next.nodes));
    },
    [resetGraph],
  );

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
      <div className="flex shrink-0 justify-end border-b border-[#1d1d1d] px-4 py-2">
        <Toolbar
          graph={graph}
          onReplace={replaceGraph}
          onHelp={() => setHelpOpen(true)}
          onResetView={fit}
        />
      </div>
      <HelpOverlay open={helpOpen} onClose={() => setHelpOpen(false)} />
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
