import { useCallback, useRef, useState } from "react";
import { Canvas, type CanvasHandle } from "../components/Canvas";
import { Footer } from "../components/Footer";
import { HelpOverlay } from "../components/HelpOverlay";
import { VisualOverlay } from "../components/VisualOverlay";
import { Toolbar } from "../components/Toolbar";
import { TopBar } from "../components/TopBar";
import { defaultGraph } from "../core/graph/default-graph";
import { NODE_W } from "../core/graph/layout";
import type { Graph, NodeType } from "../core/graph/types";
import { useEngineSync } from "../hooks/useEngineSync";
import { useGraph } from "../hooks/useGraph";
import { useKeyboardShortcuts } from "../hooks/useKeyboardShortcuts";
import { useMidi } from "../hooks/useMidi";
import { useTransport } from "../hooks/useTransport";
import { formatClock } from "../lib/format";

/**
 * Composition root: wires graph state, audio sync, transport and layout
 * together. All behaviour lives in hooks/modules — this component only
 * assembles the interface and the view-level concerns (dirty marker,
 * reset confirmation, undo/redo shortcuts).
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
    undo,
    redo,
    canUndo,
    canRedo,
  } = useGraph();
  useEngineSync(graph);
  const { running, elapsedSeconds, toggle } = useTransport();
  const midi = useMidi({ running });
  const canvasRef = useRef<CanvasHandle>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const expandedNode = expandedId
    ? (graph.nodes.find((n) => n.id === expandedId) ?? null)
    : null;

  // Dirty baseline: JSON of the loaded/imported/exported patch. Auto-save
  // to localStorage is separate — this marks divergence from the patch the
  // user started from (shared link, preset, import or last export), which
  // is what the reset confirmation and the ИЗМЕНЕНО badge care about.
  const [baseline, setBaseline] = useState(() => JSON.stringify(graph));
  const dirty = JSON.stringify(graph) !== baseline;

  /** Replace the whole graph (preset / import / share link) and fit it. */
  const replaceGraph = useCallback(
    (next: Graph) => {
      setBaseline(JSON.stringify(next));
      resetGraph(next);
      requestAnimationFrame(() => canvasRef.current?.fitToNodes(next.nodes));
    },
    [resetGraph],
  );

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

  /** Duplicate a node just to the right of the original (context menu). */
  const duplicateNode = useCallback(
    (id: string) => {
      const source = graph.nodes.find((n) => n.id === id);
      if (!source) return;
      addNodeAt(source.type, source.x + NODE_W + 24, source.y);
    },
    [graph.nodes, addNodeAt],
  );

  const zoomIn = useCallback(() => canvasRef.current?.zoomIn(), []);
  const zoomOut = useCallback(() => canvasRef.current?.zoomOut(), []);

  const reset = useCallback(() => {
    if (
      dirty &&
      !window.confirm(
        "Сбросить граф к фабричному патчу «Дыхание органа»? Действие можно отменить (Ctrl+Z).",
      )
    ) {
      return;
    }
    const next = defaultGraph();
    setBaseline(JSON.stringify(next));
    resetGraph(next);
    requestAnimationFrame(() => canvasRef.current?.fitToNodes(next.nodes));
  }, [resetGraph, dirty]);

  // LABS keymap: ? help, Esc close, F fit, Space transport, Ctrl+Z/Y edits.
  useKeyboardShortcuts({
    onHelp: () => setHelpOpen((v) => !v),
    onClose: () => setHelpOpen(false),
    onFit: fit,
    onToggleTransport: toggle,
    onUndo: undo,
    onRedo: redo,
  });

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#0a0a0a] text-stone-200">
      <TopBar
        running={running}
        elapsedLabel={formatClock(elapsedSeconds)}
        dirty={dirty}
        midi={midi.supported ? midi.label : "—"}
        midiActive={midi.active}
        canUndo={canUndo}
        canRedo={canRedo}
        onToggle={toggle}
        onAdd={addNode}
        onFit={fit}
        onZoomIn={zoomIn}
        onZoomOut={zoomOut}
        onReset={reset}
        onUndo={undo}
        onRedo={redo}
        onMore={(anchor) => canvasRef.current?.openViewMenu(anchor)}
      />
      <div className="flex shrink-0 justify-end border-b border-[#1d1d1d] px-4 py-2">
        <Toolbar
          graph={graph}
          onReplace={replaceGraph}
          onHelp={() => setHelpOpen(true)}
          onResetView={fit}
          onExported={() => setBaseline(JSON.stringify(graph))}
          onMenu={(tool, anchor) => canvasRef.current?.openToolMenu(tool, anchor)}
        />
      </div>
      <main className="flex min-h-0 flex-1 flex-col" aria-label="Патч-холст">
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
          onDuplicate={duplicateNode}
          onExpand={setExpandedId}
          onAddNode={(type, x, y) => addNodeAt(type, x - NODE_W / 2, y - 30)}
          canUndo={canUndo}
          canRedo={canRedo}
        />
      </main>
      <Footer />
      <HelpOverlay open={helpOpen} onClose={() => setHelpOpen(false)} />
      <VisualOverlay
        node={expandedNode}
        running={running}
        onClose={() => setExpandedId(null)}
      />
    </div>
  );
}
