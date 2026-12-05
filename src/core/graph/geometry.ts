import { clamp } from "../../lib/math";
import { NODE_W, nodeHeight } from "./layout";
import type { GNode } from "./types";

/** Canvas viewport transform: world → screen is `screen = world * k + (x, y)`. */
export interface View {
  x: number;
  y: number;
  k: number;
}

/** Interactive zoom floor: below this the controls stop making sense. */
export const MIN_SCALE = 0.3;
export const MAX_SCALE = 1.6;
/**
 * Floor for `fitView`. Fitting is a different promise from zooming: the whole
 * patch must be on screen, so on a phone (where the factory patch is ~5× the
 * viewport) it is allowed to go below `MIN_SCALE` instead of cropping the last
 * nodes. Interactive zoom then starts from there without a jump.
 */
export const FIT_MIN_SCALE = 0.05;

/** Screen point (relative to the canvas origin) → world point. */
export function screenToWorld(
  view: View,
  sx: number,
  sy: number,
): { x: number; y: number } {
  return { x: (sx - view.x) / view.k, y: (sy - view.y) / view.k };
}

/** Zoom by a wheel delta, keeping the world point under the cursor fixed. */
export function zoomAt(view: View, sx: number, sy: number, deltaY: number): View {
  // A view fitted below MIN_SCALE may zoom back in, but never out further.
  const k = clamp(
    view.k * Math.exp(-deltaY * 0.0012),
    Math.min(MIN_SCALE, view.k),
    MAX_SCALE,
  );
  return {
    k,
    x: sx - ((sx - view.x) / view.k) * k,
    y: sy - ((sy - view.y) / view.k) * k,
  };
}

/**
 * Pinch-zoom step: scale `base` by `factor` while keeping the world point
 * `anchor` (captured under the fingers when the gesture started) under the
 * current midpoint `(sx, sy)`. Scale is clamped; the anchor still holds.
 */
export function pinchView(
  base: View,
  anchor: { x: number; y: number },
  sx: number,
  sy: number,
  factor: number,
): View {
  const k = clamp(base.k * factor, Math.min(MIN_SCALE, base.k), MAX_SCALE);
  return { k, x: sx - anchor.x * k, y: sy - anchor.y * k };
}

/**
 * Compute a view that fits all `nodes` into a viewport of the given size,
 * centred, with padding. Scale never exceeds 1.
 */
export function fitView(
  nodes: readonly GNode[],
  viewportWidth: number,
  viewportHeight: number,
  padding = 48,
  /**
   * Floor for the fitted scale. The default (0.01) frames everything, even
   * on a phone where the result is unreadable; interactive callers pass
   * `MIN_SCALE` so the patch stays drawn at a legible size and is panned
   * instead of shrunk into a smudge.
   */
  minScale = 0.01,
): View | null {
  if (nodes.length === 0 || viewportWidth <= 0 || viewportHeight <= 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const n of nodes) {
    x0 = Math.min(x0, n.x);
    y0 = Math.min(y0, n.y);
    x1 = Math.max(x1, n.x + NODE_W);
    y1 = Math.max(y1, n.y + nodeHeight(n));
  }
  const width = x1 - x0;
  const height = y1 - y0;
  if (!(width > 0) || !(height > 0)) return null;
  const k = Math.min(
    1,
    (viewportWidth - padding * 2) / width,
    (viewportHeight - padding * 2) / height,
  );
  const safeK = Math.max(k, minScale);
  // When the minimum scale wins, the patch no longer fits: centre it on the
  // axis that overflows and pin the top-left edge on the axis that does not,
  // so no node is ever pushed off-screen (the old centring put the left part
  // of the patch at negative x on a phone).
  const scaledWidth = width * safeK;
  const scaledHeight = height * safeK;
  const x =
    scaledWidth <= viewportWidth
      ? (viewportWidth - scaledWidth) / 2 - x0 * safeK
      : padding - x0 * safeK;
  const y =
    scaledHeight <= viewportHeight
      ? (viewportHeight - scaledHeight) / 2 - y0 * safeK
      : padding - y0 * safeK;
  return { k: safeK, x, y };
}

/** Cubic Bézier path for a cable between two world points. */
export function cablePath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(40, Math.abs(x2 - x1) * 0.5);
  return `M${x1} ${y1} C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`;
}
