import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  FIT_MIN_SCALE,
  fitView,
  screenToWorld,
  zoomAt,
  type View,
} from "../../core/graph/geometry";
import type { GNode, Graph } from "../../core/graph/types";

/** Canvas-only view transform; graph changes do not recompute or move it. */
export function useCanvasViewport(graphRef: RefObject<Graph>) {
  const [view, setView] = useState<View>({ x: 40, y: 40, k: 1 });
  const canvasRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  useLayoutEffect(() => {
    viewRef.current = view;
  }, [view]);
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
  }, [fitToNodes, graphRef]);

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

  const getCenterWorld = useCallback(() => {
    const el = canvasRef.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    return screenToWorld(viewRef.current, r.width / 2, r.height / 2);
  }, []);

  return {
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
  };
}
