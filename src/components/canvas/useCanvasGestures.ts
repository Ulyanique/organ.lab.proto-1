import {
  useEffect,
  useRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { pinchView, screenToWorld, type View } from "../../core/graph/geometry";
import type { PortType } from "../../core/graph/types";
import type { PendingWire } from "../CableLayer";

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

interface Options {
  canvasRef: RefObject<HTMLDivElement | null>;
  viewRef: RefObject<View>;
  longPress: RefObject<{ timer: number; x: number; y: number } | null>;
  setView: Dispatch<SetStateAction<View>>;
  setWire: Dispatch<SetStateAction<PendingWire | null>>;
  onMoveNode: (id: string, x: number, y: number) => void;
  onConnect: (from: string, to: string, type: PortType) => void;
  toWorld: (x: number, y: number) => { x: number; y: number };
  cancelLongPress: () => void;
}

/** Window-spanning pointer gestures; refs are also used by canvas event handlers. */
export function useCanvasGestures({
  canvasRef,
  viewRef,
  longPress,
  setView,
  setWire,
  onMoveNode,
  onConnect,
  toWorld,
  cancelLongPress,
}: Options) {
  const interactionRef = useRef<Interaction>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<PinchState | null>(null);
  /* Global pointer handling: drag / pan / wire + two-pointer pinch zoom.
   * Pointer tracking attaches natively on the canvas element (fires even
   * when React handlers stop propagation); move/up live on the window so
   * gestures keep working outside the element. */
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;

    const beginPinch = () => {
      cancelLongPress();
      const pts = [...pointersRef.current.values()];
      if (pts.length < 2) return;
      const r = el.getBoundingClientRect();
      const mx = (pts[0]!.x + pts[1]!.x) / 2 - r.left;
      const my = (pts[0]!.y + pts[1]!.y) / 2 - r.top;
      pinch.current = {
        d0: Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y),
        base: { ...viewRef.current },
        anchor: screenToWorld(viewRef.current, mx, my),
      };
      interactionRef.current = null; // a second finger cancels drag/pan/wire
      setWire(null);
    };

    const onDown = (e: PointerEvent) => {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointersRef.current.size === 2) beginPinch();
    };

    const move = (e: PointerEvent) => {
      const lp = longPress.current;
      if (lp && (Math.abs(e.clientX - lp.x) > 6 || Math.abs(e.clientY - lp.y) > 6))
        cancelLongPress();
      if (pointersRef.current.has(e.pointerId)) {
        pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      const p = pinch.current;
      if (p && pointersRef.current.size >= 2) {
        const pts = [...pointersRef.current.values()];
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
      const it = interactionRef.current;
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
      pointersRef.current.delete(e.pointerId);
      if (pointersRef.current.size < 2) pinch.current = null;
      const it = interactionRef.current;
      interactionRef.current = null;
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
  }, [
    onMoveNode,
    onConnect,
    toWorld,
    cancelLongPress,
    canvasRef,
    viewRef,
    longPress,
    setView,
    setWire,
  ]);

  return { interactionRef, pointersRef };
}
