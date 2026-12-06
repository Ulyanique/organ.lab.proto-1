import { useEffect, useRef } from "react";
import { engine } from "../../audio/engine";
import type { VisualKind } from "../../core/graph/types";

interface Props {
  id: string;
  kind: VisualKind;
  running: boolean;
  /** Brightness (spectrogram) / amplitude (wave) multiplier. */
  gain?: number;
  /** Expanded view: more spectrum bars. */
  large?: boolean;
}

const F_MIN = 40;
const F_MAX = 16000;

/**
 * Live analyser drawing for the visual nodes (СПЕКТР / СПЕКТРОГРАММА /
 * ВОЛНА). One `requestAnimationFrame` loop per canvas; silently no-ops
 * without a 2D context (tests/SSR) and idles on the grid when the
 * engine is stopped. The spectrogram scrolls by copying the canvas onto
 * itself shifted left and painting one new column per frame.
 */
export function VisualCanvas({ id, kind, running, gain = 1, large = false }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const visible = useRef(true);

  // Offscreen visualisers cost nothing: an observer flips the flag and
  // the rAF loop idles (release 17). The expanded overlay is always
  // on-screen, so it is unaffected.
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        visible.current = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.02 },
    );
    io.observe(canvas);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const g = canvas.getContext("2d");
    if (!g) return;
    let raf = 0;
    let frame = 0;
    const freq = new Uint8Array(1024);
    const time = new Uint8Array(2048);
    const timeR = new Uint8Array(2048);
    const peakHold = [0, 0];

    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (!visible.current) return;
      const cw = canvas.clientWidth;
      const ch = canvas.clientHeight;
      if (cw === 0 || ch === 0) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = Math.round(cw * dpr);
      const H = Math.round(ch * dpr);
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
        if (kind === "spectrogram") {
          g.fillStyle = "#0a0a0a";
          g.fillRect(0, 0, W, H);
        }
      }
      const analyser = running ? engine.analyser(id) : null;

      if (kind === "wave") {
        g.clearRect(0, 0, W, H);
        g.strokeStyle = "#1f1f1f";
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(0, H / 2 + 0.5);
        g.lineTo(W, H / 2 + 0.5);
        g.stroke();
        if (!analyser) return;
        analyser.getByteTimeDomainData(time);
        g.strokeStyle = "#d8d8d8";
        g.beginPath();
        for (let x = 0; x < W; x++) {
          const idx = Math.floor((x / W) * 1024);
          const v = ((time[idx] ?? 128) - 128) / 128;
          const y = Math.max(1, Math.min(H - 1, H / 2 + v * gain * (H / 2) * 0.92));
          if (x === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
        return;
      }

      if (kind === "level" || kind === "phase") {
        const pair = running ? engine.analyserPair(id) : null;
        const left = pair?.[0] ?? analyser;
        const right = pair?.[1] ?? analyser;
        g.clearRect(0, 0, W, H);
        g.strokeStyle = "#1f1f1f";
        g.lineWidth = 1;
        if (!left || !right) {
          g.beginPath();
          g.moveTo(0, H / 2 + 0.5);
          g.lineTo(W, H / 2 + 0.5);
          g.stroke();
          return;
        }
        left.getByteTimeDomainData(time);
        right.getByteTimeDomainData(timeR);
        const count = Math.min(
          left.fftSize || time.length,
          right.fftSize || timeR.length,
          time.length,
          timeR.length,
        );

        if (kind === "level") {
          // Two RMS bars with a decaying peak marker (L over R).
          const rows = [time, timeR];
          for (let ch = 0; ch < 2; ch++) {
            const data = rows[ch] as Uint8Array;
            let sum = 0;
            let peak = 0;
            for (let i = 0; i < count; i++) {
              const v = ((data[i] ?? 128) - 128) / 128;
              sum += v * v;
              peak = Math.max(peak, Math.abs(v));
            }
            const rms = Math.min(1, Math.sqrt(sum / Math.max(1, count)) * gain * 2.4);
            peak = Math.min(1, peak * gain);
            peakHold[ch] = Math.max(peak, (peakHold[ch] ?? 0) * 0.985);
            const y = H * (0.22 + ch * 0.38);
            const bh = Math.max(2, H * 0.18);
            g.fillStyle = "#1a1a1a";
            g.fillRect(0, y, W, bh);
            g.fillStyle = peak >= 0.98 ? "#e0645a" : "#d8d8d8";
            g.fillRect(0, y, rms * W, bh);
            g.fillRect(Math.min(W - 1, (peakHold[ch] ?? 0) * W), y, 1, bh);
          }
          return;
        }

        // Phase: a small vectorscope plus the correlation coefficient.
        let sumL = 0;
        let sumR = 0;
        let sumLR = 0;
        g.fillStyle = "#d8d8d8";
        const cx = W / 2;
        const cy = H * 0.42;
        const radius = Math.min(W, H) * 0.36;
        g.strokeStyle = "#242424";
        g.beginPath();
        g.moveTo(cx - radius, cy + 0.5);
        g.lineTo(cx + radius, cy + 0.5);
        g.moveTo(cx + 0.5, cy - radius);
        g.lineTo(cx + 0.5, cy + radius);
        g.stroke();
        for (let i = 0; i < count; i += 4) {
          const l = ((time[i] ?? 128) - 128) / 128;
          const r = ((timeR[i] ?? 128) - 128) / 128;
          sumL += l * l;
          sumR += r * r;
          sumLR += l * r;
          const x = cx + ((r - l) / 2) * gain * radius * 1.8;
          const y = cy - ((l + r) / 2) * gain * radius * 1.8;
          g.fillRect(x, y, Math.max(1, dpr), Math.max(1, dpr));
        }
        const denom = Math.sqrt(sumL * sumR);
        const corr = denom > 0 ? Math.max(-1, Math.min(1, sumLR / denom)) : 0;
        const barY = H - Math.max(3, Math.round(H * 0.12));
        g.fillStyle = "#1a1a1a";
        g.fillRect(0, barY, W, 2);
        g.fillStyle = corr < -0.25 ? "#e0645a" : "#d8d8d8";
        g.fillRect(cx + corr * (W / 2 - 1), barY - 1, 2, 4);
        return;
      }

      if (!analyser) {
        if (kind === "spectrum") {
          g.clearRect(0, 0, W, H);
          g.strokeStyle = "#1f1f1f";
          g.beginPath();
          g.moveTo(0, H - 0.5);
          g.lineTo(W, H - 0.5);
          g.stroke();
        }
        return;
      }
      analyser.getByteFrequencyData(freq);
      const binHz = analyser.context.sampleRate / analyser.fftSize;
      const binOf = (f: number) => Math.max(0, Math.min(1023, Math.floor(f / binHz)));

      if (kind === "spectrum") {
        g.clearRect(0, 0, W, H);
        g.strokeStyle = "#1f1f1f";
        g.beginPath();
        g.moveTo(0, H - 0.5);
        g.lineTo(W, H - 0.5);
        g.stroke();
        const bars = large ? 96 : 48;
        const bw = W / bars;
        g.fillStyle = "#d8d8d8";
        for (let i = 0; i < bars; i++) {
          const f0 = F_MIN * Math.pow(F_MAX / F_MIN, i / bars);
          const f1 = F_MIN * Math.pow(F_MAX / F_MIN, (i + 1) / bars);
          let v = 0;
          for (let b = binOf(f0); b <= binOf(f1); b++) {
            v = Math.max(v, (freq[b] ?? 0) / 255);
          }
          const bh = v * (H - 2);
          if (bh > 0.5) g.fillRect(i * bw + 0.5, H - bh, Math.max(1, bw - 1.5), bh);
        }
        return;
      }

      // Spectrogram: scroll left, paint the newest column at the right.
      frame++;
      if (frame % 2 !== 0) return;
      const step = Math.max(1, Math.round(dpr));
      g.drawImage(canvas, -step, 0);
      const colX = W - step;
      for (let y = 0; y < H; y++) {
        const frac = 1 - y / H; // top row = highest frequency
        const f = F_MIN * Math.pow(F_MAX / F_MIN, frac);
        const v = Math.min(1, ((freq[binOf(f)] ?? 0) / 255) * gain);
        g.fillStyle =
          v < 0.02
            ? "#0a0a0a"
            : `rgb(${Math.round(235 * v)}, ${Math.round(180 * v)}, ${Math.round(80 * v)})`;
        g.fillRect(colX, y, step, 1);
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [id, kind, running, gain, large]);

  return <canvas ref={ref} className="h-full w-full border border-[#1f1f1f]" />;
}
