import type { GNode } from "../../core/graph/types";
import type { EnginePort, RuntimeNode } from "../types";
import { ChordsRuntimeNode } from "./chords-node";
import { DelayRuntimeNode } from "./delay-node";
import { DoublerRuntimeNode } from "./doubler-node";
import { FilterRuntimeNode } from "./filter-node";
import { MelodyRuntimeNode } from "./melody-node";
import { OrganRuntimeNode } from "./organ-node";
import { OutputRuntimeNode } from "./output-node";
import { PedalRuntimeNode } from "./pedal-node";
import { ReverbRuntimeNode } from "./reverb-node";
import { ScaleRuntimeNode } from "./scale-node";
import { VisualRuntimeNode } from "./visual-node";

function assertNever(value: never): never {
  throw new Error(`Unknown node type: ${String(value)}`);
}

/** Create the runtime node matching `node.type`. Exhaustive by construction. */
export function createRuntimeNode(eng: EnginePort, node: GNode): RuntimeNode {
  switch (node.type) {
    case "scale":
      return new ScaleRuntimeNode(eng, node);
    case "chords":
      return new ChordsRuntimeNode(eng, node);
    case "melody":
      return new MelodyRuntimeNode(eng, node);
    case "pedal":
      return new PedalRuntimeNode(eng, node);
    case "doubler":
      return new DoublerRuntimeNode(eng, node);
    case "organ":
      return new OrganRuntimeNode(eng, node);
    case "filter":
      return new FilterRuntimeNode(eng, node);
    case "delay":
      return new DelayRuntimeNode(eng, node);
    case "reverb":
      return new ReverbRuntimeNode(eng, node);
    case "spectrum":
    case "spectrogram":
    case "wave":
    case "level":
    case "phase":
      return new VisualRuntimeNode(eng, node);
    case "output":
      return new OutputRuntimeNode(eng, node);
    default:
      return assertNever(node.type);
  }
}
