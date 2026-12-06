/**
 * Core graph model: nodes, edges, parameters.
 * Pure data — no React, no audio, no DOM. See `graph-ops.ts` for the
 * immutable operations and `persistence.ts` for (de)serialisation.
 */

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
  | "spectrum"
  | "spectrogram"
  | "wave"
  | "level"
  | "phase"
  | "output";

/** Purely visual node kinds (analyser taps; the signal passes through). */
export type VisualKind = "spectrum" | "spectrogram" | "wave" | "level" | "phase";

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
  /** Visual nodes render a live analyser canvas and can expand large. */
  visual?: VisualKind;
}
