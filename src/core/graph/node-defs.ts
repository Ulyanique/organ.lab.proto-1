import { PITCHES, SCALES } from "../music/theory";
import type { NodeDef, NodeType, RangeSpec, SelectSpec } from "./types";

/**
 * Static catalogue of node types: titles, ports and parameter specs.
 * This is the single source of truth shared by the UI, the audio runtime
 * and persistence validation. Behaviour data only — no logic.
 */

const r = (
  key: string,
  label: string,
  min: number,
  max: number,
  step: number,
  def: number,
  unit?: string,
  log?: boolean,
): RangeSpec => ({ key, label, kind: "range", min, max, step, def, unit, log });

const s = (
  key: string,
  label: string,
  options: [string, string][],
  def: string,
): SelectSpec => ({
  key,
  label,
  kind: "select",
  options: options.map(([value, label]) => ({ value, label })),
  def,
});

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
        "2",
      ),
      s(
        "mode",
        "ЛАД",
        Object.entries(SCALES).map(([k, v]) => [k, v.label] as [string, string]),
        "phrygian",
      ),
      r("drift", "ДРЕЙФ", 0, 1, 0.05, 0.35),
      r("arc", "ДУГА", 0, 1, 0.05, 0.5),
      r("movement", "ДВИЖЕНИЕ", 0, 1, 0.05, 0.7),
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
        "triads",
      ),
      r("octave", "ОКТАВА", 0, 3, 1, 1),
      r("spread", "РАЗНОС", 0, 4, 0.1, 0.9, "с"),
      r("form", "ФОРМА", 0, 1, 0.05, 0.6),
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
      r("motif", "МОТИВ", 0, 1, 0.05, 0.6),
      r("rhythm", "РИТМ", 0, 1, 0.05, 0.65),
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
        "both",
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
          ["mixture", "МИКСТУРА"],
          ["tutti", "ТУТТИ"],
        ],
        "diapason",
      ),
      r("attack", "АТАКА", 0.02, 6, 0.02, 2.5, "с"),
      r("release", "СПАД", 0.2, 10, 0.1, 4, "с"),
      r("bright", "ТЕМБР", 300, 9000, 10, 2200, "Гц", true),
      r("trem", "ТРЕМОЛО", 0, 1, 0.05, 0.15),
      r("chiff", "ДЫХАНИЕ", 0, 1, 0.05, 0.15),
      r("body", "КОРПУС", 0, 1, 0.05, 0.5),
      r("wind", "ВЕТЕР", 0, 1, 0.05, 0.2),
      r("chorus", "ХОР", 0, 1, 0.05, 0.3),
      r("width", "ШИРИНА", 0, 1, 0.05, 0.6),
      r("rotor", "ЛЕСЛИ", 0, 1, 0.05, 0.25),
      r("room", "ЗАЛ", 0, 1, 0.05, 0.35),
      r("pedal", "ПЕДАЛЬ", 0, 1, 0.05, 0.35),
      r("tilt", "НАКЛОН", -1, 1, 0.05, 0),
      r("level", "УРОВЕНЬ", 0, 1, 0.05, 0.7),
      s(
        "quality",
        "КАЧЕСТВО",
        [
          ["auto", "АВТО"],
          ["eco", "ЭКОНОМ"],
          ["std", "БАЛАНС"],
          ["max", "МАКС"],
        ],
        "std",
      ),
      r("voices", "ГОЛОСА", 4, 36, 1, 30),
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
      s(
        "mode",
        "РЕЖИМ",
        [
          ["conv", "КОНВОЛЮЦИЯ"],
          ["algo", "ЛЁГКИЙ ЗАЛ"],
        ],
        "conv",
      ),
      r("decay", "ЗАТУХ.", 1, 16, 0.5, 10, "с"),
      r("damp", "ДЕМПФ.", 0, 1, 0.05, 0.6),
      r("mix", "МИКС", 0, 1, 0.01, 0.5),
    ],
  },
  spectrum: {
    type: "spectrum",
    title: "СПЕКТР",
    input: "audio",
    output: "audio",
    visual: "spectrum",
    params: [r("smoothing", "СГЛАЖ.", 0, 0.95, 0.05, 0.75)],
  },
  spectrogram: {
    type: "spectrogram",
    title: "СПЕКТРОГРАММА",
    input: "audio",
    output: "audio",
    visual: "spectrogram",
    params: [r("gain", "ЯРКОСТЬ", 0.5, 3, 0.1, 1.4)],
  },
  wave: {
    type: "wave",
    title: "ВОЛНА",
    input: "audio",
    output: "audio",
    visual: "wave",
    params: [r("gain", "УСИЛ.", 0.5, 4, 0.25, 1)],
  },
  level: {
    type: "level",
    title: "УРОВЕНЬ",
    input: "audio",
    output: "audio",
    visual: "level",
    params: [r("gain", "УСИЛ.", 0.5, 4, 0.25, 1)],
  },
  phase: {
    type: "phase",
    title: "ФАЗА",
    input: "audio",
    output: "audio",
    visual: "phase",
    params: [r("gain", "УСИЛ.", 0.5, 4, 0.25, 1)],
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

/** Node types the user can add from the toolbar, in display order. */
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
  "spectrum",
  "spectrogram",
  "wave",
  "level",
  "phase",
  "output",
];
