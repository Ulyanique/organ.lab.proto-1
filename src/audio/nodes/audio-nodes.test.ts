import { describe, expect, it, vi } from "vitest";
import { ADDABLE } from "../../core/graph/node-defs";
import { createNode } from "../../core/graph/graph-ops";
import type { GNode } from "../../core/graph/types";
import {
  makeStubEngine,
  type FakeAnalyserNode,
  type FakeNode,
  type FakeOscillatorNode,
} from "../../../tests/helpers/fake-audio";
import { DelayRuntimeNode } from "./delay-node";
import { FilterRuntimeNode } from "./filter-node";
import { OutputRuntimeNode } from "./output-node";
import { ReverbRuntimeNode } from "./reverb-node";
import { createRuntimeNode } from "./registry";
import { VisualRuntimeNode } from "./visual-node";

describe("FilterRuntimeNode", () => {
  it("wires filter in/out and applies params", () => {
    const eng = makeStubEngine();
    const rt = new FilterRuntimeNode(eng, createNode("filter", 0, 0, "f"));
    expect(rt.audioIn).toBe(rt.filt);
    expect(rt.audioOut).toBe(rt.filt);
    expect(rt.filt.frequency.value).toBe(1800);
    rt.update({ cutoff: 500, q: 2, sweep: 1, rate: 0.1 });
    expect(rt.filt.frequency.value).toBe(500);
    expect(rt.filt.Q.value).toBe(2);
    rt.shutdown(10);
    expect((rt.lfo as unknown as FakeOscillatorNode).stopCalls).toContain(10);
    rt.dispose();
  });
});

describe("DelayRuntimeNode", () => {
  it("wires dry/wet paths and applies params", () => {
    const eng = makeStubEngine();
    const rt = new DelayRuntimeNode(eng, createNode("delay", 0, 0, "d"));
    expect(rt.audioIn).toBe(rt.inp);
    expect(rt.audioOut).toBe(rt.out);
    rt.update({ time: 0.5, feedback: 0.3, tone: 2000, mix: 0.4 });
    expect(rt.delay.delayTime.value).toBe(0.5);
    expect(rt.feedback.gain.value).toBe(0.3);
    expect(rt.wet.gain.value).toBeCloseTo(0.4);
    expect(rt.dry.gain.value).toBeCloseTo(1 - 0.4 * 0.4);
  });
});

