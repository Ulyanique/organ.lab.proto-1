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
import { ADDABLE, NODE_DEFS } from "../core/graph/node-defs";
import { PRESETS } from "../core/graph/presets";
import {
  FIT_MIN_SCALE,
  cablePath,
  fitView,
  pinchView,
  screenToWorld,
  zoomAt,
  type View,
} from "../core/graph/geometry";
import { inPos, outPos } from "../core/graph/layout";
import type { GNode, Graph, NodeType, ParamValue, PortType } from "../core/graph/types";
import {
  buildMenu,
  TOOL_ACTION_EVENT,
  type MenuState,
  type MenuTarget,
} from "../lib/context-menu";
import { matchShortcut } from "../lib/keyboard";
import { ContextMenu } from "./ContextMenu";
import { CableLayer, type Cable, type PendingWire } from "./CableLayer";
import { NodeView } from "./node/NodeView";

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

type Interaction =
  | { kind: "node"; id: string; sx: number; sy: number; ox: number; oy: number }
  | { kind: "pan"; sx: number; sy: number; ox: number; oy: number }
  | { kind: "wire"; from: string; type: PortType }
  | null;

interface PinchState {
  /** Distance between the two pointers when the gesture started. */
  d0: number;
  /** View at gesture start (all pinch math is relative to it). */
  base: View;
  /** World point that was under the midpoint at gesture start. */
  anchor: { x: number; y: number };
}

/**
 * Zooming out scales the whole patch uniformly — nodes shrink together with
 * the space between them, so the layout never changes and nodes never
 * overlap. (An earlier attempt counter-scaled nodes to keep their controls
 * large; that made them collide, because positions kept shrinking while the
 * nodes did not. Explicitly rejected.)
 */

