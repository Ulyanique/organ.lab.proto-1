import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { engine } from "../../audio/engine";
import { Scope } from "./Scope";

interface FakeCtx2d {
  clearRect: ReturnType<typeof vi.fn>;
  beginPath: ReturnType<typeof vi.fn>;
  moveTo: ReturnType<typeof vi.fn>;
  lineTo: ReturnType<typeof vi.fn>;
  stroke: ReturnType<typeof vi.fn>;
  strokeStyle: string;
  lineWidth: number;
}

function installFakeCanvas(): FakeCtx2d {
  const fake: FakeCtx2d = {
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    strokeStyle: "",
    lineWidth: 1,
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    fake as unknown as CanvasRenderingContext2D,
  );
  return fake;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Scope", () => {
  it("draws the centre line and waveform when an analyser is present", async () => {
    const fake = installFakeCanvas();
    vi.spyOn(engine, "analyser").mockReturnValue({
      getByteTimeDomainData: (arr: Uint8Array) => arr.fill(200),
    } as unknown as AnalyserNode);
    render(<Scope id="out" running={true} />);
    // Let a couple of animation frames run.
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(fake.clearRect).toHaveBeenCalled();
    expect(fake.stroke).toHaveBeenCalled();
  });

  it("draws only the centre line when not running", async () => {
    const fake = installFakeCanvas();
    render(<Scope id="out" running={false} />);
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(fake.clearRect).toHaveBeenCalled();
  });

  it("idles when scrolled offscreen and resumes when back (release 22)", async () => {
    const fake = installFakeCanvas();
    let cb: IntersectionObserverCallback | undefined;
    class FakeIO {
      constructor(c: IntersectionObserverCallback) {
        cb = c;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }
    vi.stubGlobal("IntersectionObserver", FakeIO);
    try {
      render(<Scope id="out" running={false} />);
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      expect(fake.clearRect).toHaveBeenCalled();
      cb?.(
        [{ isIntersecting: false } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
      fake.clearRect.mockClear();
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      expect(fake.clearRect).not.toHaveBeenCalled();
      cb?.(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      expect(fake.clearRect).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("survives a missing 2D context (jsdom default)", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    expect(() => render(<Scope id="out" running={true} />)).not.toThrow();
  });
});
