import { describe, expect, it } from "vitest";
import {
  applyTilt,
  buildPartials,
  buildPartialsWithRanks,
  DRAWBAR_RATIOS,
  effectiveRankRatio,
  normalizePartials,
  partialsFor,
  rankPartials,
  sumPartials,
  type RankSpec,
} from "./pipe-partials";

/** Peak of the summed sine-phase waveform, sampled like the normalizer. */
function waveformPeak(partials: readonly { ratio: number; gain: number }[]): number {
  let peak = 0;
  for (let s = 0; s < 8192; s++) {
    const phase = (4 * Math.PI * s) / 8192;
    let v = 0;
    for (const p of partials) v += p.gain * Math.sin(phase * p.ratio);
    peak = Math.max(peak, Math.abs(v));
  }
  return peak;
}

describe("partialsFor", () => {
  it("maps the eight drawbars to ratios [½, 1, 1½, 2, 3, 4, 5, 8]", () => {
    expect(DRAWBAR_RATIOS).toEqual([0.5, 1, 1.5, 2, 3, 4, 5, 8]);
    const partials = partialsFor([8, 8, 8, 8, 8, 8, 8, 8]);
    expect(partials.map((p) => p.ratio)).toEqual([0.5, 1, 1.5, 2, 3, 4, 5, 8]);
    expect(partials.every((p) => p.gain === 1)).toBe(true);
  });

  it("drops zero levels and scales gain by level/8", () => {
    const partials = partialsFor([0, 8, 0, 4, 0, 0, 0, 0]);
    expect(partials).toEqual([
      { ratio: 1, gain: 1 },
      { ratio: 2, gain: 0.5 },
    ]);
  });

  it("returns an empty list for an all-zero registration", () => {
    expect(partialsFor([0, 0, 0, 0, 0, 0, 0, 0])).toEqual([]);
  });

  it("keeps distinct ratios distinct", () => {
    const partials = partialsFor([4, 4, 0, 0, 0, 0, 0, 0]);
    expect(partials).toEqual([
      { ratio: 0.5, gain: 0.5 },
      { ratio: 1, gain: 0.5 },
    ]);
  });

  it("sums contributions that land on the same ratio", () => {
    // Two ranks contributing to the 8′ partial add up instead of overwriting.
    const summed = sumPartials([
      { ratio: 1, gain: 0.5 },
      { ratio: 2, gain: 0.25 },
      { ratio: 1, gain: 0.375 },
      { ratio: 4, gain: 0 },
    ]);
    expect(summed).toEqual([
      { ratio: 1, gain: 0.875 },
      { ratio: 2, gain: 0.25 },
    ]);
  });
});

describe("applyTilt", () => {
  it("is a no-op copy at tilt 0", () => {
    const input = [{ ratio: 1, gain: 0.5 }];
    const out = applyTilt(input, 0);
    expect(out).toEqual(input);
    expect(out).not.toBe(input);
  });

  it("brightens upper partials for positive tilt, darkens for negative", () => {
    const input = [
      { ratio: 1, gain: 1 },
      { ratio: 8, gain: 1 },
    ];
    const bright = applyTilt(input, 0.5);
    expect(bright[0]?.gain).toBeCloseTo(1);
    expect(bright[1]?.gain).toBeCloseTo(Math.sqrt(8));
    const dark = applyTilt(input, -0.5);
    expect(dark[1]?.gain).toBeCloseTo(1 / Math.sqrt(8));
  });
});

describe("normalizePartials", () => {
  it("peaks at 1 for any non-empty spectrum", () => {
    for (const levels of [
      [8, 0, 0, 0, 0, 0, 0, 0],
      [6, 8, 2, 5, 0, 2, 0, 0],
      [8, 8, 5, 7, 4, 6, 3, 4],
      [4, 8, 6, 8, 6, 7, 5, 4],
    ]) {
      const normalized = normalizePartials(partialsFor(levels));
      expect(waveformPeak(normalized)).toBeCloseTo(1, 2);
    }
  });

  it("preserves relative partial ratios (levels stay comparable)", () => {
    // diapason 4′ (level 5) vs 8′ (level 8): ratio 5/8 must survive.
    const normalized = normalizePartials(partialsFor([6, 8, 2, 5, 0, 2, 0, 0]));
    const byRatio = new Map(normalized.map((p) => [p.ratio, p.gain]));
    expect((byRatio.get(2) ?? 0) / (byRatio.get(1) ?? 1)).toBeCloseTo(5 / 8, 6);
  });

  it("returns an empty list for empty input", () => {
    expect(normalizePartials([])).toEqual([]);
  });
});

describe("ranks (release 3)", () => {
  const reed: RankSpec = { ratio: 1, level: 0.5, harmonics: [1, 0.5, 0.25] };

  it("rankPartials places harmonics at base×n scaled by level", () => {
    expect(rankPartials(reed, 440)).toEqual([
      { ratio: 1, gain: 0.5 },
      { ratio: 2, gain: 0.25 },
      { ratio: 3, gain: 0.125 },
    ]);
  });

  it("effectiveRankRatio breaks the rank down by octaves above the limit", () => {
    const mixture: RankSpec = { ratio: 4, level: 1, harmonics: [1], breakAboveHz: 5200 };
    expect(effectiveRankRatio(mixture, 440)).toBe(4); // 1760 Hz, no break
    expect(effectiveRankRatio(mixture, 1760)).toBe(2); // 7040 → break to 3520
    expect(effectiveRankRatio(mixture, 3520)).toBe(1); // breaks twice
    // Without a break limit the ratio never changes.
    expect(effectiveRankRatio(reed, 3520)).toBe(1);
  });

  it("stretch pushes upper partials progressively sharp (reed inharmonicity)", () => {
    const stretched = rankPartials({ ...reed, stretch: 0.001 }, 440);
    expect(stretched[0]?.ratio).toBeCloseTo(Math.sqrt(1.001), 6);
    expect(stretched[1]?.ratio).toBeCloseTo(2 * Math.sqrt(1.004), 6);
    expect(stretched[2]?.ratio).toBeCloseTo(3 * Math.sqrt(1.009), 6);
    // Without stretch the series is exactly harmonic (unchanged behaviour).
    expect(rankPartials(reed, 440).map((p) => p.ratio)).toEqual([1, 2, 3]);
  });

  it("buildPartialsWithRanks sums rank partials into drawbar partials and normalizes", () => {
    const partials = buildPartialsWithRanks([0, 8, 0, 0, 0, 0, 0, 0], 0, [reed], 440);
    const byRatio = new Map(partials.map((p) => [p.ratio, p.gain]));
    // 8′ drawbar (1) + reed fundamental (0.5) → relatively strongest; reed
    // adds ratios 2 and 3 that the drawbars did not provide.
    expect(byRatio.has(3)).toBe(true);
    expect((byRatio.get(1) ?? 0) > (byRatio.get(2) ?? 0)).toBe(true);
    expect(waveformPeak(partials)).toBeCloseTo(1, 2);
  });
});

describe("buildPartials", () => {
  it("combines tilt and normalization", () => {
    const partials = buildPartials([0, 8, 0, 8, 0, 0, 0, 0], 0.5);
    expect(partials.map((p) => p.ratio)).toEqual([1, 2]);
    // After tilt the 4′ partial is sqrt(2)x the 8′; normalization keeps that.
    expect((partials[1]?.gain ?? 0) / (partials[0]?.gain ?? 1)).toBeCloseTo(
      Math.SQRT2,
      4,
    );
    expect(waveformPeak(partials)).toBeCloseTo(1, 2);
  });
});
