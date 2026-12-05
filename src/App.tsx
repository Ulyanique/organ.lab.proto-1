import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { engine } from "./audio/engine";
import { NodeView } from "./components/NodeView";
import {
  ADDABLE,
  GEdge,
  GNode,
  Graph,
  NODE_DEFS,
  ParamValue,
  PortType,
  defaultGraph,
  defaultParams,
  newId,
} from "./graph/defs";
import { NODE_W, inPos, nodeHeight, outPos } from "./graph/layout";

const STORE_KEY = "organum.graph.v2";

function loadGraph(): Graph {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const g = JSON.parse(raw) as Graph;
      if (
        Array.isArray(g.nodes) &&
        Array.isArray(g.edges) &&
        g.nodes.every((n) => NODE_DEFS[n.type])
      ) {
        // добавим недостающие параметры
        g.nodes = g.nodes.map((n) => ({
          ...n,
          params: { ...defaultParams(n.type), ...n.params },
        }));
        return g;
      }
    }
  } catch {
    /* ignore */
  }
  return defaultGraph();
}

interface View {
  x: number;
  y: number;
  k: number;
}

type Interaction =
  | { kind: "node"; id: string; sx: number; sy: number; ox: number; oy: number }
  | { kind: "pan"; sx: number; sy: number; ox: number; oy: number }
  | { kind: "wire"; from: string; type: PortType }
  | null;

interface Wire {
  type: PortType;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const fmtClock = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return [h, m, ss].map((v) => String(v).padStart(2, "0")).join(":");
};

function curve(x1: number, y1: number, x2: number, y2: number) {
  const dx = Math.max(40, Math.abs(x2 - x1) * 0.5);
  return `M${x1} ${y1} C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`;
}

