import { memo, useEffect, useRef } from "react";
import { engine } from "../audio/engine";
import {
  GNode,
  NODE_DEFS,
  ParamSpec,
  ParamValue,
  PortType,
  formatValue,
} from "../graph/defs";
import { FOOT, HEAD, NODE_W, ROW, SCOPE_H } from "../graph/layout";

/* ---------------- контролы ---------------- */

function Row({
  spec,
  value,
  onChange,
}: {
  spec: ParamSpec;
  value: ParamValue;
  onChange: (v: ParamValue) => void;
}) {
  return (
    <div className="flex items-center gap-2 px-2" style={{ height: ROW }}>
      <span className="w-[60px] shrink-0 truncate text-[9px] tracking-[0.12em] text-[#6f6f6f]">
        {spec.label}
      </span>
      {spec.kind === "select" ? (
        <select
          className="sel"
          value={String(value)}
          onChange={(e) => onChange(e.target.value)}
        >
          {spec.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : (
        <>
          <Slider spec={spec} value={Number(value)} onChange={onChange} />
          <span className="w-[42px] shrink-0 text-right text-[9px] tabular-nums text-[#b5b5b5]">
            {formatValue(spec, Number(value))}
          </span>
        </>
      )}
    </div>
  );
}

function Slider({
  spec,
  value,
  onChange,
}: {
  spec: Extract<ParamSpec, { kind: "range" }>;
  value: number;
  onChange: (v: number) => void;
}) {
  const log = !!spec.log;
  const pos = log
    ? Math.log(value / spec.min) / Math.log(spec.max / spec.min)
    : (value - spec.min) / (spec.max - spec.min);
  return (
    <input
      type="range"
      className="rng"
      style={{ ["--p" as string]: `${Math.max(0, Math.min(1, pos)) * 100}%` }}
      min={log ? 0 : spec.min}
      max={log ? 1 : spec.max}
      step={log ? 0.001 : spec.step}
      value={log ? pos : value}
      onChange={(e) => {
        const x = Number(e.target.value);
        if (log) {
          const v = spec.min * Math.pow(spec.max / spec.min, x);
          onChange(Math.round(v / spec.step) * spec.step);
        } else onChange(x);
      }}
    />
  );
}

/* ---------------- осциллограф ---------------- */

function Scope({ id, running }: { id: string; running: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!;
    const g = cv.getContext("2d")!;
    let raf = 0;
    const buf = new Uint8Array(2048);
    const draw = () => {
      const w = cv.width;
      const h = cv.height;
      g.clearRect(0, 0, w, h);
      g.strokeStyle = "#1f1f1f";
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(0, h / 2 + 0.5);
      g.lineTo(w, h / 2 + 0.5);
      g.stroke();
      const an = running ? engine.analyser(id) : null;
      if (an) {
        an.getByteTimeDomainData(buf);
        g.strokeStyle = "#d8d8d8";
        g.beginPath();
        const n = 1024;
        for (let i = 0; i < n; i++) {
          const x = (i / (n - 1)) * w;
          const y = (buf[i] / 255) * h;
          if (i === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
      }
      raf = requestAnimationFrame(draw);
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

/* ---------------- нода ---------------- */

interface Props {
  node: GNode;
  wireType: PortType | null;
  running: boolean;
  onHeaderDown: (id: string, e: React.PointerEvent) => void;
  onPortDown: (id: string, e: React.PointerEvent) => void;
  onParam: (id: string, key: string, v: ParamValue) => void;
  onDelete: (id: string) => void;
}

function NodeViewImpl({
  node,
  wireType,
  running,
  onHeaderDown,
  onPortDown,
  onParam,
  onDelete,
}: Props) {
  const def = NODE_DEFS[node.type];
  const dot = useRef<HTMLSpanElement>(null);
  const status = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: number | undefined;
    const off = engine.subscribe(node.id, (msg) => {
      if (status.current) status.current.textContent = msg;
      const d = dot.current;
      if (d) {
        d.style.opacity = "1";
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          d.style.opacity = "0.18";
        }, 380);
      }
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [node.id]);

  useEffect(() => {
    if (!running && status.current) status.current.textContent = "—";
  }, [running]);

  const inActive = wireType !== null && def.input === wireType;

  return (
    <div
      className="absolute border border-[#2c2c2c] bg-[#0a0a0a]"
      style={{ left: node.x, top: node.y, width: NODE_W }}
    >
      <div
        className="relative flex cursor-grab items-center gap-2 border-b border-[#222] px-2 active:cursor-grabbing"
        style={{ height: HEAD }}
        onPointerDown={(e) => onHeaderDown(node.id, e)}
      >
        <span
          ref={dot}
          className="h-[5px] w-[5px] shrink-0 bg-white transition-opacity duration-300"
          style={{ opacity: 0.18 }}
        />
        <span className="flex-1 truncate text-[10px] tracking-[0.22em] text-[#e6e6e6]">
          {def.title}
        </span>
        <button
          className="h-4 w-4 text-[11px] leading-none text-[#555] hover:text-white"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => onDelete(node.id)}
          title="Удалить"
        >
          ×
        </button>

        {def.input && (
          <div
            data-in={node.id}
            data-type={def.input}
            className="absolute -left-2 top-[6px] flex h-4 w-4 items-center justify-center"
          >
            <div
              className={`h-2 w-2 border ${
                inActive
                  ? "border-white bg-white"
                  : "border-[#9a9a9a] bg-[#0a0a0a]"
              }`}
            />
          </div>
        )}
        {def.output && (
          <div
            data-out={node.id}
            data-type={def.output}
            className="absolute -right-2 top-[6px] flex h-4 w-4 cursor-crosshair items-center justify-center"
            onPointerDown={(e) => onPortDown(node.id, e)}
          >
            <div className="h-2 w-2 border border-[#9a9a9a] bg-[#9a9a9a] hover:border-white hover:bg-white" />
          </div>
        )}
      </div>

      <div className="pt-[2px]">
        {def.params.map((sp) => (
          <Row
            key={sp.key}
            spec={sp}
            value={node.params[sp.key] ?? sp.def}
            onChange={(v) => onParam(node.id, sp.key, v)}
          />
        ))}
      </div>
      <div style={{ height: 6 }} />
      {def.scope && <Scope id={node.id} running={running} />}
      <div
        className="flex items-center border-t border-[#171717] px-2 text-[9px] tracking-[0.1em] text-[#666]"
        style={{ height: FOOT }}
      >
        <div ref={status} className="truncate">
          —
        </div>
      </div>
    </div>
  );
}

export const NodeView = memo(NodeViewImpl);
