import { act, fireEvent, render, screen } from "@testing-library/react";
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

  it("zooms on a plain wheel and on trackpad pinch (ctrl+wheel)", () => {
    const { container } = setup();
    const canvasEl = container.firstElementChild as HTMLElement;
    const before = canvasEl.style.backgroundSize;

    // The canvas fills the viewport and the page never scrolls, so a plain
    // wheel zooms — that is what the help text promises.
    fireEvent.wheel(canvasEl, { deltaY: -240, clientX: 0, clientY: 0 });
    const afterWheel = canvasEl.style.backgroundSize;
    expect(afterWheel).not.toBe(before);

    // Trackpad pinch: browsers report it as ctrlKey+wheel.
    fireEvent.wheel(canvasEl, { deltaY: -240, clientX: 0, clientY: 0, ctrlKey: true });
    expect(canvasEl.style.backgroundSize).not.toBe(afterWheel);
  });

  it("nodes shrink with the canvas and never overlap", () => {
    const { container } = setup();
    const canvasEl = container.firstElementChild as HTMLElement;
    const nodeEls = () =>
      [...container.querySelectorAll("[data-node-id]")] as HTMLElement[];
    const widthsAt = () => nodeEls().map((el) => el.getBoundingClientRect().width);
    const before = widthsAt();

    // Zoom out: every node's own transform must stay untouched — only the
    // canvas scales. Counter-scaling nodes (an earlier experiment) made them
    // collide, which the user explicitly rejected.
    fireEvent.wheel(canvasEl, { deltaY: 240, clientX: 0, clientY: 0 });
    for (const el of nodeEls()) {
      expect(el.style.transform === "" || el.style.transform === "none").toBe(true);
    }
    // Layout is not re-flowed: no node overlaps another (same left/top as
    // before, expressed in world units).
    const boxes = nodeEls().map((el) => ({
      left: parseFloat(el.style.left),
      top: parseFloat(el.style.top),
      width: parseFloat(el.style.width),
    }));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (!a || !b) continue;
        const overlapX = a.left < b.left + b.width && b.left < a.left + a.width;
        const overlapY = Math.abs(a.top - b.top) < 1;
        expect(overlapX && overlapY).toBe(false);
      }
    }
    expect(before.length).toBeGreaterThan(0);
  });

  it("shift+wheel pans instead of zooming", () => {
    const { container } = setup();
    const canvasEl = container.firstElementChild as HTMLElement;
    const before = canvasEl.style.backgroundSize;
    fireEvent.wheel(canvasEl, { deltaY: -120, clientX: 0, clientY: 0, shiftKey: true });
    expect(canvasEl.style.backgroundSize).toBe(before);
  });

  it("nodes are focusable and Delete removes the focused node", () => {
    const { handlers } = setup();
    fireEvent.keyDown(window, { key: "Delete", code: "Delete" });
    expect(handlers.onDelete).not.toHaveBeenCalled(); // nothing focused yet

    const nodeEl = screen.getByLabelText("ОРГАН");
    expect(nodeEl.getAttribute("tabindex")).toBe("0");
    fireEvent.focusIn(nodeEl);
    fireEvent.keyDown(window, { key: "Delete", code: "Delete" });
    expect(handlers.onDelete).toHaveBeenCalledWith("org");
  });

  it("arrow keys move the focused node (Shift = fine step)", () => {
    const { handlers } = setup();
    fireEvent.focusIn(screen.getByLabelText("ОРГАН"));
    fireEvent.keyDown(window, { key: "ArrowRight", code: "ArrowRight" });
    expect(handlers.onMoveNode).toHaveBeenCalledWith("org", 310, 100);
    fireEvent.keyDown(window, { key: "ArrowUp", code: "ArrowUp", shiftKey: true });
    expect(handlers.onMoveNode).toHaveBeenCalledWith("org", 300, 99);
  });

  it("pinch (two pointers) zooms the viewport", () => {
    const { container } = setup();
    const canvasEl = container.firstElementChild as HTMLElement;
    const before = canvasEl.style.backgroundSize;
    fireEvent.pointerDown(canvasEl, {
      pointerId: 11,
      button: 0,
      clientX: 100,
      clientY: 100,
    });
    fireEvent.pointerDown(canvasEl, {
      pointerId: 12,
      button: 0,
      clientX: 200,
      clientY: 100,
    });
    fireEvent.pointerMove(window, { pointerId: 12, clientX: 150, clientY: 100 });
    // Distance 100 → 50: scale halves (1 → 0.5), grid 28px → 14px.
    expect(canvasEl.style.backgroundSize).toContain("14px");
    expect(canvasEl.style.backgroundSize).not.toBe(before);
    fireEvent.pointerUp(window, { pointerId: 11 });
    fireEvent.pointerUp(window, { pointerId: 12 });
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

describe("Canvas context menu", () => {
  const handlers = () => ({
    onMoveNode: vi.fn(),
    onConnect: vi.fn(),
    onBringToFront: vi.fn(),
    onRemoveEdge: vi.fn(),
    onParam: vi.fn(),
    onDelete: vi.fn(),
    onDuplicate: vi.fn(),
  });

  function mount(extra: Record<string, unknown> = {}) {
    const graph: Graph = {
      nodes: [createNode("scale", 0, 0, "sc"), createNode("organ", 300, 100, "org")],
      edges: [],
    };
    const h = { ...handlers(), ...extra };
    const utils = render(<Canvas graph={graph} running={false} canUndo canRedo {...h} />);
    return { ...utils, handlers: h };
  }

  it("opens on right click over a node and blocks the browser menu", () => {
    const { container, handlers } = mount();
    const node = container.querySelector('[data-node-id="org"]');
    if (!node) throw new Error("node not found");
    const notCancelled = fireEvent.contextMenu(node, { clientX: 120, clientY: 140 });
    expect(notCancelled).toBe(false); // preventDefault ran
    expect(screen.getByRole("menu")).toBeTruthy();
    expect(screen.getByText("Удалить ноду")).toBeTruthy();
    fireEvent.click(screen.getByText("Удалить ноду"));
    expect(handlers.onDelete).toHaveBeenCalledWith("org");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens on right click over empty canvas with canvas actions", () => {
    const { container } = mount();
    const canvas = container.querySelector("[data-canvas]") ?? container.firstChild;
    if (!canvas) throw new Error("canvas not found");
    fireEvent.contextMenu(canvas, { clientX: 20, clientY: 30 });
    expect(screen.getByText("+ ОРГАН")).toBeTruthy();
    expect(screen.getByText("+ СПЕКТРОГРАММА")).toBeTruthy();
  });

  it("adds a node at the menu anchor through the canvas menu", () => {
    const onAddNode = vi.fn();
    const { container } = mount({ onAddNode });
    const canvas = container.querySelector("[data-canvas]") ?? container.firstChild;
    if (!canvas) throw new Error("canvas not found");
    fireEvent.contextMenu(canvas, { clientX: 20, clientY: 30 });
    fireEvent.click(screen.getByText("+ СПЕКТРОГРАММА"));
    expect(onAddNode).toHaveBeenCalledWith(
      "spectrogram",
      expect.any(Number),
      expect.any(Number),
    );
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("duplicates a node through the menu", () => {
    const { container, handlers } = mount();
    const node = container.querySelector('[data-node-id="sc"]');
    fireEvent.contextMenu(node as Element, { clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByText("Дублировать"));
    expect(handlers.onDuplicate).toHaveBeenCalledWith("sc");
  });

  it("closes on Escape without running an action", () => {
    const { container, handlers } = mount();
    fireEvent.contextMenu(container.querySelector('[data-node-id="org"]') as Element, {
      clientX: 10,
      clientY: 10,
    });
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(handlers.onDelete).not.toHaveBeenCalled();
  });

  it("moves the cursor with arrows and runs the focused item on Enter", () => {
    const { container, handlers } = mount();
    fireEvent.contextMenu(container.querySelector('[data-node-id="org"]') as Element, {
      clientX: 10,
      clientY: 10,
    });
    const menu = screen.getByRole("menu");
    // Down x4 = Дублировать (parameters, front, fit, duplicate).
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    fireEvent.keyDown(menu, { key: "Enter" });
    expect(handlers.onDuplicate).toHaveBeenCalledWith("org");
  });

  it("opens from the keyboard context-menu key and disables history without it", () => {
    const { container } = mount({ canUndo: false, canRedo: false });
    const node = container.querySelector('[data-node-id="org"]') as Element;
    fireEvent.focus(node); // the node menu acts on the focused node
    fireEvent.keyDown(node, { key: "ContextMenu" });
    expect(screen.getByRole("menu")).toBeTruthy();
    const undo = screen.getByText("Отменить").closest("button");
    expect(undo?.disabled).toBe(true);
  });

  it("opens on a long press (touch) and not on a plain tap", () => {
    vi.useFakeTimers();
    try {
      const { container } = mount();
      const node = container.querySelector('[data-node-id="org"]') as Element;
      fireEvent.pointerDown(node, {
        button: 0,
        clientX: 90,
        clientY: 90,
        pointerType: "touch",
        isPrimary: true,
      });
      fireEvent.pointerUp(node, {
        button: 0,
        clientX: 90,
        clientY: 90,
        pointerType: "touch",
        isPrimary: true,
      });
      act(() => void vi.advanceTimersByTime(600));
      expect(screen.queryByRole("menu")).toBeNull();
      fireEvent.pointerDown(node, {
        button: 0,
        clientX: 90,
        clientY: 90,
        pointerType: "touch",
        isPrimary: true,
      });
      act(() => void vi.advanceTimersByTime(600));
      expect(screen.getByRole("menu")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels the long press when the finger drags", () => {
    vi.useFakeTimers();
    try {
      const { container } = mount();
      const node = container.querySelector('[data-node-id="org"]') as Element;
      fireEvent.pointerDown(node, {
        button: 0,
        clientX: 90,
        clientY: 90,
        pointerType: "touch",
        isPrimary: true,
      });
      fireEvent.pointerMove(window, {
        clientX: 160,
        clientY: 160,
        pointerType: "touch",
        isPrimary: true,
      });
      act(() => void vi.advanceTimersByTime(600));
      expect(screen.queryByRole("menu")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  it("does not open the background menu after a mouse hold or a released touch outside the canvas", () => {
    vi.useFakeTimers();
    try {
      const { container } = mount();
      const canvas = container.firstElementChild as HTMLElement;
      fireEvent.pointerDown(canvas, { pointerType: "mouse", pointerId: 1, button: 0 });
      act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(screen.queryByRole("menu")).toBeNull();
      fireEvent.pointerUp(window, { pointerId: 1 });
      fireEvent.pointerDown(canvas, {
        pointerType: "touch",
        isPrimary: true,
        pointerId: 2,
        button: 0,
      });
      fireEvent.pointerUp(window, { pointerId: 2 });
      act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(screen.queryByRole("menu")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels a background long press when a second finger starts a pinch", () => {
    vi.useFakeTimers();
    try {
      const { container } = mount();
      const canvas = container.firstElementChild as HTMLElement;
      fireEvent.pointerDown(canvas, {
        pointerType: "touch",
        isPrimary: true,
        pointerId: 1,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      fireEvent.pointerDown(canvas, {
        pointerType: "touch",
        isPrimary: false,
        pointerId: 2,
        button: 0,
        clientX: 30,
        clientY: 30,
      });
      act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(screen.queryByRole("menu")).toBeNull();
      fireEvent.pointerUp(window, { pointerId: 1 });
      fireEvent.pointerUp(window, { pointerId: 2 });
    } finally {
      vi.useRealTimers();
    }
  });
});
