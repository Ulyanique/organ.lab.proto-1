import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MidiOut } from "./MidiOut";
import type { MidiOutController } from "../hooks/useMidiOut";

function midi(): MidiOutController {
  return {
    supported: true,
    outputs: [{ id: "synth", name: "Synth" }],
    selectedId: null,
    channel: 1,
    connected: false,
    error: null,
    ensureConnected: vi.fn(),
    select: vi.fn(),
    setChannel: vi.fn(),
  };
}
describe("MIDI output controls", () => {
  it("provides explicit connection, device selection and all channels", () => {
    const controller = midi();
    render(<MidiOut midi={controller} />);
    fireEvent.click(screen.getByText("MIDI ВЫХ"));
    fireEvent.click(screen.getByText("ПОДКЛЮЧИТЬ MIDI"));
    expect(controller.ensureConnected).toHaveBeenCalledOnce();
    fireEvent.change(screen.getByLabelText("MIDI-выход"), { target: { value: "synth" } });
    expect(controller.select).toHaveBeenCalledWith("synth");
    fireEvent.change(screen.getByLabelText("MIDI-канал выхода"), {
      target: { value: "16" },
    });
    expect(controller.setChannel).toHaveBeenCalledWith(16);
  });
  it("shows an unavailable saved device and permission error", () => {
    render(
      <MidiOut
        midi={{ ...midi(), selectedId: "missing", outputs: [], error: "denied" }}
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain("denied");
    expect(screen.getByLabelText<HTMLSelectElement>("MIDI-выход").value).toBe("missing");
  });
});
