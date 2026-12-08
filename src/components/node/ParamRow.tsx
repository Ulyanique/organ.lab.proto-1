import { memo } from "react";
import { formatValue } from "../../core/graph/params";
import type { ParamSpec, ParamValue, RangeSpec } from "../../core/graph/types";
import { ROW } from "../../core/graph/layout";
import { clamp } from "../../lib/math";

/**
 * Mapping between a range parameter value and the native slider position.
 * Log-scale parameters use a normalised 0–1 slider; linear parameters use
 * the real value range. Pure functions — unit-tested without a DOM.
 */
export function valueToSliderPosition(spec: RangeSpec, value: number): number {
  if (spec.log) {
    const pos = Math.log(value / spec.min) / Math.log(spec.max / spec.min);
    return clamp(pos, 0, 1);
  }
  return value;
}

export function sliderPositionToValue(spec: RangeSpec, position: number): number {
  if (spec.log) {
    const value = spec.min * Math.pow(spec.max / spec.min, position);
    return Math.round(value / spec.step) * spec.step;
  }
  return position;
}

function Slider({
  spec,
  value,
  onChange,
}: {
  spec: RangeSpec;
  value: number;
  onChange: (v: number) => void;
}) {
  const log = !!spec.log;
  const pos = valueToSliderPosition(spec, value);
  const fill = log ? pos : (value - spec.min) / (spec.max - spec.min);
  return (
    <input
      type="range"
      className="rng"
      aria-label={spec.label}
      aria-valuetext={formatValue(spec, value)}
      style={{ ["--p" as string]: `${clamp(fill, 0, 1) * 100}%` }}
      min={log ? 0 : spec.min}
      max={log ? 1 : spec.max}
      step={log ? 0.001 : spec.step}
      value={log ? pos : value}
      onChange={(e) => onChange(sliderPositionToValue(spec, Number(e.target.value)))}
    />
  );
}

interface Props {
  spec: ParamSpec;
  value: ParamValue;
  onChange: (v: ParamValue) => void;
  /** Large unscaled controls for the inspector. */
  large?: boolean;
  /** Bound MIDI controller number, or null/undefined when unmapped (R23). */
  midiCc?: number | null;
  /** True while this row waits for a controller to learn. */
  learning?: boolean;
  /** Arm/cancel learning for this row. Omit to hide the learn dot. */
  onMidiToggle?: () => void;
  /** Remove this row's mapping (right click on the dot). */
  onMidiClear?: () => void;
}

/** One labelled parameter row: select, or slider + formatted value. */
export const ParamRow = memo(function ParamRow({
  spec,
  value,
  onChange,
  midiCc = null,
  large = false,
  learning = false,
  onMidiToggle,
  onMidiClear,
}: Props) {
  return (
    <div className="flex items-center gap-2 px-2" style={{ height: large ? 52 : ROW }}>
      <span className="w-[60px] shrink-0 truncate text-[9px] tracking-[0.12em] text-[#8a8a8a]">
        {spec.label}
      </span>
      {spec.kind === "select" ? (
        <select
          className="sel"
          aria-label={spec.label}
          value={String(value)}
          onChange={(e) => onChange(e.target.value)}
        >
          {spec.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : (
        <>
          <Slider spec={spec} value={Number(value)} onChange={onChange} />
          <span className="w-[42px] shrink-0 text-right text-[9px] tabular-nums text-[#b5b5b5]">
            {formatValue(spec, Number(value))}
          </span>
        </>
      )}
      {onMidiToggle && (
        <button
          type="button"
          className={
            large ? "inspector-midi" : "flex h-4 w-3 shrink-0 items-center justify-center"
          }
          aria-label={`MIDI-привязка: ${spec.label}`}
          aria-pressed={learning}
          title={
            learning
              ? "Крутите ручку на контроллере… (клик — отмена)"
              : midiCc !== null
                ? `MIDI CC ${midiCc} · клик — переобучить, правый клик — снять`
                : "Привязать MIDI-контроллер"
          }
          onClick={onMidiToggle}
          onContextMenu={(e) => {
            e.preventDefault();
            onMidiClear?.();
          }}
        >
          {large ? (
            learning ? (
              "…"
            ) : midiCc !== null ? (
              midiCc
            ) : (
              "M"
            )
          ) : (
            <span
              className={`h-[5px] w-[5px] ${learning ? "animate-pulse bg-amber-300" : midiCc !== null ? "bg-[#d8d8d8]" : "bg-[#2e2e2e]"}`}
            />
          )}
        </button>
      )}
      {large && midiCc !== null && onMidiClear && (
        <button
          type="button"
          className="inspector-clear"
          aria-label={`Снять MIDI-привязку: ${spec.label}`}
          onClick={onMidiClear}
        >
          ×
        </button>
      )}
    </div>
  );
});
