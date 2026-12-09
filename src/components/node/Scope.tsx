import { useEffect, useRef } from "react";
import { engine } from "../../audio/engine";
import { SCOPE_H } from "../../core/graph/layout";

const SAMPLES = 1024;

/**
 * Oscilloscope for an output node. Draws via `requestAnimationFrame`;
 * silently no-ops when the 2D canvas context is unavailable (tests/SSR).
 * Like the visual nodes (release 17), it idles when scrolled offscreen
 * or when the tab is hidden — an invisible scope costs no frames
 * (release 22: the output scope was the last canvas without the idle).
 */
export function Scope({ id, running }: { id: string; running: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const visible = useRef(true);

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
    const buf = new Uint8Array(2048);
    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (!visible.current || document.hidden) return;
      const w = canvas.width;
      const h = canvas.height;
      g.clearRect(0, 0, w, h);
      g.strokeStyle = "#1f1f1f";
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(0, h / 2 + 0.5);
      g.lineTo(w, h / 2 + 0.5);
      g.stroke();
      const analyser = running ? engine.analyser(id) : null;
      if (analyser) {
        analyser.getByteTimeDomainData(buf);
        g.strokeStyle = "#d8d8d8";
        g.beginPath();
        for (let i = 0; i < SAMPLES; i++) {
          const x = (i / (SAMPLES - 1)) * w;
          const y = ((buf[i] ?? 128) / 255) * h;
          if (i === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [id, running]);

  return (
    <div className="px-2" style={{ height: SCOPE_H }}>
      <canvas
        ref={ref}
        width={368}
        height={92}
        className="h-[46px] w-full border border-[#1f1f1f]"
      />
    </div>
  );
}
