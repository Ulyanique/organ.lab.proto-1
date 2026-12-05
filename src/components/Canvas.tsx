import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import { NODE_DEFS } from "../core/graph/node-defs";
import {
  cablePath,
  fitView,
  screenToWorld,
  zoomAt,
  type View,
} from "../core/graph/geometry";
import { inPos, outPos } from "../core/graph/layout";
import type { GNode, Graph, ParamValue, PortType } from "../core/graph/types";
import { CableLayer, type Cable, type PendingWire } from "./CableLayer";
import { NodeView } from "./node/NodeView";

export interface CanvasHandle {
  /** Fit the given nodes into the viewport. */
  fitToNodes(nodes: readonly GNode[]): void;
  /** World coordinates of the viewport centre (for spawning new nodes). */
  getCenterWorld(): { x: number; y: number };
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
  onDelete: (id: string) => void;
}

type Interaction =
  | { kind: "node"; id: string; sx: number; sy: number; ox: number; oy: number }
  | { kind: "pan"; sx: number; sy: number; ox: number; oy: number }
  | { kind: "wire"; from: string; type: PortType }
  | null;

/**
 * The patch canvas: pan/zoom viewport, node dragging, cable wiring.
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
  onDelete,
}: Props) {
  const [view, setView] = useState<View>({ x: 40, y: 40, k: 1 });
  const [wire, setWire] = useState<PendingWire | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  const graphRef = useRef(graph);
  // Keep refs pointing at the latest render values for event handlers.
  // (Refs are only read outside render: in effects and event handlers.)
  useLayoutEffect(() => {
    viewRef.current = view;
  }, [view]);
  useLayoutEffect(() => {
    graphRef.current = graph;
  }, [graph]);
  const inter = useRef<Interaction>(null);

  const toWorld = useCallback((clientX: number, clientY: number) => {
    const el = canvasRef.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    return screenToWorld(viewRef.current, clientX - r.left, clientY - r.top);
  }, []);

  const fitToNodes = useCallback((nodes: readonly GNode[]) => {
    const el = canvasRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const next = fitView(nodes, r.width, r.height);
    if (next) setView(next);
  }, []);

  const getCenterWorld = useCallback(() => {
    const el = canvasRef.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    return screenToWorld(viewRef.current, r.width / 2, r.height / 2);
  }, []);

  useImperativeHandle(ref, () => ({ fitToNodes, getCenterWorld }), [
    fitToNodes,
    getCenterWorld,
  ]);

  /* Fit the initial patch into the screen on mount. */
  useLayoutEffect(() => {
    fitToNodes(graphRef.current.nodes);
  }, [fitToNodes]);

  /* Global pointer handling for drag / pan / wire interactions. */
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const it = inter.current;
      if (!it) return;
      if (it.kind === "node") {
        const k = viewRef.current.k;
        onMoveNode(
          it.id,
          it.ox + (e.clientX - it.sx) / k,
          it.oy + (e.clientY - it.sy) / k,
        );
      } else if (it.kind === "pan") {
        setView((v) => ({
          ...v,
          x: it.ox + e.clientX - it.sx,
          y: it.oy + e.clientY - it.sy,
        }));
      } else {
        const p = toWorld(e.clientX, e.clientY);
        setWire((w) => (w ? { ...w, x2: p.x, y2: p.y } : w));
      }
    };
    const up = (e: PointerEvent) => {
      const it = inter.current;
      inter.current = null;
      if (!it || it.kind !== "wire") return;
      const hit =
        typeof document.elementFromPoint === "function"
          ? document.elementFromPoint(e.clientX, e.clientY)
          : null;
      const el = hit?.closest("[data-in]") as HTMLElement | null;
      if (el && el.dataset.type === it.type) {
        const to = el.dataset.in;
        if (to) onConnect(it.from, to, it.type);
      }
      setWire(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [onMoveNode, onConnect, toWorld]);

  const onHeaderDown = useCallback(
    (id: string, e: React.PointerEvent) => {
      if (e.button !== 0) return;
      const node = graphRef.current.nodes.find((n) => n.id === id);
      if (!node) return;
      inter.current = {
        kind: "node",
        id,
        sx: e.clientX,
        sy: e.clientY,
        ox: node.x,
        oy: node.y,
      };
      onBringToFront(id);
    },
    [onBringToFront],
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
      inter.current = { kind: "wire", from: id, type: def.output };
      setWire({ type: def.output, x1: origin.x, y1: origin.y, x2: p.x, y2: p.y });
    },
    [toWorld],
  );

  const onCanvasDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    inter.current = {
      kind: "pan",
      sx: e.clientX,
      sy: e.clientY,
      ox: viewRef.current.x,
      oy: viewRef.current.y,
    };
  };

  const onWheel = (e: React.WheelEvent) => {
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
      className="relative min-h-0 flex-1 cursor-default overflow-hidden"
      style={{
        backgroundImage: "radial-gradient(#1f1f1f 1px, transparent 1px)",
        backgroundSize: `${28 * view.k}px ${28 * view.k}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
      onPointerDown={onCanvasDown}
      onWheel={onWheel}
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
            node={n}
            wireType={wire ? wire.type : null}
            running={running}
            onHeaderDown={onHeaderDown}
            onPortDown={onPortDown}
            onParam={onParam}
            onDelete={onDelete}
          />
        ))}
      </div>
    </div>
  );
}
