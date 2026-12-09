import { describe, expect, it } from "vitest";
import { formatClock } from "../../lib/format";
import { NODE_DEFS } from "./node-defs";
import { coerceParamValue, defaultParams, formatValue, sanitizeParams } from "./params";
import type { RangeSpec } from "./types";

const range = (over: Partial<RangeSpec> = {}): RangeSpec => ({
  key: "x",
  label: "X",
  kind: "range",
  min: 0,
  max: 10,
  step: 0.1,
  def: 5,
  ...over,
});

describe("defaultParams", () => {
  it("matches every spec default for every node type", () => {
    for (const def of Object.values(NODE_DEFS)) {
      const params = defaultParams(def.type);
      for (const spec of def.params) {
        expect(params[spec.key]).toBe(spec.def);
      }
      expect(Object.keys(params)).toHaveLength(def.params.length);
    }
  });

  it("returns a fresh object each call", () => {
    expect(defaultParams("organ")).not.toBe(defaultParams("organ"));
  });
});

describe("coerceParamValue", () => {
  it("clamps numbers into range", () => {
    expect(coerceParamValue(range({ min: 2, max: 8 }), 100)).toBe(8);
    expect(coerceParamValue(range({ min: 2, max: 8 }), -100)).toBe(2);
    expect(coerceParamValue(range(), "7")).toBe(7);
  });

  it("falls back to the default for non-finite input", () => {
    expect(coerceParamValue(range({ def: 3 }), "abc")).toBe(3);
    expect(coerceParamValue(range({ def: 3 }), Number.NaN)).toBe(3);
    expect(coerceParamValue(range({ def: 3 }), undefined)).toBe(3);
  });

  it("treats non-scalar range values as invalid without calling object conversion", () => {
    expect(coerceParamValue(range(), { toString: null, valueOf: null })).toBe(5);
    expect(coerceParamValue(range(), [])).toBe(5);
  });

  it("validates select options", () => {
    const spec = NODE_DEFS.scale.params[1];
    if (!spec || spec.kind !== "select") throw new Error("expected select spec");
    expect(coerceParamValue(spec, "dorian")).toBe("dorian");
    expect(coerceParamValue(spec, "mixolydian")).toBe(spec.def);
  });
});

describe("sanitizeParams", () => {
  it("keeps valid values, drops unknown keys, fills defaults", () => {
    const params = sanitizeParams("melody", { pace: 9, hacker: true });
    expect(params.pace).toBe(9);
    expect(params.level).toBe(defaultParams("melody").level);
    expect(params).not.toHaveProperty("hacker");
  });

  it("tolerates null/undefined sources", () => {
    expect(sanitizeParams("organ", null)).toEqual(defaultParams("organ"));
    expect(sanitizeParams("organ", undefined)).toEqual(defaultParams("organ"));
    expect(sanitizeParams("organ", "bad")).toEqual(defaultParams("organ"));
    expect(sanitizeParams("organ", 3)).toEqual(defaultParams("organ"));
  });
});

describe("formatValue", () => {
  it("formats integers for step ≥ 1", () => {
    expect(formatValue(range({ step: 1 }), 4.6)).toBe("5");
  });
  it("formats decimals by step precision", () => {
    expect(formatValue(range({ step: 0.5 }), 4.26)).toBe("4.3");
    expect(formatValue(range({ step: 0.05 }), 4.256)).toBe("4.26");
  });
  it("appends units and converts Hz to kHz", () => {
    expect(formatValue(range({ step: 1, unit: "с" }), 12)).toBe("12с");
    expect(formatValue(range({ step: 10, unit: "Гц" }), 2500)).toBe("2.5кГц");
    expect(formatValue(range({ step: 10, unit: "Гц" }), 500)).toBe("500Гц");
  });
});

describe("formatClock", () => {
  it("formats HH:MM:SS with zero padding", () => {
    expect(formatClock(0)).toBe("00:00:00");
    expect(formatClock(65)).toBe("00:01:05");
    expect(formatClock(3661)).toBe("01:01:01");
    expect(formatClock(36000 + 120)).toBe("10:02:00");
  });

  it("clamps negatives and floors fractions", () => {
    expect(formatClock(-5)).toBe("00:00:00");
    expect(formatClock(59.9)).toBe("00:00:59");
  });
});
