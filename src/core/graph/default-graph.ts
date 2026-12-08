import { edgeId } from "./graph-ops";
import { defaultParams } from "./params";
import type { GEdge, GNode, Graph, NodeType, Params } from "./types";

/**
 * The factory patch: a slow-breathing organ texture.
 * scale → chords/pedal/melody → three organs → delay → reverb →
 * spectrogram (visual tap) → output.
 */
export function defaultGraph(): Graph {
  const mk = (
    id: string,
    type: NodeType,
    x: number,
    y: number,
    over: Params = {},
  ): GNode => ({
    id,
    type,
    x,
    y,
    params: { ...defaultParams(type), ...over },
  });

  // Leave room for the full organ controls and its ports between rows.
  const W = 236;
  const nodes: GNode[] = [
    mk("scale", "scale", 0, 520),
    mk("chords", "chords", W, 0),
    mk("pedal", "pedal", W, 520),
    mk("melody", "melody", W, 1040),
    mk("doubler", "doubler", W * 2, 1040),
    mk("orgA", "organ", W * 3, 0, {
      reg: "diapason",
      attack: 2.5,
      release: 4.5,
      bright: 2000,
      trem: 0.15,
      chiff: 0.1,
      level: 0.7,
    }),
    mk("orgB", "organ", W * 3, 520, {
      reg: "bourdon",
      attack: 4,
      release: 6,
      bright: 900,
      trem: 0,
      chiff: 0,
      level: 0.85,
    }),
    mk("orgC", "organ", W * 3, 1040, {
      reg: "principal",
      attack: 0.5,
      release: 3.5,
      bright: 3600,
      trem: 0.35,
      chiff: 0.4,
      level: 0.5,
    }),
    mk("delay", "delay", W * 4, 520),
    // Decay 6 (not the 10 s default): the convolver is half the factory
    // patch's render cost (release 15 attribution) — 6 s is still a
    // cathedral, and the headroom is worth more than the extra tail.
    mk("reverb", "reverb", W * 5, 520, { decay: 6 }),
    mk("spec", "spectrogram", W * 6, 520),
    mk("out", "output", W * 7, 520),
  ];
  const e = (from: string, to: string): GEdge => ({ id: edgeId(from, to), from, to });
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
    e("reverb", "spec"),
    e("spec", "out"),
  ];
  return { nodes, edges };
}
