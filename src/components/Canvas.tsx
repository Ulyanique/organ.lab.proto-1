import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import { ADDABLE, NODE_DEFS } from "../core/graph/node-defs";
import { PRESETS } from "../core/graph/presets";
import { cablePath, zoomAt } from "../core/graph/geometry";
import { inPos, outPos } from "../core/graph/layout";
import type { GNode, Graph, NodeType, ParamValue, PortType } from "../core/graph/types";
import { buildMenu } from "../lib/context-menu";
import { ContextMenu } from "./ContextMenu";
import { CableLayer, type Cable, type PendingWire } from "./CableLayer";
import { NodeView } from "./node/NodeView";
import { useCanvasGestures } from "./canvas/useCanvasGestures";
import { useCanvasMenu } from "./canvas/useCanvasMenu";
import { useCanvasViewport } from "./canvas/useCanvasViewport";
import { useCanvasKeyboard } from "./canvas/useCanvasKeyboard";

export interface CanvasHandle {
  /** Fit the given nodes into the viewport. */
  fitToNodes(nodes: readonly GNode[]): void;
  /** World coordinates of the viewport centre (for spawning new nodes). */
  getCenterWorld(): { x: number; y: number };
  /** Zoom one step around the viewport centre (toolbar buttons, keys). */
  zoomIn: () => void;
  zoomOut: () => void;
  /** Current scale, for showing the zoom level in the toolbar. */
  getScale: () => number;
  /** Open the `⋯` overflow menu anchored to a header button (compact screens). */
  openViewMenu: (anchor: HTMLElement) => void;
  /** Open the menu of a tool bar button (right click, long press or `⋯`). */
  openToolMenu: (tool: "patch" | "view" | "help", anchor: HTMLElement) => void;
}

interface Props {
  graph: Graph;
  running: boolean;
  ref?: Ref<CanvasHandle>;
  onMoveNode: (id: string, x: number, y: number) => void;
  onConnect: (from: string, to: string, type: PortType) => void;
  onBringToFront: (id: string) => void;
  onRemoveEdge: (id: string) => void;
  onParam: (id: string, key: string, v: ParamValue) => void;
  /** MIDI-learn (release 23): node id → (param key → CC). */
  midiCcsByNode?: ReadonlyMap<string, Readonly<Record<string, number>>>;
  learnTarget?: { nodeId: string; param: string } | null;
  onMidiToggle?: (id: string, key: string) => void;
  onMidiClear?: (id: string, key: string) => void;
  onDelete: (id: string) => void;
  /** Duplicate a node next to itself (context menu). */
  onDuplicate?: (id: string) => void;
  /** Expand a visual node into the large overlay view. */
  onExpand?: (id: string) => void;
  onInspect?: (id: string) => void;
  /** Add a node of `type` at world coordinates (canvas context menu). */
  onAddNode?: (type: NodeType, x: number, y: number) => void;
  canUndo?: boolean;
  canRedo?: boolean;
}

/**
 * Zooming out scales the whole patch uniformly — nodes shrink together with
 * the space between them, so the layout never changes and nodes never
 * overlap. (An earlier attempt counter-scaled nodes to keep their controls
 * large; that made them collide, because positions kept shrinking while the
 * nodes did not. Explicitly rejected.)
 */

/**
 * The patch canvas: pan/zoom viewport (wheel + pinch), node dragging,
 * cable wiring, keyboard focus for nodes (Delete/arrows, see LABS keymap).
 *
 * View state lives here (not in `App`), so panning only re-renders this
 * subtree; `NodeView`/`CableLayer` are memoised and cable paths are
 * recomputed only when the graph itself changes. Pointer handlers read
 * the latest graph/view through refs, keeping subscriptions stable.
 */
