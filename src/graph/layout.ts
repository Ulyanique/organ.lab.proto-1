import { GNode, NODE_DEFS } from "./defs";

export const NODE_W = 200;
export const HEAD = 28;
export const ROW = 22;
export const FOOT = 24;
export const SCOPE_H = 54;
export const PORT_Y = 15;

export function nodeHeight(n: GNode) {
  const d = NODE_DEFS[n.type];
  return HEAD + 2 + d.params.length * ROW + 6 + (d.scope ? SCOPE_H : 0) + FOOT;
}

export const outPos = (n: GNode) => ({ x: n.x + NODE_W - 1, y: n.y + PORT_Y });
export const inPos = (n: GNode) => ({ x: n.x + 1, y: n.y + PORT_Y });
