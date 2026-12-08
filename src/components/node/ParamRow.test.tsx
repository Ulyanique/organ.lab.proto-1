import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NODE_DEFS } from "../../core/graph/node-defs";
import type { RangeSpec, SelectSpec } from "../../core/graph/types";
import { ParamRow, sliderPositionToValue, valueToSliderPosition } from "./ParamRow";

const linear: RangeSpec = {
  key: "x",
  label: "ТЕМП",
  kind: "range",
  min: 1,
  max: 14,
  step: 0.5,
  def: 5,
  unit: "с",
};

const log: RangeSpec = {
  key: "y",
  label: "ТЕМБР",
  kind: "range",
  min: 300,
  max: 9000,
  step: 10,
  def: 2200,
  unit: "Гц",
  log: true,
};

describe("slider mapping", () => {
  it("linear: position is the value itself", () => {
    expect(valueToSliderPosition(linear, 7)).toBe(7);
    expect(sliderPositionToValue(linear, 7)).toBe(7);
  });

  it("log: position is normalised 0..1 and round-trips", () => {
    expect(valueToSliderPosition(log, 300)).toBeCloseTo(0);
    expect(valueToSliderPosition(log, 9000)).toBeCloseTo(1);
    const mid = valueToSliderPosition(log, 2200);
    expect(sliderPositionToValue(log, mid)).toBeCloseTo(2200, -1);
  });

  it("log: out-of-range values clamp to 0..1", () => {
    expect(valueToSliderPosition(log, 1)).toBe(0);
    expect(valueToSliderPosition(log, 1e9)).toBe(1);
  });
});

describe("ParamRow", () => {
  it("renders a labelled slider and formatted value", () => {
    render(<ParamRow spec={linear} value={5} onChange={vi.fn()} />);
    expect(screen.getByLabelText("ТЕМП")).toBeTruthy();
    expect(screen.getByText("5.0с")).toBeTruthy();
  });

  it("exposes the real value of logarithmic sliders to assistive technology", () => {
    render(<ParamRow spec={log} value={2200} onChange={vi.fn()} />);
    expect(screen.getByLabelText("ТЕМБР").getAttribute("aria-valuetext")).toBe("2.2кГц");
  });

  it("reports changes as numbers", () => {
    const onChange = vi.fn();
    render(<ParamRow spec={linear} value={5} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("ТЕМП"), { target: { value: "9.5" } });
    expect(onChange).toHaveBeenCalledWith(9.5);
  });

  it("renders a select for select specs and reports the chosen value", () => {
    const spec = NODE_DEFS.scale.params.find(
      (p): p is SelectSpec => p.kind === "select" && p.key === "mode",
    );
    if (!spec) throw new Error("expected a select spec");
    const onChange = vi.fn();
    render(<ParamRow spec={spec} value="phrygian" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(spec.label), { target: { value: "dorian" } });
    expect(onChange).toHaveBeenCalledWith("dorian");
  });

  it("MIDI dot: hidden without a handler, toggles and clears with one (release 23)", () => {
    const { rerender } = render(<ParamRow spec={linear} value={5} onChange={vi.fn()} />);
    expect(screen.queryByLabelText("MIDI-привязка: ТЕМП")).toBeNull();

    const onMidiToggle = vi.fn();
    const onMidiClear = vi.fn();
    rerender(
      <ParamRow
        spec={linear}
        value={5}
        onChange={vi.fn()}
        midiCc={74}
        onMidiToggle={onMidiToggle}
        onMidiClear={onMidiClear}
      />,
    );
    const dot = screen.getByLabelText("MIDI-привязка: ТЕМП");
    expect(dot.getAttribute("title")).toContain("CC 74");
    fireEvent.click(dot);
    expect(onMidiToggle).toHaveBeenCalledTimes(1);
    fireEvent.contextMenu(dot);
    expect(onMidiClear).toHaveBeenCalledTimes(1);
  });

  it("MIDI dot: armed state is exposed while learning", () => {
    render(
      <ParamRow
        spec={linear}
        value={5}
        onChange={vi.fn()}
        learning
        onMidiToggle={vi.fn()}
      />,
    );
    const dot = screen.getByLabelText("MIDI-привязка: ТЕМП");
    expect(dot.getAttribute("aria-pressed")).toBe("true");
    expect(dot.getAttribute("title")).toContain("Крутите ручку");
  });
});
