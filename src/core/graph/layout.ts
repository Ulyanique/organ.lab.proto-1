import type { GNode } from "./types";
import { NODE_DEFS } from "./node-defs";

/** Node box geometry, in world (canvas) coordinates. */
export const NODE_W = 200;
export const HEAD = 28;
export const ROW = 22;
export const FOOT = 24;
export const SCOPE_H = 54;
export const VISUAL_H = 64;
export const PORT_Y = 15;

/** Total rendered height of a node, derived from its definition. */
export function nodeHeight(node: GNode): number {
  const def = NODE_DEFS[node.type];
  return (
    HEAD +
    2 +
    def.params.length * ROW +
    6 +
    (def.scope ? SCOPE_H : 0) +
    (def.visual ? VISUAL_H : 0) +
    FOOT
  );
}

/** World position of the node's output port (right edge). */
export function outPos(node: GNode): { x: number; y: number } {
  return { x: node.x + NODE_W - 1, y: node.y + PORT_Y };
}

/** World position of the node's input port (left edge). */
export function inPos(node: GNode): { x: number; y: number } {
  return { x: node.x + 1, y: node.y + PORT_Y };
}
