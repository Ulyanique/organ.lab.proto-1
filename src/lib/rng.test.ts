import { describe, expect, it } from "vitest";
import { mulberry32, pickWeighted, rnd } from "./rng";

describe("mulberry32", () => {
  it("is deterministic for the same seed", () => {
    const a = mulberry32(1234);
    const b = mulberry32(1234);
    const seqA = Array.from({ length: 20 }, () => a());
    const seqB = Array.from({ length: 20 }, () => b());
    expect(seqA).toEqual(seqB);
  });

  it("produces different sequences for different seeds", () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    expect([a(), a(), a()]).not.toEqual([b(), b(), b()]);
  });

  it("always returns values in [0, 1)", () => {
    const rng = mulberry32(99);
    for (let i = 0; i < 1000; i++) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe("rnd", () => {
  it("stays within [min, max)", () => {
    const rng = mulberry32(7);
    for (let i = 0; i < 200; i++) {
      const v = rnd(rng, 5, 9);
      expect(v).toBeGreaterThanOrEqual(5);
      expect(v).toBeLessThan(9);
    }
  });

  it("returns min when rng returns 0", () => {
    expect(rnd(() => 0, 3, 8)).toBe(3);
  });
});

describe("pickWeighted", () => {
  it("returns 0 when rng picks the first bucket", () => {
    expect(pickWeighted([1, 1, 1], () => 0)).toBe(0);
  });

  it("returns the last index when rng is close to 1", () => {
    expect(pickWeighted([1, 1, 1], () => 0.999)).toBe(2);
  });

  it("never picks a zero-weight bucket (except boundary)", () => {
    const rng = mulberry32(5);
    for (let i = 0; i < 200; i++) {
      expect(pickWeighted([0, 1, 0], rng)).toBe(1);
    }
  });

  it("falls back to the last index for empty/zero weights", () => {
    expect(pickWeighted([], () => 0.5)).toBe(-1);
    expect(pickWeighted([0, 0], () => 0.5)).toBe(1);
  });
});
