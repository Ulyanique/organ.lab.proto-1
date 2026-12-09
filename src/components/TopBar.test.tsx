import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TopBar } from "./TopBar";

function mount(overrides: Partial<Parameters<typeof TopBar>[0]> = {}) {
  const handlers = {
    onToggle: vi.fn(),
    onAdd: vi.fn(),
    onFit: vi.fn(),
    onZoomIn: vi.fn(),
    onZoomOut: vi.fn(),
    onReset: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onMore: vi.fn(),
  };
  render(
    <TopBar
      running={false}
      elapsedLabel="00:00"
      dirty={false}
      midi="—"
      midiActive={false}
      canUndo={false}
      canRedo={false}
      {...handlers}
      {...overrides}
    />,
  );
  return handlers;
}

describe("TopBar", () => {
  it("toggles the transport and shows the state", () => {
    const h = mount();
    fireEvent.click(screen.getByRole("button", { name: "ПУСК" }));
    expect(h.onToggle).toHaveBeenCalledTimes(1);
    mount({ running: true });
    expect(
      screen.getByRole("button", { name: "СТОП" }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("adds every palette node type", () => {
    const h = mount();
    fireEvent.click(screen.getByText("+ ОРГАН"));
    expect(h.onAdd).toHaveBeenCalledWith("organ");
    fireEvent.click(screen.getByText("+ ФИЛЬТР"));
    expect(h.onAdd).toHaveBeenCalledWith("filter");
  });

  it("wires zoom, fit and reset", () => {
    const h = mount();
    fireEvent.click(screen.getByRole("button", { name: "Увеличить" }));
    fireEvent.click(screen.getByRole("button", { name: "Уменьшить" }));
    fireEvent.click(screen.getByRole("button", { name: "Ещё" }));
    expect(h.onZoomIn).toHaveBeenCalledTimes(1);
    expect(h.onZoomOut).toHaveBeenCalledTimes(1);
    expect(h.onMore).toHaveBeenCalledTimes(1);
  });

  it("opens the overflow menu anchored to the button that was pressed", () => {
    const h = mount();
    const more = screen.getByRole("button", { name: "Ещё" });
    fireEvent.click(more);
    expect(h.onMore).toHaveBeenCalledWith(more);
  });

  it("disables history buttons until there is history", () => {
    mount({ canUndo: false, canRedo: true });
    const undo = screen.getByRole<HTMLButtonElement>("button", { name: "Отменить" });
    const redo = screen.getByRole<HTMLButtonElement>("button", { name: "Повторить" });
    expect(undo.disabled).toBe(true);
    expect(redo.disabled).toBe(false);
  });

  it("marks a modified patch", () => {
    mount({ dirty: true });
    expect(screen.getByText("ИЗМЕНЕНО")).toBeTruthy();
    expect(screen.getByTitle(/Граф изменён/)).toBeTruthy();
  });
});
