export type PortType = "scale" | "note" | "audio";

export type NodeType =
  | "scale"
  | "chords"
  | "melody"
  | "pedal"
  | "doubler"
  | "organ"
  | "filter"
  | "delay"
  | "reverb"
  | "output";

export type ParamValue = number | string;
export type Params = Record<string, ParamValue>;

export interface GNode {
  id: string;
  type: NodeType;
  x: number;
  y: number;
  params: Params;
}

export interface GEdge {
  id: string;
  from: string;
  to: string;
}

export interface Graph {
  nodes: GNode[];
  edges: GEdge[];
}

export interface RangeSpec {
  key: string;
  label: string;
  kind: "range";
  min: number;
  max: number;
  step: number;
  def: number;
  unit?: string;
  log?: boolean;
}

export interface SelectSpec {
  key: string;
  label: string;
  kind: "select";
  options: { value: string; label: string }[];
  def: string;
}

export type ParamSpec = RangeSpec | SelectSpec;

export interface NodeDef {
  type: NodeType;
  title: string;
  input: PortType | null;
  output: PortType | null;
  params: ParamSpec[];
  scope?: boolean;
}

const r = (
  key: string,
  label: string,
  min: number,
  max: number,
  step: number,
  def: number,
  unit?: string,
  log?: boolean
): RangeSpec => ({ key, label, kind: "range", min, max, step, def, unit, log });

const s = (
  key: string,
  label: string,
  options: [string, string][],
  def: string
): SelectSpec => ({
  key,
  label,
  kind: "select",
  options: options.map(([value, label]) => ({ value, label })),
  def,
});

export const PITCHES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

export const SCALES: Record<string, { label: string; iv: number[] }> = {
  phrygian: { label: "ФРИГИЙСКИЙ", iv: [0, 1, 3, 5, 7, 8, 10] },
  aeolian: { label: "ЭОЛИЙСКИЙ", iv: [0, 2, 3, 5, 7, 8, 10] },
  dorian: { label: "ДОРИЙСКИЙ", iv: [0, 2, 3, 5, 7, 9, 10] },
  locrian: { label: "ЛОКРИЙСКИЙ", iv: [0, 1, 3, 5, 6, 8, 10] },
  harmonic: { label: "ГАРМ. МИНОР", iv: [0, 2, 3, 5, 7, 8, 11] },
  dominant: { label: "ФРИГ. ДОМИНАНТА", iv: [0, 1, 4, 5, 7, 8, 10] },
  double: { label: "ДВОЙНОЙ ГАРМ.", iv: [0, 1, 4, 5, 7, 8, 11] },
};

export const NODE_DEFS: Record<NodeType, NodeDef> = {
  scale: {
    type: "scale",
    title: "ГАММА",
    input: null,
    output: "scale",
    params: [
      s(
        "root",
        "ТОНИКА",
        PITCHES.map((p, i) => [String(i), p] as [string, string]),
        "2"
      ),
      s(
        "mode",
        "ЛАД",
        Object.entries(SCALES).map(([k, v]) => [k, v.label] as [string, string]),
        "phrygian"
      ),
      r("drift", "ДРЕЙФ", 0, 1, 0.05, 0.35),
    ],
  },
  chords: {
    type: "chords",
    title: "АККОРДЫ",
    input: "scale",
    output: "note",
    params: [
      r("length", "ДЛИНА", 4, 40, 1, 14, "с"),
      s(
        "voicing",
        "ГОЛОС",
        [
          ["fifths", "КВИНТЫ"],
          ["triads", "ТРЕЗВУЧИЯ"],
          ["sevenths", "СЕПТАККОРДЫ"],
          ["ninths", "НОНЫ"],
          ["sus", "САС"],
        ],
        "triads"
      ),
      r("octave", "ОКТАВА", 0, 3, 1, 1),
      r("spread", "РАЗНОС", 0, 4, 0.1, 0.9, "с"),
      r("level", "ГРОМК.", 0.1, 1, 0.05, 0.65),
    ],
  },
  melody: {
    type: "melody",
    title: "МЕЛОДИЯ",
    input: "scale",
    output: "note",
    params: [
      r("pace", "ТЕМП", 1, 14, 0.5, 5, "с"),
      r("rest", "ПАУЗЫ", 0, 0.9, 0.05, 0.3),
      r("range", "ШИРИНА", 3, 14, 1, 8),
      r("octave", "ОКТАВА", 0, 4, 1, 2),
      r("hold", "ЛЕГАТО", 0.6, 3, 0.1, 1.5),
      r("level", "ГРОМК.", 0.1, 1, 0.05, 0.6),
    ],
  },
  pedal: {
    type: "pedal",
    title: "ПЕДАЛЬ",
    input: "scale",
    output: "note",
    params: [
      r("length", "ДЛИНА", 8, 60, 1, 26, "с"),
      s(
        "tone",
        "СТУПЕНЬ",
        [
          ["root", "ТОНИКА"],
          ["fifth", "КВИНТА"],
          ["both", "ТОНИКА+КВИНТА"],
        ],
        "both"
      ),
      r("follow", "СЛЕД.", 0, 1, 0.05, 0.35),
      r("level", "ГРОМК.", 0.1, 1, 0.05, 0.7),
    ],
  },
  doubler: {
    type: "doubler",
    title: "ДУБЛЁР",
    input: "note",
    output: "note",
    params: [
      r("interval", "ИНТЕРВАЛ", -24, 24, 1, -12, "пт"),
      r("chance", "ШАНС", 0, 1, 0.05, 0.8),
      r("lag", "ЗАДЕРЖ.", 0, 6, 0.1, 1.5, "с"),
      r("level", "ГРОМК.", 0.1, 1, 0.05, 0.6),
    ],
  },
  organ: {
    type: "organ",
    title: "ОРГАН",
    input: "note",
    output: "audio",
    params: [
      s(
        "reg",
        "РЕГИСТР",
        [
          ["principal", "ПРИНЦИПАЛ"],
          ["diapason", "ДИАПАЗОН"],
          ["bourdon", "БУРДОН"],
          ["flute", "ФЛЕЙТА"],
          ["reed", "ТРУБА"],
          ["plenum", "ПЛЕНУМ"],
        ],
        "diapason"
      ),
      r("attack", "АТАКА", 0.02, 6, 0.02, 2.5, "с"),
      r("release", "СПАД", 0.2, 10, 0.1, 4, "с"),
      r("bright", "ТЕМБР", 300, 9000, 10, 2200, "Гц", true),
      r("trem", "ТРЕМОЛО", 0, 1, 0.05, 0.15),
      r("chiff", "ДЫХАНИЕ", 0, 1, 0.05, 0.15),
      r("level", "УРОВЕНЬ", 0, 1, 0.05, 0.7),
    ],
  },
  filter: {
    type: "filter",
    title: "ФИЛЬТР",
    input: "audio",
    output: "audio",
    params: [
      r("cutoff", "СРЕЗ", 80, 12000, 10, 1800, "Гц", true),
      r("q", "РЕЗОН.", 0.1, 12, 0.1, 1.2),
      r("sweep", "РАЗМАХ", 0, 4, 0.1, 1.2, "окт"),
      r("rate", "СКОРОСТЬ", 0.01, 0.5, 0.01, 0.05, "Гц"),
    ],
  },
  delay: {
    type: "delay",
    title: "ЭХО",
    input: "audio",
    output: "audio",
    params: [
      r("time", "ВРЕМЯ", 0.1, 2, 0.01, 0.9, "с"),
      r("feedback", "ПОВТОР", 0, 0.9, 0.01, 0.45),
      r("tone", "ТЕМБР", 300, 6000, 10, 1400, "Гц", true),
      r("mix", "МИКС", 0, 1, 0.01, 0.28),
    ],
  },
  reverb: {
    type: "reverb",
    title: "РЕВЕРБ",
    input: "audio",
    output: "audio",
    params: [
      r("decay", "ЗАТУХ.", 1, 16, 0.5, 10, "с"),
      r("damp", "ДЕМПФ.", 0, 1, 0.05, 0.6),
      r("mix", "МИКС", 0, 1, 0.01, 0.5),
    ],
  },
  output: {
    type: "output",
    title: "ВЫХОД",
    input: "audio",
    output: null,
    scope: true,
    params: [r("volume", "ГРОМК.", 0, 1, 0.01, 0.7)],
  },
};

