import { describe, expect, it } from "vitest";
import { createNode } from "../../core/graph/graph-ops";
import { makeStubEngine } from "../../../tests/helpers/fake-audio";
import { DoublerRuntimeNode } from "./doubler-node";

describe("DoublerRuntimeNode", () => {
  it("always passes the original note through", () => {
    const eng = makeStubEngine();
    const node = createNode("doubler", 0, 0, "d");
    node.params = { ...node.params, chance: 0 };
    const rt = new DoublerRuntimeNode(eng, node);
    rt.receive({ midi: 60, dur: 2, vel: 0.8 }, 10);
    expect(eng.emits).toEqual([{ from: "d", ev: { midi: 60, dur: 2, vel: 0.8 }, t: 10 }]);
    expect(eng.notifies).toEqual([]);
  });

  it("adds a transposed echo when the chance roll succeeds", () => {
    const eng = makeStubEngine();
    const node = createNode("doubler", 0, 0, "d");
    node.params = { ...node.params, chance: 1, interval: -12, lag: 1.5, level: 0.5 };
    const rt = new DoublerRuntimeNode(eng, node);
    rt.receive({ midi: 60, dur: 2, vel: 0.8 }, 10);
    expect(eng.emits).toHaveLength(2);
    expect(eng.emits[1]).toEqual({
      from: "d",
      ev: { midi: 48, dur: 2, vel: 0.4 },
      t: 11.5,
    });
    expect(eng.notifies).toContainEqual(expect.objectContaining({ id: "d", msg: "C3" }));
  });
});
