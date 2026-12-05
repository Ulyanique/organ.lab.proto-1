import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createNode } from "../core/graph/graph-ops";
import type { Graph } from "../core/graph/types";
import { Canvas } from "./Canvas";

function setup() {
  const graph: Graph = {
    nodes: [createNode("scale", 0, 0, "sc"), createNode("organ", 300, 100, "org")],
    edges: [],
  };
  const handlers = {
    onMoveNode: vi.fn(),
    onConnect: vi.fn(),
    onBringToFront: vi.fn(),
    onRemoveEdge: vi.fn(),
    onParam: vi.fn(),
    onDelete: vi.fn(),
  };
  const utils = render(<Canvas graph={graph} running={false} {...handlers} />);
  return { graph, handlers, ...utils };
}

describe("Canvas interactions", () => {
  it("renders nodes and cables", () => {
    const { container } = setup();
    expect(screen.getByText("ГАММА")).toBeTruthy();
    expect(screen.getByText("ОРГАН")).toBeTruthy();
    expect(container.querySelector("svg")).toBeTruthy();
  });

  it("drags a node by its header", () => {
    const { handlers } = setup();
    const header = screen.getByText("ОРГАН").closest("div");
    if (!header) throw new Error("header not found");
    fireEvent.pointerDown(header, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 150, clientY: 130 });
    expect(handlers.onBringToFront).toHaveBeenCalledWith("org");
    expect(handlers.onMoveNode).toHaveBeenCalled();
    const [, x, y] = handlers.onMoveNode.mock.calls[0] as [string, number, number];
    expect(x).toBeGreaterThan(300);
    expect(y).toBeGreaterThan(100);
    fireEvent.pointerUp(window);
  });

  it("pans the viewport when dragging the background", () => {
    const { container } = setup();
    const canvasEl = container.firstElementChild as HTMLElement;
    const before = canvasEl.style.backgroundPosition;
    fireEvent.pointerDown(canvasEl, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 60, clientY: 45 });
    expect(canvasEl.style.backgroundPosition).not.toBe(before);
    fireEvent.pointerUp(window);
  });

  it("zooms on wheel", () => {
    const { container } = setup();
    const canvasEl = container.firstElementChild as HTMLElement;
    const before = canvasEl.style.backgroundSize;
    fireEvent.wheel(canvasEl, { deltaY: -240, clientX: 0, clientY: 0 });
    expect(canvasEl.style.backgroundSize).not.toBe(before);
  });

  it("starts a wire from an output port and ends it safely anywhere", () => {
    const { container, handlers } = setup();
    const port = container.querySelector("[data-out='sc']") as HTMLElement;
    expect(port).toBeTruthy();
    fireEvent.pointerDown(port, { button: 0, clientX: 200, clientY: 15 });
    fireEvent.pointerMove(window, { clientX: 260, clientY: 40 });
    fireEvent.pointerUp(window, { clientX: 260, clientY: 40 });
    // No input port under the cursor in jsdom → no connection, no crash.
    expect(handlers.onConnect).not.toHaveBeenCalled();
  });
});
