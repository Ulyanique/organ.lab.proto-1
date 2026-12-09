import { describe, expect, it } from "vitest";
import type { ParamSpec } from "../core/graph/types";
import {
  ccToParamValue,
  loadMidiMap,
  midiMapKey,
  parseMidiMapKey,
  pruneMidiMap,
  sanitizeMidiMap,
  saveMidiMap,
  targetsForCc,
  type KeyValueStorage,
} from "./midi-learn";

const range = (over: Partial<Extract<ParamSpec, { kind: "range" }>> = {}) =>
  ({
    kind: "range",
    key: "level",
    label: "УРОВЕНЬ",
    min: 0,
    max: 1,
    step: 0.05,
    def: 0.7,
    ...over,
  }) as ParamSpec;

const select = {
  kind: "select",
  key: "reg",
  label: "РЕГИСТР",
  options: [
    { value: "a", label: "A" },
    { value: "b", label: "B" },
    { value: "c", label: "C" },
    { value: "d", label: "D" },
  ],
  def: "a",
} as ParamSpec;

describe("ccToParamValue (release 23)", () => {
  it("maps the full CC travel onto the range and snaps to step", () => {
    expect(ccToParamValue(range(), 0)).toBe(0);
    expect(ccToParamValue(range(), 127)).toBe(1);
    expect(ccToParamValue(range(), 64)).toBe(0.5);
    // 100/127 ≈ 0.787 → snapped to the 0.05 grid without float dust.
    expect(ccToParamValue(range(), 100)).toBe(0.8);
  });

  it("log ranges stay log across the travel", () => {
    const logSpec = range({ min: 300, max: 9000, step: 10, log: true });
    expect(ccToParamValue(logSpec, 0)).toBe(300);
    expect(ccToParamValue(logSpec, 127)).toBe(9000);
    const mid = Number(ccToParamValue(logSpec, 64));
    // Geometric middle of 300..9000 ≈ 1643, not the arithmetic 4650.
    expect(mid).toBeGreaterThan(1500);
    expect(mid).toBeLessThan(1800);
  });

  it("integer-stepped ranges come out as integers", () => {
    const voices = range({ min: 4, max: 36, step: 1 });
    const v = Number(ccToParamValue(voices, 90));
    expect(Number.isInteger(v)).toBe(true);
    expect(v).toBeGreaterThanOrEqual(4);
    expect(v).toBeLessThanOrEqual(36);
  });

  it("selects walk their options across the travel", () => {
    expect(ccToParamValue(select, 0)).toBe("a");
    expect(ccToParamValue(select, 127)).toBe("d");
    expect(ccToParamValue(select, 64)).toBe("c");
  });

  it("out-of-range CC data clamps", () => {
    expect(ccToParamValue(range(), 999)).toBe(1);
    expect(ccToParamValue(range(), -5)).toBe(0);
  });
});

describe("midi map keys", () => {
  it("round-trips nodeId:param, tolerating colons in the id", () => {
    expect(midiMapKey({ nodeId: "org:1", param: "level" })).toBe("org:1:level");
    expect(parseMidiMapKey("org:1:level")).toEqual({
      nodeId: "org:1",
      param: "level",
    });
    expect(parseMidiMapKey("nocolon")).toBeNull();
    expect(parseMidiMapKey(":level")).toBeNull();
    expect(parseMidiMapKey("node:")).toBeNull();
  });
});

describe("sanitizeMidiMap", () => {
  it("keeps only well-formed entries", () => {
    expect(
      sanitizeMidiMap({
        "org:level": 74,
        "org:bad": 128,
        "org:neg": -1,
        "org:str": "74",
        plain: 10,
      }),
    ).toEqual({ "org:level": 74 });
    expect(sanitizeMidiMap(null)).toEqual({});
    expect(sanitizeMidiMap([1, 2])).toEqual({});
    expect(sanitizeMidiMap("x")).toEqual({});
  });

  it("prunes mappings whose target vanished from the patch", () => {
    const map = { "a:level": 74, "b:level": 71, "a:reg": 20 };
    expect(pruneMidiMap(map, new Set(["a:level", "a:reg"]))).toEqual({
      "a:level": 74,
      "a:reg": 20,
    });
  });

  it("lists every target bound to one CC (one knob, several params)", () => {
    const map = { "a:level": 74, "b:level": 74, "a:reg": 20 };
    expect(targetsForCc(map, 74)).toEqual([
      { nodeId: "a", param: "level" },
      { nodeId: "b", param: "level" },
    ]);
    expect(targetsForCc(map, 99)).toEqual([]);
  });
});

describe("midi map persistence", () => {
  function memStorage(): KeyValueStorage & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return {
      data,
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => {
        data.set(k, v);
      },
    };
  }

  it("round-trips through storage and survives garbage", () => {
    const st = memStorage();
    expect(loadMidiMap(st)).toEqual({});
    expect(saveMidiMap({ "org:level": 74 }, st)).toBe(true);
    expect(loadMidiMap(st)).toEqual({ "org:level": 74 });
    st.setItem("organum.midi-map.v1", "{not json");
    expect(loadMidiMap(st)).toEqual({});
    st.setItem("organum.midi-map.v1", JSON.stringify({ "org:level": 999 }));
    expect(loadMidiMap(st)).toEqual({});
  });

  it("a failing storage reports false instead of throwing", () => {
    const broken: KeyValueStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(loadMidiMap(broken)).toEqual({});
    expect(saveMidiMap({}, broken)).toBe(false);
  });
});
