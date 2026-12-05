import { describe, expect, it } from "vitest";
import { createNode } from "../../core/graph/graph-ops";
import { makeStubEngine } from "../../../tests/helpers/fake-audio";
import { ScaleRuntimeNode } from "./scale-node";

describe("ScaleRuntimeNode", () => {
  it("maps degrees through the selected scale and root", () => {
    const eng = makeStubEngine();
    const node = createNode("scale", 0, 0, "s");
    node.params = { ...node.params, root: "2", mode: "phrygian" }; // D
    const rt = new ScaleRuntimeNode(eng, node);
    expect(rt.midi(0)).toBe(38); // D2
    expect(rt.midi(1)).toBe(39); // Eb2
    expect(rt.midi(7)).toBe(50); // D3
    expect(rt.label()).toBe("D ФРИГИЙСКИЙ");
    expect(eng.notifies).toContainEqual(
      expect.objectContaining({ id: "s", msg: "D ФРИГИЙСКИЙ" }),
    );
  });

  it("resets the drift shift when the root changes", () => {
    const eng = makeStubEngine();
    const node = createNode("scale", 0, 0, "s");
    const rt = new ScaleRuntimeNode(eng, node);
    rt.shift = 5;
    rt.update({ ...node.params, root: "0" });
    expect(rt.shift).toBe(0);
    expect(rt.pc).toBe(0);
  });

  it("falls back to phrygian for unknown modes", () => {
    const eng = makeStubEngine();
    const node = createNode("scale", 0, 0, "s");
    const rt = new ScaleRuntimeNode(eng, node);
    rt.update({ ...node.params, mode: "nope" });
    expect(rt.modeKey).toBe("phrygian");
  });

  it("drifts on tick after nextDrift when drift > 0, and returns to root", () => {
    const eng = makeStubEngine(123);
    const node = createNode("scale", 0, 0, "s");
    node.params = { ...node.params, drift: 1 };
    const rt = new ScaleRuntimeNode(eng, node);
    rt.nextDrift = 0; // due immediately (fake ctx currentTime = 0)
    const before = rt.shift;
    rt.tick();
    // With drift = 1 the node either returns to 0 or moves by a drift step.
    expect([0, 1, 5, 7, 10, 11]).toContain(rt.shift);
    expect(rt.nextDrift).toBeGreaterThan(0);
    void before;
  });

  it("arc=0 pins intensity to neutral; arc>0 lets it wander within [0.05, 1]", () => {
    const eng = makeStubEngine(9);
    const node = createNode("scale", 0, 0, "s");
    node.params = { ...node.params, arc: 0 };
    const rt = new ScaleRuntimeNode(eng, node);
    rt.nextArc = 0;
    for (let t = 10; t <= 200; t += 10) {
      eng.fakeCtx.currentTime = t;
      rt.tick();
    }
    expect(rt.intensity).toBeCloseTo(0.55);

    const eng2 = makeStubEngine(9);
    const node2 = createNode("scale", 0, 0, "s");
    node2.params = { ...node2.params, arc: 1 };
    const rt2 = new ScaleRuntimeNode(eng2, node2);
    rt2.nextArc = 0;
    for (let t = 10; t <= 400; t += 10) {
      eng2.fakeCtx.currentTime = t;
      rt2.tick();
      expect(rt2.intensity).toBeGreaterThanOrEqual(0.05);
      expect(rt2.intensity).toBeLessThanOrEqual(1);
    }
    expect(Math.abs(rt2.intensity - 0.55)).toBeGreaterThan(0.02);
  });

  it("does not drift before nextDrift", () => {
    const eng = makeStubEngine();
    const node = createNode("scale", 0, 0, "s");
    const rt = new ScaleRuntimeNode(eng, node);
    rt.nextDrift = 1e9;
    rt.tick();
    expect(rt.shift).toBe(0);
  });
});