describe("ReverbRuntimeNode", () => {
  it("generates an impulse response and debounces regeneration", () => {
    const eng = makeStubEngine();
    const node = createNode("reverb", 0, 0, "r");
    node.params = { ...node.params, decay: 1, damp: 0.5 };
    const rt = new ReverbRuntimeNode(eng, node);
    expect(rt.convolver.buffer).not.toBeNull();
    expect(rt.convolver.buffer?.length).toBe(eng.fakeCtx.sampleRate); // 1s
    const key = rt.irKey;
    rt.makeImpulseResponse(1, 0.5); // same key → no-op
    expect(rt.irKey).toBe(key);
    rt.makeImpulseResponse(2, 0.5); // new key → regenerated
    expect(rt.convolver.buffer?.length).toBe(2 * eng.fakeCtx.sampleRate);
    rt.dispose();
  });

  it("does not rebuild a stale impulse after stop or restart", () => {
    vi.useFakeTimers();
    try {
      for (const replacement of ["stop", "restart"] as const) {
        const eng = makeStubEngine();
        const node = createNode("reverb", 0, 0, "r");
        node.params = { ...node.params, decay: 1, damp: 0.5 };
        const rt = new ReverbRuntimeNode(eng, node);
        const rebuild = vi.spyOn(rt, "makeImpulseResponse");
        rt.update({ ...node.params, decay: 2 });
        Object.assign(eng, { ctx: replacement === "stop" ? null : makeStubEngine().ctx });
        expect(() => vi.advanceTimersByTime(250)).not.toThrow();
        expect(rebuild).not.toHaveBeenCalled();
        expect(rt.irKey).toBe("1|0.5");
        rt.dispose();
      }
      const eng = makeStubEngine();
      const node = createNode("reverb", 0, 0, "r");
      node.params = { ...node.params, decay: 1, damp: 0.5 };
      const rt = new ReverbRuntimeNode(eng, node);
      rt.update({ ...node.params, decay: 2 });
      vi.advanceTimersByTime(250);
      expect(rt.irKey).toBe("2|0.5");
      rt.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("algo mode runs a feedback-delay hall and disconnects convolution", () => {
    const eng = makeStubEngine();
    const node = createNode("reverb", 0, 0, "r");
    node.params = { ...node.params, mode: "algo", decay: 8, damp: 0.25 };
    const rt = new ReverbRuntimeNode(eng, node);
    expect(rt.mode).toBe("algo");
    expect(rt.convolver.buffer).toBeNull();
    expect(rt.algoDelays).toHaveLength(4);
    expect(rt.algoFeedback.map((g) => g.gain.value)).toContainEqual(
      expect.closeTo(0.648, 3),
    );
    expect((rt.inp as unknown as FakeNode).connections).toContain(rt.algoIn);
    expect((rt.inp as unknown as FakeNode).connections).not.toContain(rt.convIn);
    rt.update({ ...node.params, mode: "conv" });
    expect(rt.mode).toBe("conv");
    expect((rt.inp as unknown as FakeNode).connections).toContain(rt.convIn);
    expect((rt.inp as unknown as FakeNode).connections).not.toContain(rt.algoIn);
    rt.dispose();
  });
});

describe("OutputRuntimeNode", () => {
  it("creates an analyser with fftSize 2048 and applies volume", () => {
    const eng = makeStubEngine();
    const rt = new OutputRuntimeNode(eng, createNode("output", 0, 0, "out"));
    expect(rt.analyserNode.fftSize).toBe(2048);
    expect(rt.audioIn).toBe(rt.gain);
    rt.update({ volume: 0.33 });
    expect(rt.gain.gain.value).toBe(0.33);
    rt.dispose();
    expect(
      (rt.analyserNode as unknown as FakeAnalyserNode).disconnectCalls.length,
    ).toBeGreaterThan(0);
  });
});

describe("createRuntimeNode registry", () => {
  it("creates a runtime node for every addable type", () => {
    const eng = makeStubEngine();
    for (const type of ADDABLE) {
      const node = createNode(type, 0, 0, `n-${type}`);
      if (type === "reverb") node.params = { ...node.params, decay: 1 };
      const rt = createRuntimeNode(eng, node);
      expect(rt.node.id).toBe(`n-${type}`);
      rt.dispose();
    }
  });

  it("throws for unknown node types", () => {
    const eng = makeStubEngine();
    const bogus = {
      ...createNode("organ", 0, 0, "x"),
      type: "bogus",
    } as unknown as GNode;
    expect(() => createRuntimeNode(eng, bogus)).toThrow(/Unknown node type/);
  });
});

describe("VisualRuntimeNode", () => {
  it("passes audio through and exposes an analyser tap", () => {
    const eng = makeStubEngine();
    const rt = new VisualRuntimeNode(eng, createNode("spectrogram", 0, 0, "v"));
    expect(rt.analyserNode.fftSize).toBe(2048);
    expect(rt.audioIn).toBe(rt.inp);
    expect(rt.audioOut).toBe(rt.out);
    // Pass-through: input connects onward to the output gain.
    expect((rt.inp as unknown as FakeNode).connections).toContain(rt.out);
    rt.dispose();
  });

  it("applies the spectrum smoothing param only to spectrum nodes", () => {
    const eng = makeStubEngine();
    const rt = new VisualRuntimeNode(eng, createNode("spectrum", 0, 0, "v"));
    rt.update({ smoothing: 0.3 });
    expect(rt.analyserNode.smoothingTimeConstant).toBeCloseTo(0.3);
    rt.dispose();
  });

  it("level and phase expose separate left/right analysers", () => {
    const eng = makeStubEngine();
    for (const type of ["level", "phase"] as const) {
      const rt = new VisualRuntimeNode(eng, createNode(type, 0, 0, `v-${type}`));
      expect(rt.analyserPair).toHaveLength(2);
      expect(rt.analyserPair?.[0]).not.toBe(rt.analyserPair?.[1]);
      expect(rt.analyserPair?.[0].fftSize).toBe(1024);
      expect(rt.audioIn).toBe(rt.inp);
      expect(rt.audioOut).toBe(rt.out);
      rt.dispose();
    }
    const wave = new VisualRuntimeNode(eng, createNode("wave", 0, 0, "v-wave"));
    expect(wave.analyserPair).toBeUndefined();
    wave.dispose();
  });
});
