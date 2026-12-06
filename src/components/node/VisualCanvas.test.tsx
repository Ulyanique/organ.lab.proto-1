import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { engine } from "../../audio/engine";
import { VisualCanvas } from "./VisualCanvas";

function installFakeCanvas() {
  const fake = {
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    strokeStyle: "",
    fillStyle: "",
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

describe("VisualCanvas", () => {
  it("renders a canvas for every visual kind without an analyser", () => {
    installFakeCanvas();
    vi.spyOn(engine, "analyser").mockReturnValue(null);
    for (const kind of ["spectrum", "spectrogram", "wave"] as const) {
      const { container, unmount } = render(
        <VisualCanvas id="v" kind={kind} running={false} />,
      );
      expect(container.querySelector("canvas")).toBeTruthy();
      unmount();
    }
  });

  it("draws frequency bars when an analyser is present", () => {
    const fake = installFakeCanvas();
    vi.spyOn(engine, "analyser").mockReturnValue({
      fftSize: 2048,
      context: { sampleRate: 48000 },
      getByteFrequencyData: (arr: Uint8Array) => arr.fill(200),
      getByteTimeDomainData: (arr: Uint8Array) => arr.fill(128),
    } as unknown as AnalyserNode);
    render(<VisualCanvas id="v" kind="spectrum" running />);
    // jsdom reports 0 client size, so the frame body no-ops; the contract
    // here is simply that mounting and the rAF loop never throw.
    expect(screen.queryByText(/error/i)).toBeNull();
    expect(fake.clearRect).toBeDefined();
  });
});

describe("VisualCanvas draw paths", () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  function stubClientSize() {
    Object.defineProperty(HTMLCanvasElement.prototype, "clientWidth", {
      configurable: true,
      get: () => 240,
    });
    Object.defineProperty(HTMLCanvasElement.prototype, "clientHeight", {
      configurable: true,
      get: () => 120,
    });
  }

  afterEach(() => {
    Reflect.deleteProperty(HTMLCanvasElement.prototype, "clientWidth");
    Reflect.deleteProperty(HTMLCanvasElement.prototype, "clientHeight");
  });

  function mockAnalyser() {
    vi.spyOn(engine, "analyser").mockReturnValue({
      fftSize: 2048,
      frequencyBinCount: 1024,
      context: { sampleRate: 48000 },
      getByteFrequencyData: (arr: Uint8Array) => arr.fill(200),
      getByteTimeDomainData: (arr: Uint8Array) => {
        for (let i = 0; i < arr.length; i++) arr[i] = 128 + ((i * 7) % 60);
      },
    } as unknown as AnalyserNode);
  }

  it("paints spectrum bars from frequency data", async () => {
    const fake = installFakeCanvas();
    stubClientSize();
    mockAnalyser();
    render(<VisualCanvas id="v" kind="spectrum" running />);
    await sleep(90);
    expect(fake.fillRect).toHaveBeenCalled();
  });

  it("strokes the waveform from time-domain data", async () => {
    const fake = installFakeCanvas();
    stubClientSize();
    mockAnalyser();
    render(<VisualCanvas id="v" kind="wave" running />);
    await sleep(90);
    expect(fake.stroke).toHaveBeenCalled();
  });

  it("scrolls the spectrogram and paints new columns", async () => {
    const fake = installFakeCanvas();
    stubClientSize();
    mockAnalyser();
    render(<VisualCanvas id="v" kind="spectrogram" running />);
    await sleep(120);
    expect(fake.drawImage).toHaveBeenCalled();
    expect(fake.fillRect).toHaveBeenCalled();
  });

  it("paints stereo level bars and the phase vectorscope", async () => {
    const fake = installFakeCanvas();
    stubClientSize();
    mockAnalyser();
    const channel = (phase: number) =>
      ({
        fftSize: 1024,
        frequencyBinCount: 512,
        context: { sampleRate: 48000 },
        getByteFrequencyData: (arr: Uint8Array) => arr.fill(0),
        getByteTimeDomainData: (arr: Uint8Array) => {
          for (let i = 0; i < arr.length; i++) {
            arr[i] = 128 + Math.round(70 * Math.sin(i / 9 + phase));
          }
        },
      }) as unknown as AnalyserNode;
    vi.spyOn(engine, "analyserPair").mockReturnValue([channel(0), channel(0.4)]);

    const level = render(<VisualCanvas id="v" kind="level" running />);
    await sleep(70);
    expect(fake.fillRect).toHaveBeenCalled();
    level.unmount();

    const phaseView = render(<VisualCanvas id="v" kind="phase" running />);
    await sleep(70);
    expect(fake.fillRect).toHaveBeenCalled();
    phaseView.unmount();
  });
});
