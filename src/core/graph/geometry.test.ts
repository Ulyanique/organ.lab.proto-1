import { describe, expect, it } from "vitest";
import { cablePath, fitView, pinchView, screenToWorld, zoomAt } from "./geometry";
import { createNode } from "./graph-ops";
import { NODE_W, nodeHeight, outPos, inPos } from "./layout";

describe("layout", () => {
  it("visual nodes reserve canvas height", () => {
    const spec = createNode("spectrogram", 0, 0, "sp"); // 1 param + visual
    const output = createNode("output", 0, 0, "o2"); // 1 param + scope (54)
    expect(nodeHeight(spec)).toBe(nodeHeight(output) + 10); // visual 64
  });

  it("computes node height from the definition", () => {
    const scale = createNode("scale", 0, 0, "s"); // 5 params
    const output = createNode("output", 0, 0, "o"); // 1 param + scope
    expect(nodeHeight(scale)).toBeGreaterThan(nodeHeight(output));
    expect(nodeHeight(output)).toBe(nodeHeight(scale) - 4 * 22 + 54);
  });

  it("places ports on the header row", () => {
    const node = createNode("organ", 100, 50, "org");
    expect(outPos(node)).toEqual({ x: 299, y: 65 });
    expect(inPos(node)).toEqual({ x: 101, y: 65 });
  });
});

describe("screenToWorld", () => {
  it("inverts the view transform", () => {
    const view = { x: 10, y: 20, k: 2 };
    expect(screenToWorld(view, 110, 120)).toEqual({ x: 50, y: 50 });
  });

  it("round-trips with zoomAt anchors", () => {
    const view = { x: 5, y: -3, k: 0.7 };
    const before = screenToWorld(view, 200, 150);
    const zoomed = zoomAt(view, 200, 150, -300);
    expect(screenToWorld(zoomed, 200, 150)).toMatchObject(before);
  });
});

describe("zoomAt", () => {
  it("clamps scale to [0.3, 1.6]", () => {
    const view = { x: 0, y: 0, k: 1 };
    expect(zoomAt(view, 0, 0, -100000).k).toBe(1.6);
    expect(zoomAt(view, 0, 0, 100000).k).toBe(0.3);
  });

  it("zooms in on negative deltaY", () => {
    const view = { x: 0, y: 0, k: 1 };
    expect(zoomAt(view, 0, 0, -100).k).toBeGreaterThan(1);
  });
});

describe("fitView", () => {
  const nodes = [createNode("scale", 0, 0, "a"), createNode("organ", 400, 200, "b")];
  it("honours a minimum scale so a phone view stays legible", () => {
    // The factory patch spans ~1650×850 world units; on a phone the plain
    // fit squeezes it into an unreadable smudge.
    const wide = Array.from({ length: 8 }, (_, i) =>
      createNode("organ", i * 236, 0, `w${i}`),
    );
    const plain = fitView(wide, 360, 780);
    expect(plain?.k).toBeLessThan(0.3);
    const floored = fitView(wide, 360, 780, 48, 0.3);
    expect(floored?.k).toBe(0.3);
  });

  it("returns null for empty input or degenerate viewport", () => {
    expect(fitView([], 800, 600)).toBeNull();
    expect(fitView(nodes, 0, 600)).toBeNull();
    expect(fitView(nodes, 800, 0)).toBeNull();
  });

  it("fits nodes inside the viewport with scale ≤ 1", () => {
    const view = fitView(nodes, 800, 600);
    expect(view).not.toBeNull();
    if (!view) return;
    expect(view.k).toBeLessThanOrEqual(1);
    expect(view.k).toBeGreaterThan(0);
    // Top-left corner lands inside the viewport (with padding slack).
    expect(view.x).toBeGreaterThanOrEqual(0);
    expect(view.y).toBeGreaterThanOrEqual(0);
  });

  it("centres a small graph at scale 1", () => {
    const single = [createNode("scale", 0, 0, "a")];
    const view = fitView(single, 1000, 800);
    expect(view?.k).toBe(1);
  });
});

describe("cablePath", () => {
  it("produces a cubic Bézier from source to target", () => {
    const d = cablePath(0, 0, 100, 50);
    expect(d.startsWith("M0 0 C")).toBe(true);
    expect(d.endsWith("100 50")).toBe(true);
  });

  it("enforces a minimum horizontal bulge", () => {
    // dx = max(40, |dx|/2) = 40 here.
    expect(cablePath(0, 0, 10, 0)).toBe("M0 0 C40 0 -30 0 10 0");
  });
});

describe("pinchView", () => {
  it("scales around the anchor world point held under the midpoint", () => {
    const base = { x: 40, y: 40, k: 1 };
    const anchor = screenToWorld(base, 200, 150);
    const next = pinchView(base, anchor, 200, 150, 1.5);
    expect(next.k).toBeCloseTo(1.5);
    // The anchor must still project to the same screen point.
    expect(screenToWorld(next, 200, 150)).toEqual(anchor);
  });

  it("follows a moving midpoint and clamps the scale", () => {
    const base = { x: 0, y: 0, k: 1 };
    const next = pinchView(base, { x: 100, y: 50 }, 260, 180, 4);
    expect(next.k).toBe(1.6); // MAX_SCALE
    expect(next.x).toBeCloseTo(260 - 100 * 1.6);
    expect(next.y).toBeCloseTo(180 - 50 * 1.6);
  });
});

describe("fitView when the minimum scale wins", () => {
  const one = (x: number, y: number) => [createNode("output", x, y, "a")];

  it("pins the left edge to the padding when the patch overflows at minScale", () => {
    const view = fitView(one(0, 0), 390, 844, 48, 8) as {
      x: number;
      y: number;
      k: number;
    };
    expect(view.k).toBe(8);
    // The node starts at the padding edge, not off-screen.
    expect(view.x + 0 * view.k).toBe(48);
  });

  it("centres the axis that still fits", () => {
    const node = createNode("output", 100, 100, "a");
    const view = fitView([node], 390, 844, 48, 0.5) as {
      x: number;
      y: number;
      k: number;
    };
    const left = view.x + node.x * view.k;
    const right = view.x + (node.x + NODE_W) * view.k;
    expect(left).toBeCloseTo(390 - right); // equal margins
    expect(left).toBeGreaterThan(0); // and nothing is clipped
  });
});
