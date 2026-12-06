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
}

/** One labelled parameter row: select, or slider + formatted value. */
export const ParamRow = memo(function ParamRow({ spec, value, onChange }: Props) {
  return (
    <div className="flex items-center gap-2 px-2" style={{ height: ROW }}>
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
    </div>
  );
});