export function Canvas({
  graph,
  running,
  ref,
  onMoveNode,
  onConnect,
  onBringToFront,
  onRemoveEdge,
  onParam,
  midiCcsByNode,
  learnTarget = null,
  onMidiToggle,
  onMidiClear,
  onDelete,
  onDuplicate,
  onExpand,
  onInspect,
  onAddNode,
  canUndo = false,
  canRedo = false,
}: Props) {
  const [wire, setWire] = useState<PendingWire | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);

  const graphRef = useRef(graph);
  const focusedRef = useRef<string | null>(null);
  // Keep refs pointing at the latest render values for event handlers.
  // (Refs are only read outside render: in effects and event handlers.)
  useLayoutEffect(() => {
    graphRef.current = graph;
  }, [graph]);
  useLayoutEffect(() => {
    focusedRef.current = focusedId;
  }, [focusedId]);

  const {
    view,
    setView,
    canvasRef,
    viewRef,
    toWorld,
    fitToNodes,
    zoomBy,
    zoomIn,
    zoomOut,
    getScale,
    getCenterWorld,
  } = useCanvasViewport(graphRef);

  const {
    menu,
    openMenu,
    closeMenu,
    longPress,
    cancelLongPress,
    startLongPress,
    nodeMenuTarget,
    runMenu,
    openViewMenu,
    openToolMenu,
  } = useCanvasMenu({
    graphRef,
    setView,
    fitToNodes,
    zoomBy,
    toWorld,
    onBringToFront,
    onRemoveEdge,
    onDelete,
    onDuplicate,
    onExpand,
    onInspect,
    onAddNode,
  });

  useImperativeHandle(
    ref,
    () => ({
      fitToNodes,
      getCenterWorld,
      zoomIn,
      zoomOut,
      getScale,
      openViewMenu,
      openToolMenu,
    }),
    [fitToNodes, getCenterWorld, zoomIn, zoomOut, getScale, openViewMenu, openToolMenu],
  );

  const onFocusNode = useCallback((id: string) => {
    setFocusedId(id);
  }, []);
  const onBlurNode = useCallback(() => {
    setFocusedId(null);
  }, []);

  useCanvasKeyboard({
    graphRef,
    focusedRef,
    setFocusedId,
    onDelete,
    onMoveNode,
    openMenu,
    nodeMenuTarget,
  });

  const { interactionRef, pointersRef } = useCanvasGestures({
    canvasRef,
    viewRef,
    longPress,
    setView,
    setWire,
    onMoveNode,
    onConnect,
    toWorld,
    cancelLongPress,
  });

  const onHeaderDown = useCallback(
    (id: string, e: React.PointerEvent) => {
      if (e.button !== 0) return;
      const node = graphRef.current.nodes.find((n) => n.id === id);
      if (!node) return;
      interactionRef.current = {
        kind: "node",
        id,
        sx: e.clientX,
        sy: e.clientY,
        ox: node.x,
        oy: node.y,
      };
      onBringToFront(id);
      // Grabbing a node also focuses it for Delete/arrows.
      const root = e.currentTarget.closest("[data-node-id]");
      if (root instanceof HTMLElement) root.focus();
    },
    [onBringToFront, interactionRef],
  );

  const onPortDown = useCallback(
    (id: string, e: React.PointerEvent) => {
      e.stopPropagation();
      e.preventDefault();
      const node = graphRef.current.nodes.find((n) => n.id === id);
      if (!node) return;
      const def = NODE_DEFS[node.type];
      if (!def.output) return;
      const origin = outPos(node);
      const p = toWorld(e.clientX, e.clientY);
      interactionRef.current = { kind: "wire", from: id, type: def.output };
      setWire({ type: def.output, x1: origin.x, y1: origin.y, x2: p.x, y2: p.y });
    },
    [toWorld, interactionRef],
  );

  const onCanvasDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    interactionRef.current = {
      kind: "pan",
      sx: e.clientX,
      sy: e.clientY,
      ox: viewRef.current.x,
      oy: viewRef.current.y,
    };
  };

  const onWheel = (e: React.WheelEvent) => {
    // The canvas fills the viewport and the page itself never scrolls, so a
    // plain wheel is free to zoom (that is what every node editor does, and
    // what this app promised in its help text). Trackpad pinch arrives as
    // ctrlKey+wheel and lands in the same branch; Shift+wheel pans sideways.
    if (e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      setView((v) => ({ ...v, x: v.x - e.deltaY }));
      return;
    }
    const el = canvasRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setView((v) => zoomAt(v, e.clientX - r.left, e.clientY - r.top, e.deltaY));
  };

  /* Cable geometry — recomputed only when the graph changes. */
  const cables = useMemo<Cable[]>(() => {
    const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
    const result: Cable[] = [];
    for (const edge of graph.edges) {
      const a = nodeMap.get(edge.from);
      const b = nodeMap.get(edge.to);
      if (!a || !b) continue;
      const type = NODE_DEFS[a.type].output;
      if (!type) continue;
      const o = outPos(a);
      const i = inPos(b);
      result.push({ id: edge.id, d: cablePath(o.x, o.y, i.x, i.y), type });
    }
    return result;
  }, [graph]);

  return (
    <div
      ref={canvasRef}
      className="relative min-h-0 flex-1 cursor-default touch-none overflow-hidden"
      style={{
        backgroundImage: "radial-gradient(#1f1f1f 1px, transparent 1px)",
        backgroundSize: `${28 * view.k}px ${28 * view.k}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
      onPointerDown={(e) => {
        onCanvasDown(e);
        // A mouse uses right click; two fingers belong to pinch, not a hold.
        if (e.pointerType !== "mouse" && e.button === 0 && pointersRef.current.size < 2)
          startLongPress({ kind: "canvas" }, e.clientX, e.clientY);
      }}
      onWheel={onWheel}
      onContextMenu={(e) => {
        e.preventDefault();
        const nodeEl = (e.target as HTMLElement).closest<HTMLElement>("[data-node-id]");
        const cableEl = (e.target as HTMLElement).closest<HTMLElement>("[data-edge-id]");
        if (nodeEl?.dataset.nodeId) {
          setFocusedId(nodeEl.dataset.nodeId);
          openMenu(nodeMenuTarget(nodeEl.dataset.nodeId), e.clientX, e.clientY);
        } else if (cableEl?.dataset.edgeId) {
          openMenu(
            { kind: "edge", edgeId: cableEl.dataset.edgeId },
            e.clientX,
            e.clientY,
          );
        } else {
          openMenu({ kind: "canvas" }, e.clientX, e.clientY);
        }
      }}
    >
      <div
        className="absolute left-0 top-0"
        style={{
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`,
          transformOrigin: "0 0",
        }}
        onPointerDown={(e) => {
          // Clicks on nodes must not pan the canvas.
          if (e.target !== e.currentTarget) e.stopPropagation();
        }}
      >
        <CableLayer cables={cables} wire={wire} onRemoveEdge={onRemoveEdge} />

        {graph.nodes.map((n) => (
          <NodeView
            key={n.id}
            // Touch path to the node menu: long press on the container.
            onLongPress={(x: number, y: number) => openMenu(nodeMenuTarget(n.id), x, y)}
            onOpenMenu={(x: number, y: number) => {
              setFocusedId(n.id);
              openMenu(nodeMenuTarget(n.id), x, y);
            }}
            node={n}
            wireType={wire ? wire.type : null}
            running={running}
            focused={focusedId === n.id}
            onHeaderDown={onHeaderDown}
            onPortDown={onPortDown}
            onParam={onParam}
            midiCcs={midiCcsByNode?.get(n.id)}
            learnParam={learnTarget?.nodeId === n.id ? learnTarget.param : null}
            onMidiToggle={onMidiToggle}
            onMidiClear={onMidiClear}
            onDelete={onDelete}
            onExpand={onExpand}
            onFocusNode={onFocusNode}
            onBlurNode={onBlurNode}
          />
        ))}
      </div>
      {menu && (
        <ContextMenu
          state={menu}
          items={buildMenu(menu.target, {
            canUndo,
            canRedo,
            viewOnly: menu.viewOnly,
            presets: PRESETS,
            addable: ADDABLE.map((t) => ({ type: t, title: NODE_DEFS[t].title })),
            visualNode: (() => {
              const t = menu.target;
              if (t.kind !== "node") return false;
              const n = graph.nodes.find((x) => x.id === t.nodeId);
              return !!n && !!NODE_DEFS[n.type].visual;
            })(),
          })}
          onSelect={runMenu}
          onClose={closeMenu}
        />
      )}
    </div>
  );
}
