import { memo, useEffect, useRef } from "react";
import { engine } from "../../audio/engine";
import { NODE_DEFS } from "../../core/graph/node-defs";
import { FOOT, HEAD, NODE_W, VISUAL_H } from "../../core/graph/layout";
import type { GNode, ParamValue, PortType } from "../../core/graph/types";
import { ParamRow } from "./ParamRow";
import { Scope } from "./Scope";
import { VisualCanvas } from "./VisualCanvas";

interface Props {
  node: GNode;
  wireType: PortType | null;
  running: boolean;
  /** Keyboard focus (Delete/arrows act on the focused node). */
  focused: boolean;
  /** Touch equivalent of a right click: fires after a long press. */
  onLongPress?: (x: number, y: number) => void;
  /** Explicit "⋯" affordance so the menu is reachable without gestures. */
  onOpenMenu?: (x: number, y: number) => void;
  /** Expand a visual node into the large overlay view. */
  onExpand?: (id: string) => void;
  onHeaderDown: (id: string, e: React.PointerEvent) => void;
  onPortDown: (id: string, e: React.PointerEvent) => void;
  onParam: (id: string, key: string, v: ParamValue) => void;
  /** MIDI-learn (release 23): param key → CC for this node. */
  midiCcs?: Readonly<Record<string, number>>;
  /** Param key currently armed for learning on this node, if any. */
  learnParam?: string | null;
  onMidiToggle?: (id: string, key: string) => void;
  onMidiClear?: (id: string, key: string) => void;
  onDelete: (id: string) => void;
  onFocusNode: (id: string) => void;
  onBlurNode: () => void;
}

/**
 * A single patch node: header with ports, parameter rows, optional scope,
 * and a live status line fed directly from the engine (no re-renders —
 * the status text is written to the DOM node by ref).
 */
export const NodeView = memo(function NodeView({
  node,
  wireType,
  running,
  focused,
  onLongPress,
  onOpenMenu,
  onExpand,
  onHeaderDown,
  onPortDown,
  onParam,
  midiCcs,
  learnParam = null,
  onMidiToggle,
  onMidiClear,
  onDelete,
  onFocusNode,
  onBlurNode,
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
      className={`absolute border bg-[#0a0a0a] ${
        focused
          ? "z-10 border-amber-300 outline-2 outline-amber-300 outline-offset-1"
          : "border-[#3d3d3d]"
      }`}
      style={{ left: node.x, top: node.y, width: NODE_W }}
      tabIndex={0}
      role="group"
      aria-label={def.title}
      data-node-id={node.id}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        // Touch/pen: hold to open the node menu. A mouse does not need this
        // (right click and the Focus key already work), and a press that
        // turns into a drag must not open it, so both paths are cancelled.
        if (e.pointerType === "mouse") return;
        const { clientX, clientY } = e;
        const cancel = () => {
          window.clearTimeout(timer);
          window.removeEventListener("pointerup", cancel);
          window.removeEventListener("pointercancel", cancel);
          window.removeEventListener("pointermove", cancel);
        };
        const timer = window.setTimeout(() => {
          cancel();
          onLongPress?.(clientX, clientY);
        }, 550);
        window.addEventListener("pointerup", cancel);
        window.addEventListener("pointercancel", cancel);
        window.addEventListener("pointermove", (ev) => {
          if (Math.abs(ev.clientX - clientX) > 6 || Math.abs(ev.clientY - clientY) > 6) {
            cancel();
          }
        });
      }}
      onContextMenu={(e) => {
        // Long press on Android/Chrome fires a native context menu; the
        // canvas replaces it with ours.
        e.preventDefault();
      }}
      onFocus={() => onFocusNode(node.id)}
      onBlur={(e) => {
        // Only clear focus when it leaves the node entirely (not into a control).
        if (!e.currentTarget.contains(e.relatedTarget)) onBlurNode();
      }}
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
        {def.visual && (
          <button
            className="flex h-6 w-6 shrink-0 items-center justify-center text-[11px] leading-none text-[#9a9a9a] hover:text-white"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onExpand?.(node.id)}
            title="Развернуть"
            aria-label={`Развернуть: ${def.title}`}
          >
            ⤢
          </button>
        )}
        <button
          className="flex h-6 w-6 shrink-0 items-center justify-center text-[11px] leading-none text-[#9a9a9a] hover:text-white"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            onOpenMenu?.(r.right, r.bottom + 4);
          }}
          title="Действия"
          aria-label={`Действия: ${def.title}`}
        >
          ⋯
        </button>
        <button
          // 24×24 target (Lighthouse `target-size`): the glyph stays 16 px,
          // the touch area around it is larger.
          className="-my-0.5 flex h-6 w-6 shrink-0 items-center justify-center text-[11px] leading-none text-[#9a9a9a] hover:text-white"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => onDelete(node.id)}
          title="Удалить"
          aria-label={`Удалить: ${def.title}`}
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
                inActive ? "border-white bg-white" : "border-[#9a9a9a] bg-[#0a0a0a]"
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
          <ParamRow
            key={sp.key}
            spec={sp}
            value={node.params[sp.key] ?? sp.def}
            onChange={(v) => onParam(node.id, sp.key, v)}
            midiCc={midiCcs?.[sp.key] ?? null}
            learning={learnParam === sp.key}
            onMidiToggle={onMidiToggle ? () => onMidiToggle(node.id, sp.key) : undefined}
            onMidiClear={onMidiClear ? () => onMidiClear(node.id, sp.key) : undefined}
          />
        ))}
      </div>
      <div style={{ height: 6 }} />
      {def.scope && <Scope id={node.id} running={running} />}
      {def.visual && (
        <div
          className="px-2"
          style={{ height: VISUAL_H }}
          onDoubleClick={() => onExpand?.(node.id)}
        >
          <VisualCanvas
            id={node.id}
            kind={def.visual}
            running={running}
            gain={Number(node.params.gain ?? 1)}
          />
        </div>
      )}
      <div
        className="flex items-center border-t border-[#171717] px-2 text-[9px] tracking-[0.1em] text-[#9a9a9a]"
        style={{ height: FOOT }}
      >
        <div ref={status} className="truncate">
          —
        </div>
      </div>
    </div>
  );
});
