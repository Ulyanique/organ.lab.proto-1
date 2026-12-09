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
  /** Opens the overflow menu (compact screens). */
  onMore: (anchor: HTMLElement) => void;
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
  onMore,
}: Props) {
  return (
    <header className="flex h-11 shrink-0 items-center gap-3 border-b border-[#1d1d1d] px-3 pointer-coarse:h-12 pointer-coarse:gap-2 sm:gap-4 sm:px-4">
      <div className="flex shrink-0 items-baseline gap-3">
        <span className="hidden text-[11px] tracking-[0.35em] text-white sm:inline">
          ORGANUM
        </span>
        <span
          className="text-[15px] leading-none text-white sm:hidden"
          aria-label="ORGANUM"
        >
          ∞
        </span>
        <span className="hidden text-[11px] text-[#8a8a8a] sm:inline" aria-hidden>
          ∞
        </span>
      </div>
      <button
        onClick={onToggle}
        aria-pressed={running}
        className={`h-6 w-[88px] shrink-0 border text-[10px] tracking-[0.25em] transition-colors pointer-coarse:h-11 ${
          running
            ? "border-white bg-white text-black"
            : "border-[#6a6a6a] text-white hover:border-white"
        }`}
      >
        {running ? "СТОП" : "ПУСК"}
      </button>
      <div className="hidden w-[62px] shrink-0 text-[10px] tabular-nums tracking-widest text-[#8a8a8a] sm:block">
        {elapsedLabel}
      </div>
      <span
        className={`hidden shrink-0 text-[9px] tracking-[0.2em] md:inline-block ${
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
        <span className="mr-2 hidden shrink-0 text-[9px] tracking-[0.2em] text-[#8a8a8a] lg:inline">
          НОДА
        </span>
        {ADDABLE.map((t) => (
          <button
            key={t}
            data-palette-add={t}
            className="tbtn shrink-0 pointer-coarse:h-11"
            onClick={() => onAdd(t)}
          >
            + {NODE_DEFS[t].title}
          </button>
        ))}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          className="tbtn hidden lg:inline-block"
          onClick={onUndo}
          disabled={!canUndo}
          title="Отменить (Ctrl+Z)"
          aria-label="Отменить"
        >
          ↩
        </button>
        <button
          className="tbtn hidden lg:inline-block"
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
        <button
          className="tbtn hidden lg:inline-block"
          onClick={onFit}
          title="Вписать граф (F)"
        >
          ВПИСАТЬ
        </button>
        <button className="tbtn hidden lg:inline-block" onClick={onReset}>
          СБРОС
        </button>
        <button
          className="tbtn lg:hidden"
          onClick={(e) => onMore(e.currentTarget)}
          title="Ещё"
          aria-label="Ещё"
          aria-haspopup="menu"
        >
          ⋯
        </button>
      </div>
    </header>
  );
});
