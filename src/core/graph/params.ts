import { clamp } from "../../lib/math";
import { NODE_DEFS } from "./node-defs";
import type { NodeType, ParamSpec, ParamValue, Params, RangeSpec } from "./types";

/** Default parameter values for a node type, taken from its definition. */
export function defaultParams(type: NodeType): Params {
  const params: Params = {};
  for (const spec of NODE_DEFS[type].params) params[spec.key] = spec.def;
  return params;
}

/**
 * Coerce an untrusted value (e.g. from storage) to a valid parameter value:
 * ranges are parsed as finite numbers and clamped, selects fall back to the
 * default when the value is not one of the options.
 */
export function coerceParamValue(spec: ParamSpec, value: unknown): ParamValue {
  if (spec.kind === "range") {
    const num =
      value === null || ["number", "string", "boolean"].includes(typeof value)
        ? Number(value)
        : Number.NaN;
    return Number.isFinite(num) ? clamp(num, spec.min, spec.max) : spec.def;
  }
  const str =
    typeof value === "string"
      ? value
      : typeof value === "number" || typeof value === "boolean"
        ? String(value)
        : "";
  return spec.options.some((o) => o.value === str) ? str : spec.def;
}

/**
 * Build a complete, valid parameter set for `type` from a partial/untrusted
 * source: missing keys get defaults, present keys are coerced, unknown keys
 * are dropped.
 */
export function sanitizeParams(type: NodeType, source: unknown): Params {
  const raw =
    typeof source === "object" && source !== null && !Array.isArray(source)
      ? (source as Record<string, unknown>)
      : {};
  const params: Params = {};
  for (const spec of NODE_DEFS[type].params) {
    params[spec.key] = Object.hasOwn(raw, spec.key)
      ? coerceParamValue(spec, raw[spec.key])
      : spec.def;
  }
  return params;
}

/** Human-readable value for a range control, with unit formatting. */
export function formatValue(spec: RangeSpec, value: number): string {
  let text: string;
  if (spec.step >= 1) text = String(Math.round(value));
  else if (spec.step >= 0.1) text = value.toFixed(1);
  else text = value.toFixed(2);
  if (spec.unit === "Гц" && value >= 1000) return (value / 1000).toFixed(1) + "кГц";
  return text + (spec.unit ?? "");
}

/** Numeric parameter access used by the audio runtime. */
export function paramNumber(params: Params, key: string): number {
  return Number(params[key]);
}