export const ADDABLE: NodeType[] = [
  "scale",
  "chords",
  "melody",
  "pedal",
  "doubler",
  "organ",
  "filter",
  "delay",
  "reverb",
  "output",
];

export function defaultParams(type: NodeType): Params {
  const p: Params = {};
  for (const sp of NODE_DEFS[type].params) p[sp.key] = sp.def;
  return p;
}

export function formatValue(sp: RangeSpec, v: number): string {
  let t: string;
  if (sp.step >= 1) t = String(Math.round(v));
  else if (sp.step >= 0.1) t = v.toFixed(1);
  else t = v.toFixed(2);
  if (sp.unit === "Гц" && v >= 1000) return (v / 1000).toFixed(1) + "кГц";
  return t + (sp.unit ?? "");
}

/* ---------- стартовый патч ---------- */

let uid = 0;
export const newId = () => `n${Date.now().toString(36)}${(uid++).toString(36)}`;

export function defaultGraph(): Graph {
  const mk = (
    id: string,
    type: NodeType,
    x: number,
    y: number,
    over: Params = {}
  ): GNode => ({ id, type, x, y, params: { ...defaultParams(type), ...over } });

  const W = 236;
  const nodes: GNode[] = [
    mk("scale", "scale", 0, 230),
    mk("chords", "chords", W, 0),
    mk("pedal", "pedal", W, 230),
    mk("melody", "melody", W, 440),
    mk("doubler", "doubler", W * 2, 440),
    mk("orgA", "organ", W * 3, 0, {
      reg: "diapason",
      attack: 2.5,
      release: 4.5,
      bright: 2000,
      trem: 0.15,
      chiff: 0.1,
      level: 0.7,
    }),
    mk("orgB", "organ", W * 3, 230, {
      reg: "bourdon",
      attack: 4,
      release: 6,
      bright: 900,
      trem: 0,
      chiff: 0,
      level: 0.85,
    }),
    mk("orgC", "organ", W * 3, 460, {
      reg: "principal",
      attack: 0.5,
      release: 3.5,
      bright: 3600,
      trem: 0.35,
      chiff: 0.4,
      level: 0.5,
    }),
    mk("delay", "delay", W * 4, 230),
    mk("reverb", "reverb", W * 5, 230),
    mk("out", "output", W * 6, 230),
  ];
  const e = (from: string, to: string): GEdge => ({ id: `${from}>${to}`, from, to });
  const edges: GEdge[] = [
    e("scale", "chords"),
    e("scale", "pedal"),
    e("scale", "melody"),
    e("chords", "orgA"),
    e("pedal", "orgB"),
    e("melody", "doubler"),
    e("melody", "orgC"),
    e("doubler", "orgC"),
    e("orgA", "delay"),
    e("orgB", "delay"),
    e("orgC", "delay"),
    e("delay", "reverb"),
    e("reverb", "out"),
  ];
  return { nodes, edges };
}
