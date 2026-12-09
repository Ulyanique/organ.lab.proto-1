import type { GNode, Params } from "../../core/graph/types";
import type { EnginePort, RuntimeNode } from "../types";

/** Numeric parameter access for runtime nodes. */
export function num(params: Params, key: string): number {
  return Number(params[key]);
}

/**
 * Base class for runtime nodes. Owns the engine port and graph node,
 * exposes the (non-null) audio context, and provides a safe `dispose`.
 */
export abstract class BaseRuntimeNode implements RuntimeNode {
  audioIn?: AudioNode;
  audioOut?: AudioNode;
  node: GNode;
  protected eng: EnginePort;

  constructor(eng: EnginePort, node: GNode) {
    this.eng = eng;
    this.node = node;
  }

  protected get ctx(): AudioContext {
    const ctx = this.eng.ctx;
    if (!ctx) throw new Error("AudioContext is not available");
    return ctx;
  }

  abstract update(params: Params): void;

  dispose(): void {
    try {
      this.audioOut?.disconnect();
      this.audioIn?.disconnect();
    } catch {
      /* already disconnected */
    }
  }
}
