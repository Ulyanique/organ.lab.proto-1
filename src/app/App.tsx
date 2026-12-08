import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, type CanvasHandle } from "../components/Canvas";
import { Footer } from "../components/Footer";
import { HelpOverlay } from "../components/HelpOverlay";
import { VisualOverlay } from "../components/VisualOverlay";
import { Toolbar } from "../components/Toolbar";
import { TopBar } from "../components/TopBar";
import { StorageWarning } from "../components/StorageWarning";
import { NodeInspector } from "../components/NodeInspector";
import { MidiOut } from "../components/MidiOut";
import { defaultGraph } from "../core/graph/default-graph";
import { rawStoredGraph, readGraphSnapshot } from "../core/graph/persistence";
import { NODE_W } from "../core/graph/layout";
import { NODE_DEFS } from "../core/graph/node-defs";
import type { Graph, NodeType } from "../core/graph/types";
import { useEngineSync } from "../hooks/useEngineSync";
import { useGraph } from "../hooks/useGraph";
import { useKeyboardShortcuts } from "../hooks/useKeyboardShortcuts";
import { useMidi } from "../hooks/useMidi";
import { useMidiOut } from "../hooks/useMidiOut";
import { useTransport } from "../hooks/useTransport";
import { formatClock } from "../lib/format";
import { downloadTextFile } from "../lib/download";
import type { MidiCc } from "../lib/midi";
import {
  ccToParamValue,
  loadMidiMap,
  midiMapKey,
  parseMidiMapKey,
  pruneMidiMap,
  saveMidiMap,
  targetsForCc,
  type MidiLearnTarget,
  type MidiMap,
} from "../lib/midi-learn";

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
  const storage = useEngineSync(graph);

  // MIDI-learn (release 23): controller mappings belong to the player,
  // not the patch, so they persist under their own key and are pruned
  // when their node or parameter disappears from the graph.
  const [midiMap, setMidiMap] = useState<MidiMap>(() => loadMidiMap());
  const [learnTarget, setLearnTarget] = useState<MidiLearnTarget | null>(null);

  const updateMidiMap = useCallback((next: MidiMap) => {
    setMidiMap(next);
    saveMidiMap(next);
  }, []);

  // The live map is the stored map pruned to the current graph; the
  // pruned form is written back the next time a mapping changes.
  const liveMidiMap = useMemo(() => {
    const valid = new Set<string>();
    for (const node of graph.nodes) {
      for (const spec of NODE_DEFS[node.type].params) {
        valid.add(midiMapKey({ nodeId: node.id, param: spec.key }));
      }
    }
    return pruneMidiMap(midiMap, valid);
  }, [midiMap, graph.nodes]);

  const handleCc = useCallback(
    (cc: MidiCc) => {
      if (learnTarget) {
        updateMidiMap({ ...liveMidiMap, [midiMapKey(learnTarget)]: cc.cc });
        setLearnTarget(null);
        return;
      }
      for (const target of targetsForCc(liveMidiMap, cc.cc)) {
        const node = graph.nodes.find((n) => n.id === target.nodeId);
        if (!node) continue;
        const spec = NODE_DEFS[node.type].params.find((s) => s.key === target.param);
        if (!spec) continue;
        const value = ccToParamValue(spec, cc.value);
        if (node.params[target.param] !== value) {
          setParam(node.id, target.param, value);
        }
      }
    },
    [learnTarget, liveMidiMap, graph.nodes, setParam, updateMidiMap],
  );

  const onMidiToggle = useCallback((nodeId: string, param: string) => {
    setLearnTarget((prev) =>
      prev?.nodeId === nodeId && prev.param === param ? null : { nodeId, param },
    );
  }, []);

  const onMidiClear = useCallback(
    (nodeId: string, param: string) => {
      const key = midiMapKey({ nodeId, param });
      if (!(key in liveMidiMap)) return;
      const next = { ...liveMidiMap };
      delete next[key];
      updateMidiMap(next);
    },
    [liveMidiMap, updateMidiMap],
  );

  // Escape cancels an armed learn (the help overlay has its own Esc too).
  useEffect(() => {
    if (!learnTarget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLearnTarget(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [learnTarget]);

  const midiCcsByNode = useMemo(() => {
    const byNode = new Map<string, Record<string, number>>();
    for (const [key, cc] of Object.entries(liveMidiMap)) {
      const target = parseMidiMapKey(key);
      if (!target) continue;
      const rec = byNode.get(target.nodeId) ?? {};
      rec[target.param] = cc;
      byNode.set(target.nodeId, rec);
    }
    return byNode;
  }, [liveMidiMap]);

  const { running, elapsedSeconds, toggle } = useTransport();
  const midi = useMidi({ running, onCc: handleCc });
  const midiOut = useMidiOut({ running });
  const canvasRef = useRef<CanvasHandle>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [inspector, setInspector] = useState<{
    id?: string;
    returnFocus?: HTMLElement | null;
  } | null>(null);
  const inspectorTrigger = useRef<HTMLElement | null>(null);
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
        onMore={(anchor) => {
          inspectorTrigger.current = anchor;
          canvasRef.current?.openViewMenu(anchor);
        }}
      />
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#1d1d1d] px-4 py-2">
        <MidiOut midi={midiOut} />
        <Toolbar
          graph={graph}
          onReplace={replaceGraph}
          onHelp={() => setHelpOpen(true)}
          onInspect={(trigger) =>
            setInspector({ returnFocus: trigger ?? inspectorTrigger.current })
          }
          onResetView={fit}
          onExported={() => setBaseline(JSON.stringify(graph))}
          onMenu={(tool, anchor) => canvasRef.current?.openToolMenu(tool, anchor)}
        />
      </div>
      <StorageWarning
        status={storage.storageStatus}
        onBackup={() => {
          const raw = rawStoredGraph();
          if (raw === null) {
            window.alert("Не удалось прочитать исходные данные.");
            return;
          }
          try {
            downloadTextFile("organum-recovery.txt", raw, "text/plain;charset=utf-8");
          } catch {
            window.alert("Не удалось скачать исходные данные.");
          }
        }}
        onReplace={() => {
          const snapshot = readGraphSnapshot();
          if (!snapshot) {
            window.alert("Не удалось прочитать исходные данные.");
            return;
          }
          if (
            window.confirm(
              "Заменить сохранённые данные текущим графом? Сначала скачайте исходник: замена необратима.",
            )
          ) {
            if (!storage.save(snapshot))
              window.alert(
                "Не удалось заменить данные: хранилище недоступно или изменилось в другой вкладке.",
              );
          }
        }}
        onRetry={() => {
          storage.save();
        }}
      />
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
          midiCcsByNode={midiCcsByNode}
          learnTarget={learnTarget}
          onMidiToggle={onMidiToggle}
          onMidiClear={onMidiClear}
          onDelete={removeNode}
          onDuplicate={duplicateNode}
          onExpand={setExpandedId}
          onInspect={(id) =>
            setInspector({
              id,
              returnFocus: [
                ...document.querySelectorAll<HTMLElement>("[data-node-id]"),
              ].find((element) => element.dataset.nodeId === id),
            })
          }
          onAddNode={(type, x, y) => addNodeAt(type, x - NODE_W / 2, y - 30)}
          canUndo={canUndo}
          canRedo={canRedo}
        />
      </main>
      <Footer />
      {inspector && (
        <NodeInspector
          graph={graph}
          initialId={inspector.id}
          returnFocus={inspector.returnFocus}
          midiCcsByNode={midiCcsByNode}
          learnTarget={learnTarget}
          onParam={setParam}
          onMidiToggle={onMidiToggle}
          onMidiClear={onMidiClear}
          onClose={() => {
            setInspector(null);
            setLearnTarget(null);
          }}
        />
      )}
      <HelpOverlay open={helpOpen} onClose={() => setHelpOpen(false)} />
      <VisualOverlay
        node={expandedNode}
        running={running}
        onClose={() => setExpandedId(null)}
      />
    </div>
  );
}
