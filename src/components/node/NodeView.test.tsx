import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createNode } from "../../core/graph/graph-ops";
import { NodeView } from "./NodeView";

function renderNode(type: Parameters<typeof createNode>[0] = "organ") {
  const handlers = {
    onExpand: vi.fn(),
    onHeaderDown: vi.fn(),
    onPortDown: vi.fn(),
    onParam: vi.fn(),
    onDelete: vi.fn(),
    onFocusNode: vi.fn(),
    onBlurNode: vi.fn(),
  };
  const node = createNode(type, 10, 20, `node-${type}`);
  render(
    <NodeView
      node={node}
      wireType={null}
      running={false}
      focused={false}
      {...handlers}
    />,
  );
  return { node, handlers };
}

describe("NodeView", () => {
  it("renders the node title and its parameter labels", () => {
    renderNode("organ");
    expect(screen.getByText("ОРГАН")).toBeTruthy();
    expect(screen.getByLabelText("РЕГИСТР")).toBeTruthy();
    expect(screen.getByLabelText("АТАКА")).toBeTruthy();
  });

  it("calls onDelete when the × button is clicked", () => {
    const { handlers } = renderNode("scale");
    fireEvent.click(screen.getByLabelText("Удалить: ГАММА"));
    expect(handlers.onDelete).toHaveBeenCalledWith("node-scale");
  });

  it("forwards parameter changes with the node id and key", () => {
    const { handlers } = renderNode("output");
    fireEvent.change(screen.getByLabelText("ГРОМК."), { target: { value: "0.4" } });
    expect(handlers.onParam).toHaveBeenCalledWith("node-output", "volume", 0.4);
  });

  it("organ exposes the quality and voice-ceiling controls", () => {
    renderNode("organ");
    expect(screen.getByLabelText("КАЧЕСТВО")).toBeTruthy();
    expect(screen.getByLabelText("ГОЛОСА")).toBeTruthy();
  });

  it("visual nodes render a canvas and an expand button", () => {
    const { handlers } = renderNode("spectrogram");
    expect(document.querySelector("canvas")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Развернуть: СПЕКТРОГРАММА"));
    expect(handlers.onExpand).toHaveBeenCalledWith("node-spectrogram");
  });

  it("exposes input/output ports with data attributes for wiring", () => {
    const { node } = renderNode("organ");
    expect(document.querySelector(`[data-in="${node.id}"]`)).toBeTruthy();
    expect(document.querySelector(`[data-out="${node.id}"]`)).toBeTruthy();
  });

  it("source nodes have no input port, sink nodes have no output port", () => {
    renderNode("scale");
    expect(document.querySelector("[data-in]")).toBeNull();
    expect(document.querySelector("[data-out]")).toBeTruthy();
  });
  it("does not open node actions while holding a parameter control", () => {
    vi.useFakeTimers();
    try {
      const onLongPress = vi.fn();
      const handlers = {
        onHeaderDown: vi.fn(),
        onPortDown: vi.fn(),
        onParam: vi.fn(),
        onDelete: vi.fn(),
        onFocusNode: vi.fn(),
        onBlurNode: vi.fn(),
      };
      render(
        <NodeView
          node={createNode("scale", 0, 0, "scale")}
          wireType={null}
          running={false}
          focused={false}
          onLongPress={onLongPress}
          onMidiToggle={vi.fn()}
          {...handlers}
        />,
      );
      for (const control of [
        screen.getByLabelText("ТОНИКА"),
        screen.getByLabelText("MIDI-привязка: ТОНИКА"),
      ]) {
        fireEvent.pointerDown(control, {
          pointerType: "touch",
          isPrimary: true,
          pointerId: 1,
          button: 0,
        });
        act(() => {
          vi.advanceTimersByTime(600);
        });
        fireEvent.pointerUp(window, { pointerId: 1 });
      }
      expect(onLongPress).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
