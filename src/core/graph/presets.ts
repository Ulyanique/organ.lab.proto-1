import { defaultGraph } from "./default-graph";
import { edgeId } from "./graph-ops";
import { defaultParams } from "./params";
import type { GEdge, GNode, Graph, NodeType, Params } from "./types";

/**
 * Factory presets: named starting patches selectable from the toolbar.
 * Each preset is a pure builder returning a fresh graph (callers may
 * mutate their copy freely — builders never share node objects).
 */
export interface Preset {
  id: string;
  title: string;
  description: string;
  build(): Graph;
}

function mk(id: string, type: NodeType, x: number, y: number, over: Params = {}): GNode {
  return { id, type, x, y, params: { ...defaultParams(type), ...over } };
}

function edges(pairs: [string, string][]): GEdge[] {
  return pairs.map(([from, to]) => ({ id: edgeId(from, to), from, to }));
}

/** «Тембровый этюд» — showcases the ФИЛЬТР node in the organ chain. */
function timbrePreset(): Graph {
  const W = 236;
  const nodes: GNode[] = [
    mk("scale", "scale", 0, 260, { root: "2", mode: "dorian", drift: 0.2 }),
    mk("chords", "chords", W, 0, {
      voicing: "fifths",
      length: 10,
      octave: 1,
      level: 0.6,
    }),
    mk("melody", "melody", W, 520, { pace: 3.5, range: 10, octave: 2, level: 0.55 }),
    mk("orgA", "organ", W * 2, 0, {
      reg: "principal",
      attack: 1.2,
      bright: 3200,
      level: 0.65,
    }),
    mk("orgB", "organ", W * 2, 520, {
      reg: "bourdon",
      attack: 3,
      bright: 800,
      level: 0.8,
    }),
    mk("filter", "filter", W * 3, 120, { cutoff: 1400, q: 2, sweep: 1.6, rate: 0.08 }),
    mk("delay", "delay", W * 4, 120, { time: 0.7, feedback: 0.35, mix: 0.22 }),
    mk("reverb", "reverb", W * 5, 120, { decay: 8, mix: 0.45 }),
    mk("out", "output", W * 6, 120, { volume: 0.75 }),
  ];
  return {
    nodes,
    edges: edges([
      ["scale", "chords"],
      ["scale", "melody"],
      ["chords", "orgA"],
      ["melody", "orgB"],
      ["orgA", "filter"],
      ["orgB", "filter"],
      ["filter", "delay"],
      ["delay", "reverb"],
      ["reverb", "out"],
    ]),
  };
}

/** «Один голос» — minimal drone patch: the gentlest possible start. */
function minimalPreset(): Graph {
  const W = 236;
  const nodes: GNode[] = [
    mk("scale", "scale", 0, 120, { root: "0", mode: "phrygian", drift: 0 }),
    mk("pedal", "pedal", W, 120, { tone: "root", follow: 0, length: 30, level: 0.7 }),
    mk("org", "organ", W * 2, 120, {
      reg: "bourdon",
      attack: 5,
      release: 7,
      bright: 700,
      trem: 0.1,
      level: 0.8,
    }),
    mk("out", "output", W * 3, 120, { volume: 0.7 }),
  ];
  return {
    nodes,
    edges: edges([
      ["scale", "pedal"],
      ["pedal", "org"],
      ["org", "out"],
    ]),
  };
}

export const PRESETS: Preset[] = [
  {
    id: "factory",
    title: "Дыхание органа",
    description: "Исходный патч: аккорды, мелодия и педаль в три органа",
    build: () => defaultGraph(),
  },
  {
    id: "timbre",
    title: "Тембровый этюд",
    description: "Органы через фильтр с медленной развёрткой тембра",
    build: timbrePreset,
  },
  {
    id: "minimal",
    title: "Один голос",
    description: "Минимальный дрон: гамма, педаль, бурдонистый орган",
    build: minimalPreset,
  },
];

export function getPreset(id: string): Preset {
  return (
    PRESETS.find((p) => p.id === id) ??
    PRESETS[0] ?? { id: "factory", title: "", description: "", build: defaultGraph }
  );
}
