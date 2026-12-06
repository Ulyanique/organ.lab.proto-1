import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createNode } from "../core/graph/graph-ops";
import { VisualOverlay } from "./VisualOverlay";

describe("VisualOverlay", () => {
  it("renders the visual node large and closes on Escape", () => {
    const onClose = vi.fn();
    const node = createNode("spectrogram", 0, 0, "spec");
    render(<VisualOverlay node={node} running={false} onClose={onClose} />);
    expect(screen.getByText("СПЕКТРОГРАММА")).toBeTruthy();
    expect(document.querySelector("canvas")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("renders nothing when closed or for non-visual nodes", () => {
    const { container } = render(
      <VisualOverlay node={null} running={false} onClose={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
    const organ = createNode("organ", 0, 0, "o");
    const { container: c2 } = render(
      <VisualOverlay node={organ} running={false} onClose={vi.fn()} />,
    );
    expect(c2.firstChild).toBeNull();
  });
});
