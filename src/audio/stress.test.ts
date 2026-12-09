import { describe, expect, it } from "vitest";
import { buildStressGraph } from "./stress-graph";
import { Engine } from "./engine";
import { FakeAudioContext } from "../../tests/helpers/fake-audio";

/**
 * Performance regression guard for the 100-node case (ROADMAP 0.4).
 *
 * Budgets are deliberately loose (10× the measured values on CI hardware):
 * this is a smoke alarm for accidental quadratic work, not a benchmark.
 * `npm run stress` prints the real numbers and trends.
 */
describe("100-node stress patch", () => {
  function makeEngine() {
    const fake = new FakeAudioContext();
    const engine = new Engine({
      rng: () => 0.5,
      createContext: () => fake.asAudioContext(),
    });
    return { engine, fake };
  }

  it("builds a deterministic graph with every node wired to the scale", () => {
    const graph = buildStressGraph(100);
    expect(graph.nodes).toHaveLength(100);
    expect(graph.edges).toHaveLength(99);
    expect(graph.nodes.filter((n) => n.type === "scale")).toHaveLength(1);
    expect(graph.edges.every((e) => e.from === "stress-scale")).toBe(true);
    // Comparable between runs.
    expect(graph.nodes[7]).toEqual(buildStressGraph(100).nodes[7]);
  });

  it("starts, syncs and stops 100 nodes within budget", async () => {
    const { engine, fake } = makeEngine();
    const graph = buildStressGraph(100);
    engine.sync(graph.nodes, graph.edges);

    const t0 = performance.now();
    await engine.start();
    const startMs = performance.now() - t0;
    expect(engine.running).toBe(true);
    expect(startMs).toBeLessThan(2000);
    expect(fake.gains.length).toBeGreaterThan(50);

    // A drag frame: one node's params change, whole graph pushed in.
    const target = graph.nodes[50];
    if (!target) throw new Error("stress graph is too small");
    const t1 = performance.now();
    for (let i = 0; i < 20; i++) {
      engine.sync(
        graph.nodes.map((n) =>
          n.id === target.id
            ? { ...n, params: { ...n.params, level: 0.2 + i * 0.01 } }
            : n,
        ),
        graph.edges,
      );
    }
    const perSyncMs = (performance.now() - t1) / 20;
    expect(perSyncMs).toBeLessThan(15);

    engine.stop();
    expect(engine.running).toBe(false);
  });
});