export default function App() {
  const [graph, setGraph] = useState<Graph>(loadGraph);
  const [view, setView] = useState<View>({ x: 40, y: 40, k: 1 });
  const [running, setRunning] = useState(false);
  const [wire, setWire] = useState<Wire | null>(null);
  const [elapsed, setElapsed] = useState(0);

  const canvasRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const inter = useRef<Interaction>(null);

  /* ---------- синхронизация с аудио + сохранение ---------- */
  useEffect(() => {
    engine.sync(graph.nodes, graph.edges);
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(graph));
    } catch {
      /* ignore */
    }
  }, [graph]);

  /* ---------- вписать в экран ---------- */
  const fit = useCallback((nodes: GNode[]) => {
    const el = canvasRef.current;
    if (!el || nodes.length === 0) return;
    const r = el.getBoundingClientRect();
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const n of nodes) {
      x0 = Math.min(x0, n.x);
      y0 = Math.min(y0, n.y);
      x1 = Math.max(x1, n.x + NODE_W);
      y1 = Math.max(y1, n.y + nodeHeight(n));
    }
    const pad = 48;
    const k = Math.min(1, (r.width - pad * 2) / (x1 - x0), (r.height - pad * 2) / (y1 - y0));
    setView({
      k,
      x: (r.width - (x1 - x0) * k) / 2 - x0 * k,
      y: (r.height - (y1 - y0) * k) / 2 - y0 * k,
    });
  }, []);

  useLayoutEffect(() => {
    fit(graphRef.current.nodes);
  }, [fit]);

  /* ---------- указатель ---------- */
  const toWorld = (cx: number, cy: number) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (cx - r.left - v.x) / v.k, y: (cy - r.top - v.y) / v.k };
  };

  const reaches = (edges: GEdge[], from: string, target: string): boolean => {
    const seen = new Set<string>();
    const stack = [from];
    while (stack.length) {
      const c = stack.pop()!;
      if (c === target) return true;
      if (seen.has(c)) continue;
      seen.add(c);
      for (const e of edges) if (e.from === c) stack.push(e.to);
    }
    return false;
  };

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const it = inter.current;
      if (!it) return;
      if (it.kind === "node") {
        const k = viewRef.current.k;
        const x = it.ox + (e.clientX - it.sx) / k;
        const y = it.oy + (e.clientY - it.sy) / k;
        setGraph((g) => ({
          ...g,
          nodes: g.nodes.map((n) => (n.id === it.id ? { ...n, x, y } : n)),
        }));
      } else if (it.kind === "pan") {
        setView((v) => ({
          ...v,
          x: it.ox + e.clientX - it.sx,
          y: it.oy + e.clientY - it.sy,
        }));
      } else {
        const p = toWorld(e.clientX, e.clientY);
        setWire((w) => (w ? { ...w, x2: p.x, y2: p.y } : w));
      }
    };
    const up = (e: PointerEvent) => {
      const it = inter.current;
      inter.current = null;
      if (!it) return;
      if (it.kind === "wire") {
        const el = document
          .elementFromPoint(e.clientX, e.clientY)
          ?.closest("[data-in]") as HTMLElement | null;
        if (el && el.dataset.type === it.type) {
          const to = el.dataset.in!;
          setGraph((g) => {
            if (to === it.from) return g;
            if (g.edges.some((x) => x.from === it.from && x.to === to)) return g;
            if (reaches(g.edges, to, it.from)) return g;
            let edges = g.edges;
            if (it.type === "scale") edges = edges.filter((x) => x.to !== to);
            return {
              ...g,
              edges: [...edges, { id: `${it.from}>${to}`, from: it.from, to }],
            };
          });
        }
        setWire(null);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onHeaderDown = useCallback((id: string, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const n = graphRef.current.nodes.find((x) => x.id === id);
    if (!n) return;
    inter.current = {
      kind: "node",
      id,
      sx: e.clientX,
      sy: e.clientY,
      ox: n.x,
      oy: n.y,
    };
    // поднять ноду наверх
    setGraph((g) => {
      const i = g.nodes.findIndex((x) => x.id === id);
      if (i === g.nodes.length - 1) return g;
      const nodes = [...g.nodes];
      const [m] = nodes.splice(i, 1);
      nodes.push(m);
      return { ...g, nodes };
    });
  }, []);

  const onPortDown = useCallback((id: string, e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const n = graphRef.current.nodes.find((x) => x.id === id);
    if (!n) return;
    const def = NODE_DEFS[n.type];
    if (!def.output) return;
    const o = outPos(n);
    const p = toWorld(e.clientX, e.clientY);
    inter.current = { kind: "wire", from: id, type: def.output };
    setWire({ type: def.output, x1: o.x, y1: o.y, x2: p.x, y2: p.y });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onParam = useCallback((id: string, key: string, v: ParamValue) => {
    setGraph((g) => ({
      ...g,
      nodes: g.nodes.map((n) =>
        n.id === id ? { ...n, params: { ...n.params, [key]: v } } : n
      ),
    }));
  }, []);

  const onDelete = useCallback((id: string) => {
    setGraph((g) => ({
      nodes: g.nodes.filter((n) => n.id !== id),
      edges: g.edges.filter((e) => e.from !== id && e.to !== id),
    }));
  }, []);

  const onCanvasDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    inter.current = {
      kind: "pan",
      sx: e.clientX,
      sy: e.clientY,
      ox: view.x,
      oy: view.y,
    };
  };

  const onWheel = (e: React.WheelEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    const k = Math.max(0.3, Math.min(1.6, v.k * Math.exp(-e.deltaY * 0.0012)));
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    setView({
      k,
      x: mx - ((mx - v.x) / v.k) * k,
      y: my - ((my - v.y) / v.k) * k,
    });
  };

  /* ---------- добавление / сброс ---------- */
  const addNode = (type: GNode["type"]) => {
    const el = canvasRef.current!;
    const r = el.getBoundingClientRect();
    const v = viewRef.current;
    const jitter = (graphRef.current.nodes.length % 6) * 18;
    const node: GNode = {
      id: newId(),
      type,
      x: (r.width / 2 - v.x) / v.k - NODE_W / 2 + jitter,
      y: (r.height / 2 - v.y) / v.k - 80 + jitter,
      params: defaultParams(type),
    };
    setGraph((g) => ({ ...g, nodes: [...g.nodes, node] }));
  };

  const reset = () => {
    const g = defaultGraph();
    setGraph(g);
    requestAnimationFrame(() => fit(g.nodes));
  };

  const removeEdge = (id: string) =>
    setGraph((g) => ({ ...g, edges: g.edges.filter((e) => e.id !== id) }));

  /* ---------- воспроизведение ---------- */
  const toggle = useCallback(async () => {
    if (engine.running) {
      engine.stop();
      setRunning(false);
    } else {
      try {
        await engine.start();
        setRunning(true);
        setElapsed(0);
      } catch (err) {
        console.error(err);
      }
    }
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.code === "Space" && !["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(t.tagName)) {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [toggle]);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [running]);

  /* ---------- рендер ---------- */
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const cables = graph.edges
    .map((e) => {
      const a = nodeMap.get(e.from);
      const b = nodeMap.get(e.to);
      if (!a || !b) return null;
      const o = outPos(a);
      const i = inPos(b);
      return {
        id: e.id,
        d: curve(o.x, o.y, i.x, i.y),
        type: NODE_DEFS[a.type].output as PortType,
      };
    })
    .filter(Boolean) as { id: string; d: string; type: PortType }[];

  const cableStyle: Record<PortType, { stroke: string; w: number; dash?: string }> = {
    audio: { stroke: "#f2f2f2", w: 1.4 },
    note: { stroke: "#9c9c9c", w: 1 },
    scale: { stroke: "#6a6a6a", w: 1, dash: "2 4" },
  };

  return (
    <div className="flex h-full flex-col bg-[#050505] text-[#cfcfcf]">
      {/* верхняя панель */}
      <header className="flex h-11 shrink-0 items-center gap-4 border-b border-[#1d1d1d] px-4">
        <div className="shrink-0 text-[11px] tracking-[0.35em] text-white">
          ORGANUM
          <span className="ml-3 text-[#5a5a5a]">∞</span>
        </div>
        <button
          onClick={toggle}
          className={`h-6 w-[88px] shrink-0 border text-[10px] tracking-[0.25em] transition-colors ${
            running
              ? "border-white bg-white text-black"
              : "border-[#6a6a6a] text-white hover:border-white"
          }`}
        >
          {running ? "СТОП" : "ПУСК"}
        </button>
        <div className="w-[62px] shrink-0 text-[10px] tabular-nums tracking-widest text-[#6a6a6a]">
          {fmtClock(elapsed)}
        </div>
        <div className="h-4 w-px shrink-0 bg-[#222]" />
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          <span className="mr-2 shrink-0 text-[9px] tracking-[0.2em] text-[#4a4a4a]">
            НОДА
          </span>
          {ADDABLE.map((t) => (
            <button key={t} className="tbtn shrink-0" onClick={() => addNode(t)}>
              + {NODE_DEFS[t].title}
            </button>
          ))}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button className="tbtn" onClick={() => fit(graph.nodes)}>
            ВПИСАТЬ
          </button>
          <button className="tbtn" onClick={reset}>
            СБРОС
          </button>
        </div>
      </header>

      {/* холст */}
      <div
        ref={canvasRef}
        className="relative min-h-0 flex-1 cursor-default overflow-hidden"
        style={{
          backgroundImage: "radial-gradient(#1f1f1f 1px, transparent 1px)",
          backgroundSize: `${28 * view.k}px ${28 * view.k}px`,
          backgroundPosition: `${view.x}px ${view.y}px`,
        }}
        onPointerDown={onCanvasDown}
        onWheel={onWheel}
      >
        <div
          className="absolute left-0 top-0"
          style={{
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`,
            transformOrigin: "0 0",
          }}
          onPointerDown={(e) => {
            // клики по нодам не должны панорамировать холст
            if (e.target !== e.currentTarget) e.stopPropagation();
          }}
        >
          <svg
            className="pointer-events-none absolute left-0 top-0 overflow-visible"
            width={1}
            height={1}
          >
            {cables.map((c) => {
              const st = cableStyle[c.type];
              return (
                <g key={c.id}>
                  <path
                    className="cable-hit"
                    d={c.d}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => removeEdge(c.id)}
                  />
                  <path
                    className="cable-vis"
                    d={c.d}
                    fill="none"
                    stroke={st.stroke}
                    strokeWidth={st.w}
                    strokeDasharray={st.dash}
                    style={{ pointerEvents: "none" }}
                  />
                </g>
              );
            })}
            {wire && (
              <path
                d={curve(wire.x1, wire.y1, wire.x2, wire.y2)}
                fill="none"
                stroke="#fff"
                strokeWidth={1}
                strokeDasharray="4 3"
              />
            )}
          </svg>

          {graph.nodes.map((n) => (
            <NodeView
              key={n.id}
              node={n}
              wireType={wire ? wire.type : null}
              running={running}
              onHeaderDown={onHeaderDown}
              onPortDown={onPortDown}
              onParam={onParam}
              onDelete={onDelete}
            />
          ))}
        </div>
      </div>

      {/* нижняя панель */}
      <footer className="flex h-7 shrink-0 items-center gap-6 border-t border-[#1d1d1d] px-4 text-[9px] tracking-[0.16em] text-[#5a5a5a]">
        <Legend dash={undefined} color="#f2f2f2" w={1.6} label="ЗВУК" />
        <Legend dash={undefined} color="#9c9c9c" w={1} label="НОТЫ" />
        <Legend dash="2 3" color="#7a7a7a" w={1} label="ГАММА" />
        <span className="ml-auto hidden truncate md:block">
          ВЫХОД → ВХОД: ПЕРЕТАЩИТЬ · КАБЕЛЬ: КЛИК — УДАЛИТЬ · КОЛЕСО: МАСШТАБ · ПРОБЕЛ: ПУСК/СТОП
        </span>
      </footer>
    </div>
  );
}

function Legend({
  color,
  w,
  dash,
  label,
}: {
  color: string;
  w: number;
  dash?: string;
  label: string;
}) {
  return (
    <span className="flex items-center gap-2">
      <svg width="22" height="6">
        <line
          x1="0"
          y1="3"
          x2="22"
          y2="3"
          stroke={color}
          strokeWidth={w}
          strokeDasharray={dash}
        />
      </svg>
      {label}
    </span>
  );
}