/** Arrow-key step for the focused node; Shift = fine step. */
const MOVE_STEP = 10;
const MOVE_STEP_FINE = 1;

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
  const [view, setView] = useState<View>({ x: 40, y: 40, k: 1 });
  const [wire, setWire] = useState<PendingWire | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  const graphRef = useRef(graph);
  const focusedRef = useRef<string | null>(null);
  // Keep refs pointing at the latest render values for event handlers.
  // (Refs are only read outside render: in effects and event handlers.)
  useLayoutEffect(() => {
    viewRef.current = view;
  }, [view]);
  useLayoutEffect(() => {
    graphRef.current = graph;
  }, [graph]);
  useLayoutEffect(() => {
    focusedRef.current = focusedId;
  }, [focusedId]);
  const inter = useRef<Interaction>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<PinchState | null>(null);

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
    const next = fitView(nodes, r.width, r.height, undefined, FIT_MIN_SCALE);
    if (next) setView(next);
  }, []);

  // First paint: frame the loaded patch. The canvas is flex-sized, so its
  // measured box is reliable only after layout — hence a layout effect
  // (no visible flash), not a state initializer.
  const didInitialFit = useRef(false);
  useLayoutEffect(() => {
    if (didInitialFit.current) return;
    didInitialFit.current = true;
    fitToNodes(graphRef.current.nodes);
  }, [fitToNodes]);

  /** Zoom by a factor around the middle of the canvas (button-driven zoom). */
  const zoomBy = useCallback((factor: number) => {
    const el = canvasRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setView((v) => {
      // `zoomAt` takes a wheel delta; convert the factor to one.
      const deltaY = -Math.log(factor) / 0.0012;
      return zoomAt(v, r.width / 2, r.height / 2, deltaY);
    });
  }, []);
  const zoomIn = useCallback(() => {
    zoomBy(1.2);
  }, [zoomBy]);
  const zoomOut = useCallback(() => {
    zoomBy(1 / 1.2);
  }, [zoomBy]);
  const getScale = useCallback(() => viewRef.current.k, []);

  /* ---------------- Context menu: mouse, touch and keyboard ---------------- */

  const openMenu = useCallback((target: MenuTarget, x: number, y: number) => {
    setMenu({ target, x, y });
  }, []);

  const closeMenu = useCallback(() => setMenu(null), []);

  /**
   * Long press = the touch equivalent of a right click. A timer starts on
   * pointerdown over a node or the canvas; moving more than a few pixels
   * (a real drag) cancels it.
   */
  const longPress = useRef<{ timer: number; x: number; y: number } | null>(null);
  const cancelLongPress = useCallback(() => {
    if (longPress.current) {
      window.clearTimeout(longPress.current.timer);
      longPress.current = null;
    }
  }, []);
  const startLongPress = useCallback(
    (target: MenuTarget, x: number, y: number) => {
      cancelLongPress();
      const timer = window.setTimeout(() => {
        longPress.current = null;
        openMenu(target, x, y);
      }, 550);
      longPress.current = { timer, x, y };
    },
    [cancelLongPress, openMenu],
  );

  const nodeMenuTarget = useCallback((id: string): MenuTarget => {
    const node = graphRef.current.nodes.find((n) => n.id === id);
    return { kind: "node", nodeId: id, title: node ? NODE_DEFS[node.type].title : "" };
  }, []);

  /* Menu actions map to the same operations the keyboard and toolbar use. */
  const runMenu = useCallback(
    (action: string) => {
      const target = menu?.target;
      setMenu(null);
      if (!target) return;
      const nodeId = target.kind === "node" ? target.nodeId : null;
      switch (action) {
        case "node.inspect":
          if (nodeId) onInspect?.(nodeId);
          break;
        case "node.front":
          if (nodeId) onBringToFront(nodeId);
          break;
        case "node.fit": {
          const node = graphRef.current.nodes.find((n) => n.id === nodeId);
          if (node) fitToNodes([node]);
          break;
        }
        case "node.duplicate":
          if (nodeId) onDuplicate?.(nodeId);
          break;
        case "node.expand":
          if (nodeId) onExpand?.(nodeId);
          break;
        case "node.delete":
        case "edge.delete":
          if (nodeId) onDelete(nodeId);
          else if (target.kind === "edge") onRemoveEdge(target.edgeId);
          break;
        case "tool.inspect":
        case "tool.export":
        case "tool.import":
        case "tool.share":
        case "tool.help":
          // The tool bar owns these; it listens for the event.
          window.dispatchEvent(new CustomEvent(TOOL_ACTION_EVENT, { detail: action }));
          break;
        case "canvas.fit":
        case "view.fit":
          fitToNodes(graphRef.current.nodes);
          break;
        case "view.reset":
          setView({ x: 40, y: 40, k: 1 });
          break;
        case "view.zoom-in":
          zoomBy(1.2);
          break;
        case "view.zoom-out":
          zoomBy(1 / 1.2);
          break;
        default:
          if (action.startsWith("add.")) {
            // Add-in-place from the canvas menu: create at the anchor.
            const type = action.slice(4) as NodeType;
            if ((ADDABLE as readonly string[]).includes(type)) {
              const world = toWorld(menu?.x ?? 0, menu?.y ?? 0);
              onAddNode?.(type, world.x, world.y);
            }
          }
          // Tool-owned actions (file export/import, share, help, presets) are
          // performed by the bar that owns them; unknown ids are ignored there.
          else if (action.startsWith("tool.") || action.startsWith("preset.")) {
            window.dispatchEvent(new CustomEvent(TOOL_ACTION_EVENT, { detail: action }));
          }
          break;
      }
    },
    [
      menu,
      onBringToFront,
      onDelete,
      onDuplicate,
      onExpand,
      onInspect,
      onAddNode,
      toWorld,
      onRemoveEdge,
      fitToNodes,
      zoomBy,
    ],
  );

  const openAnchored = useCallback(
    (state: Omit<MenuState, "x" | "y">, anchor: HTMLElement) => {
      const r = anchor.getBoundingClientRect();
      setMenu({ ...state, x: r.right - 8, y: r.bottom + 4 });
    },
    [],
  );

  const openViewMenu = useCallback(
    (anchor: HTMLElement) => {
      openAnchored({ target: { kind: "canvas" }, viewOnly: true }, anchor);
    },
    [openAnchored],
  );

  const openToolMenu = useCallback(
    (tool: "patch" | "view" | "help", anchor: HTMLElement) => {
      openAnchored({ target: { kind: "tool", tool } }, anchor);
    },
    [openAnchored],
  );

  const getCenterWorld = useCallback(() => {
    const el = canvasRef.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    return screenToWorld(viewRef.current, r.width / 2, r.height / 2);
  }, []);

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

  /* Node-level shortcuts: Delete removes the focused node, arrows move it. */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
        const id = focusedRef.current;
        if (id) {
          const el = [...document.querySelectorAll<HTMLElement>("[data-node-id]")].find(
            (node) => node.dataset.nodeId === id,
          );
          const r = el?.getBoundingClientRect();
          e.preventDefault();
          openMenu(nodeMenuTarget(id), r ? r.left + 24 : 40, r ? r.top + 16 : 40);
        }
        return;
      }
      const shortcut = matchShortcut(e);
      if (!shortcut || (shortcut.id !== "node.delete" && shortcut.id !== "node.move"))
        return;
      const id = focusedRef.current;
      if (!id) return;
      const node = graphRef.current.nodes.find((n) => n.id === id);
      if (!node) {
        setFocusedId(null); // stale focus (node removed elsewhere)
        return;
      }
      e.preventDefault();
      if (shortcut.id === "node.delete") {
        setFocusedId(null);
        onDelete(id);
      } else {
        const step = e.shiftKey ? MOVE_STEP_FINE : MOVE_STEP;
        onMoveNode(id, node.x + shortcut.dx * step, node.y + shortcut.dy * step);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onDelete, onMoveNode, openMenu, nodeMenuTarget]);

  /* Global pointer handling: drag / pan / wire + two-pointer pinch zoom.
   * Pointer tracking attaches natively on the canvas element (fires even
   * when React handlers stop propagation); move/up live on the window so
   * gestures keep working outside the element. */
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;

    const beginPinch = () => {
      cancelLongPress();
      const pts = [...pointers.current.values()];
      if (pts.length < 2) return;
      const r = el.getBoundingClientRect();
      const mx = (pts[0]!.x + pts[1]!.x) / 2 - r.left;
      const my = (pts[0]!.y + pts[1]!.y) / 2 - r.top;
      pinch.current = {
        d0: Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y),
        base: { ...viewRef.current },
        anchor: screenToWorld(viewRef.current, mx, my),
      };
      inter.current = null; // a second finger cancels drag/pan/wire
      setWire(null);
    };

    const onDown = (e: PointerEvent) => {
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.current.size === 2) beginPinch();
    };

    const move = (e: PointerEvent) => {
      const lp = longPress.current;
      if (lp && (Math.abs(e.clientX - lp.x) > 6 || Math.abs(e.clientY - lp.y) > 6))
        cancelLongPress();
      if (pointers.current.has(e.pointerId)) {
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      const p = pinch.current;
      if (p && pointers.current.size >= 2) {
        const pts = [...pointers.current.values()];
        const r = el.getBoundingClientRect();
        const d = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
        if (p.d0 > 0 && d > 0) {
          setView(
            pinchView(
              p.base,
              p.anchor,
              (pts[0]!.x + pts[1]!.x) / 2 - r.left,
              (pts[0]!.y + pts[1]!.y) / 2 - r.top,
              d / p.d0,
            ),
          );
        }
        return;
      }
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
        const wp = toWorld(e.clientX, e.clientY);
        setWire((w) => (w ? { ...w, x2: wp.x, y2: wp.y } : w));
      }
    };

    const up = (e: PointerEvent) => {
      cancelLongPress();
      pointers.current.delete(e.pointerId);
      if (pointers.current.size < 2) pinch.current = null;
      const it = inter.current;
      inter.current = null;
      if (!it || it.kind !== "wire") return;
      const hit =
        typeof document.elementFromPoint === "function"
          ? document.elementFromPoint(e.clientX, e.clientY)
          : null;
      const hitEl = hit?.closest("[data-in]") as HTMLElement | null;
      if (hitEl && hitEl.dataset.type === it.type) {
        const to = hitEl.dataset.in;
        if (to) onConnect(it.from, to, it.type);
      }
      setWire(null);
    };

    el.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      cancelLongPress();
      el.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [onMoveNode, onConnect, toWorld, cancelLongPress]);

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
      // Grabbing a node also focuses it for Delete/arrows.
      const root = e.currentTarget.closest("[data-node-id]");
      if (root instanceof HTMLElement) root.focus();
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
        if (e.pointerType !== "mouse" && e.button === 0 && pointers.current.size < 2)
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
