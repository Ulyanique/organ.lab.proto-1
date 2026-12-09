import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createNode } from "../core/graph/graph-ops";
import { NodeInspector } from "./NodeInspector";

Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
  configurable: true,
  value(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  },
});
Object.defineProperty(HTMLDialogElement.prototype, "close", {
  configurable: true,
  value(this: HTMLDialogElement) {
    this.removeAttribute("open");
  },
});

function props() {
  return {
    graph: {
      nodes: [
        createNode("scale", 0, 0, "scale"),
        createNode("organ", 0, 0, "organ-1"),
        createNode("organ", 0, 0, "organ-2"),
      ],
      edges: [],
    },
    midiCcsByNode: new Map([["organ-2", { bright: 74 }]]),
    learnTarget: null,
    onParam: vi.fn(),
    onMidiToggle: vi.fn(),
    onMidiClear: vi.fn(),
    onClose: vi.fn(),
  };
}

describe("NodeInspector", () => {
  it("identifies duplicate node types and sends edits and MIDI actions to the chosen node", () => {
    const p = props();
    render(<NodeInspector {...p} initialId="organ-2" />);
    const dialog = screen.getByRole("dialog", { name: "Параметры нод" });
    const picker = within(dialog).getByLabelText<HTMLSelectElement>("НОДА");
    expect(picker.value).toBe("organ-2");
    expect(within(picker).getAllByRole("option")).toHaveLength(3);
    fireEvent.change(within(dialog).getByLabelText("РЕГИСТР"), {
      target: { value: "reed" },
    });
    expect(p.onParam).toHaveBeenCalledWith("organ-2", "reg", "reed");
    fireEvent.change(within(dialog).getByLabelText("ТЕМБР"), {
      target: { value: "0.5" },
    });
    expect(p.onParam).toHaveBeenCalledWith("organ-2", "bright", expect.any(Number));
    fireEvent.click(within(dialog).getByRole("button", { name: "MIDI-привязка: ТЕМБР" }));
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Снять MIDI-привязку: ТЕМБР" }),
    );
    expect(p.onMidiToggle).toHaveBeenCalledWith("organ-2", "bright");
    expect(p.onMidiClear).toHaveBeenCalledWith("organ-2", "bright");
    fireEvent.change(picker, { target: { value: "organ-1" } });
    expect(
      within(dialog).queryByRole("button", { name: "Снять MIDI-привязку: ТЕМБР" }),
    ).toBeNull();
  });

  it("handles empty patches, cancellation, and restores focus", () => {
    const p = props();
    const trigger = document.createElement("button");
    document.body.append(trigger);
    trigger.focus();
    const { unmount } = render(
      <NodeInspector {...p} graph={{ nodes: [], edges: [] }} returnFocus={trigger} />,
    );
    expect(screen.getByText("В патче пока нет нод.")).toBeTruthy();
    fireEvent(
      screen.getByRole("dialog"),
      new Event("cancel", { bubbles: false, cancelable: true }),
    );
    expect(p.onClose).toHaveBeenCalledTimes(1);
    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it("falls back to a remaining node if the selected node is removed", () => {
    const p = props();
    const { rerender } = render(<NodeInspector {...p} initialId="organ-2" />);
    rerender(
      <NodeInspector
        {...p}
        graph={{ nodes: [p.graph.nodes[0]!], edges: [] }}
        initialId="organ-2"
      />,
    );
    expect(screen.getByLabelText<HTMLSelectElement>("НОДА").value).toBe("scale");
  });
});
