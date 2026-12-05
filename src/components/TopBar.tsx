import { memo } from "react";
import { ADDABLE, NODE_DEFS } from "../core/graph/node-defs";
import type { NodeType } from "../core/graph/types";

interface Props {
  running: boolean;
  elapsedLabel: string;
  /** Graph differs from the loaded/imported baseline patch. */
  dirty: boolean;
  /** MIDI status label: `MIDI · 2`, `MIDI` or `—` when unsupported. */
  midi: string;
  /** True while an external key is held, or the last note name. */
  midiActive: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onToggle: () => void;
  onAdd: (type: NodeType) => void;
  onFit: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
  onUndo: () => void;
  onRedo: () => void;
}

/** Header: brand, transport, node palette, view/reset actions. */
export const TopBar = memo(function TopBar({
  running,
  elapsedLabel,
  dirty,
  midi,
  midiActive,
  canUndo,
  canRedo,
  onToggle,
  onAdd,
  onFit,
  onZoomIn,
  onZoomOut,
  onReset,
  onUndo,
  onRedo,
}: Props) {
  return (
    <header className="flex h-11 shrink-0 items-center gap-4 border-b border-[#1d1d1d] px-4">
      <div className="shrink-0 text-[11px] tracking-[0.35em] text-white">
        ORGANUM
        <span className="ml-3 text-[#8a8a8a]">∞</span>
      </div>
      <button
        onClick={onToggle}
        aria-pressed={running}
        className={`h-6 w-[88px] shrink-0 border text-[10px] tracking-[0.25em] transition-colors ${
          running
            ? "border-white bg-white text-black"
            : "border-[#6a6a6a] text-white hover:border-white"
        }`}
      >
        {running ? "СТОП" : "ПУСК"}
      </button>
      <div className="w-[62px] shrink-0 text-[10px] tabular-nums tracking-widest text-[#8a8a8a]">
        {elapsedLabel}
      </div>
      <span
        className={`shrink-0 text-[9px] tracking-[0.2em] ${
          midiActive ? "text-amber-300" : "text-[#8a8a8a]"
        }`}
        title={
          midi === "—"
            ? "Web MIDI не поддерживается этим браузером"
            : "Внешняя MIDI-клавиатура: играет через текущий граф"
        }
      >
        {midi}
      </span>
      {dirty && (
        <span
          className="flex shrink-0 items-center gap-1.5 text-[9px] tracking-[0.2em] text-amber-300"
          title="Граф изменён относительно загруженного патча"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-amber-300" aria-hidden />
          ИЗМЕНЕНО
        </span>
      )}
      <div className="h-4 w-px shrink-0 bg-[#222]" />
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        <span className="mr-2 shrink-0 text-[9px] tracking-[0.2em] text-[#8a8a8a]">
          НОДА
        </span>
        {ADDABLE.map((t) => (
          <button key={t} className="tbtn shrink-0" onClick={() => onAdd(t)}>
            + {NODE_DEFS[t].title}
          </button>
        ))}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          className="tbtn hidden sm:inline-block"
          onClick={onUndo}
          disabled={!canUndo}
          title="Отменить (Ctrl+Z)"
          aria-label="Отменить"
        >
          ↩
        </button>
        <button
          className="tbtn hidden sm:inline-block"
          onClick={onRedo}
          disabled={!canRedo}
          title="Повторить (Ctrl+Y)"
          aria-label="Повторить"
        >
          ↪
        </button>
        <button
          className="tbtn"
          onClick={onZoomOut}
          title="Уменьшить (−)"
          aria-label="Уменьшить"
        >
          −
        </button>
        <button
          className="tbtn"
          onClick={onZoomIn}
          title="Увеличить (+)"
          aria-label="Увеличить"
        >
          +
        </button>
        <button className="tbtn" onClick={onFit} title="Вписать граф (F)">
          ВПИСАТЬ
        </button>
        <button className="tbtn" onClick={onReset}>
          СБРОС
        </button>
      </div>
    </header>
  );
});
