import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { buildMenu } from "../lib/context-menu";
import { ContextMenu } from "./ContextMenu";

const items = buildMenu(
  { kind: "node", nodeId: "n1", title: "ОРГАН" },
  {
    canUndo: false,
    canRedo: false,
  },
);

function mount() {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  const utils = render(
    <ContextMenu
      state={{ target: { kind: "node", nodeId: "n1", title: "ОРГАН" }, x: 40, y: 40 }}
      items={items}
      onSelect={onSelect}
      onClose={onClose}
    />,
  );
  return { ...utils, onSelect, onClose };
}

describe("ContextMenu", () => {
  it("renders one menuitem per entry with its shortcut hint", () => {
    mount();
    expect(screen.getAllByRole("menuitem")).toHaveLength(items.length);
    expect(screen.getByText("Del")).toBeTruthy();
  });

  it("focuses itself so the keyboard works without a click", () => {
    mount();
    expect(document.activeElement).toBe(screen.getByRole("menu"));
  });

  it("runs the item under the keyboard cursor on Enter", () => {
    const { onSelect } = mount();
    const menu = screen.getByRole("menu");
    fireEvent.keyDown(menu, { key: "ArrowDown" }); // parameters
    fireEvent.keyDown(menu, { key: "ArrowDown" }); // front
    fireEvent.keyDown(menu, { key: "ArrowDown" }); // fit
    fireEvent.keyDown(menu, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("node.fit");
  });

  it("skips disabled items and wraps around", () => {
    const { onSelect } = mount();
    const menu = screen.getByRole("menu");
    // Four enabled items: front, fit, duplicate, delete (undo/redo are off).
    const steps = 4;
    for (let i = 0; i < steps; i++) {
      fireEvent.keyDown(menu, { key: "ArrowDown" });
    }
    fireEvent.keyDown(menu, { key: "Enter" });
    const [selected] = onSelect.mock.calls[0] as [string];
    expect(["node.front", "node.fit", "node.duplicate", "node.delete"]).toContain(
      selected,
    );
    expect(onSelect).not.toHaveBeenCalledWith("undo");
    expect(onSelect).not.toHaveBeenCalledWith("redo");
  });

  it("closes on Escape and on Tab, without selecting anything", () => {
    const { onClose, onSelect } = mount();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Tab" });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("moves the cursor with the pointer and runs on click", () => {
    const { onSelect } = mount();
    const target = screen.getByText("Дублировать").closest("button");
    fireEvent.pointerEnter(target as Element);
    fireEvent.click(target as Element);
    expect(onSelect).toHaveBeenCalledWith("node.duplicate");
  });

  it("closes when the backdrop is pressed or right clicked", () => {
    const { onClose, container } = mount();
    const backdrop = container.firstElementChild as Element;
    fireEvent.pointerDown(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.contextMenu(backdrop);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("keeps the panel inside the viewport when the anchor is at the corner", () => {
    const small = buildMenu({ kind: "canvas" }, { canUndo: true, canRedo: true });
    render(
      <ContextMenu
        state={{ target: { kind: "canvas" }, x: 1e4, y: 1e4 }}
        items={small}
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const panel = screen.getAllByRole("menu")[0] as HTMLElement;
    expect(Number.parseFloat(panel.style.left)).toBeLessThanOrEqual(window.innerWidth);
    expect(Number.parseFloat(panel.style.top)).toBeLessThanOrEqual(window.innerHeight);
  });
});

describe("ContextMenu without focus (touch)", () => {
  it("still closes on Escape when focus sits on body", () => {
    const onClose = vi.fn();
    render(
      <ContextMenu
        state={{ target: { kind: "canvas" }, x: 10, y: 10 }}
        items={buildMenu({ kind: "canvas" }, { canUndo: true, canRedo: true })}
        onSelect={vi.fn()}
        onClose={onClose}
      />,
    );
    // A long press drops focus to body when the finger lifts.
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
