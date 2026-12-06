import { useEffect } from "react";
import { NODE_DEFS } from "../core/graph/node-defs";
import type { GNode } from "../core/graph/types";
import { VisualCanvas } from "./node/VisualCanvas";

interface Props {
  /** The visual node to show large; null = closed. */
  node: GNode | null;
  running: boolean;
  onClose: () => void;
}

/**
 * Expanded view of a visual node (СПЕКТР / СПЕКТРОГРАММА / ВОЛНА):
 * the same analyser canvas, most of the screen. Closes on Escape, on a
 * backdrop click, or on the × button; the node keeps playing underneath.
 */
export function VisualOverlay({ node, running, onClose }: Props) {
  useEffect(() => {
    if (!node) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [node, onClose]);

  if (!node) return null;
  const def = NODE_DEFS[node.type];
  if (!def.visual) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={def.title}
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-6xl flex-col border border-[#3d3d3d] bg-[#0a0a0a]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-[#222] px-3 py-2">
          <span className="flex-1 truncate text-[11px] tracking-[0.22em] text-[#e6e6e6]">
            {def.title}
          </span>
          <button
            type="button"
            className="flex h-8 w-8 shrink-0 items-center justify-center text-sm leading-none text-[#9a9a9a] hover:text-white pointer-coarse:h-11 pointer-coarse:w-11"
            onClick={onClose}
            title="Закрыть (Esc)"
            aria-label={`Закрыть: ${def.title}`}
          >
            ×
          </button>
        </div>
        <div className="min-h-0 flex-1 p-3">
          <VisualCanvas
            id={node.id}
            kind={def.visual}
            running={running}
            gain={Number(node.params.gain ?? 1)}
            large
          />
        </div>
      </div>
    </div>
  );
}
