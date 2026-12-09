import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  menuPosition,
  stepIndex,
  type MenuItem,
  type MenuState,
} from "../lib/context-menu";

interface Props {
  state: MenuState;
  items: MenuItem[];
  onSelect: (id: string) => void;
  onClose: () => void;
}

/**
 * Strict, minimal context menu. Same interaction on every device:
 * mouse (right click), touch (long press — opened by the canvas), keyboard
 * (Menu/context key, or the `⋯` button on nodes). Arrow keys move a cursor,
 * Enter activates, Escape closes; the panel is measured and kept inside the
 * viewport so it stays usable on a phone in landscape.
 */
export function ContextMenu({ state, items, onSelect, onClose }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: state.x, y: state.y });
  const [cursor, setCursor] = useState(-1);

  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPos(
      menuPosition(
        { x: state.x, y: state.y },
        { width: rect.width, height: rect.height },
        { width: window.innerWidth, height: window.innerHeight },
      ),
    );
  }, [state.x, state.y, items.length]);

  useEffect(() => {
    panel.current?.focus();
  }, []);

  // Escape and Tab must close the menu even when focus has left the panel.
  // A touch long press moves focus to body when the finger lifts, so a
  // panel-only handler left the menu unclosable from the keyboard.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Tab") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const enabled = items.filter((item) => !item.disabled);
  const move = (delta: number) => {
    setCursor((current) => {
      const next = stepIndex(current, delta, enabled.length);
      const target = enabled[next];
      return target ? items.indexOf(target) : -1;
    });
  };

  return (
    <div
      className="fixed inset-0 z-50"
      // A separate layer swallows the next click so the menu closes without
      // also triggering a canvas action underneath.
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div
        ref={panel}
        role="menu"
        aria-label="Действия"
        tabIndex={-1}
        className="absolute min-w-[196px] border border-[#333] bg-[#0d0d0d] py-1 text-[11px] tracking-[0.02em] text-stone-200 shadow-[0_8px_24px_rgba(0,0,0,0.8)] outline-none [&_button]:h-auto pointer-coarse:[&_button]:min-h-[44px]"
        // A long menu (the compact `⋯`) must stay reachable in landscape:
        // it scrolls inside the viewport instead of running off the screen.
        style={{
          left: pos.x,
          top: pos.y,
          maxHeight: "calc(100dvh - 16px)",
          overflowY: "auto",
          overscrollBehavior: "contain",
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            move(1);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            move(-1);
          } else if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            const action = items[cursor];
            if (action && !action.disabled) onSelect(action.id);
          }
        }}
      >
        {items.map((item, index) => (
          <div key={item.id}>
            {item.separatorBefore && index > 0 && (
              <div className="my-1 h-px bg-[#242424]" />
            )}
            <button
              type="button"
              role="menuitem"
              data-action={item.id}
              disabled={item.disabled}
              aria-disabled={item.disabled || undefined}
              className={`flex h-7 w-full items-center gap-4 px-3 text-left transition-colors ${
                item.danger ? "text-[#e0857a]" : ""
              } ${
                index === cursor
                  ? "bg-white text-black"
                  : "hover:bg-[#1c1c1c] hover:text-white"
              } ${item.disabled ? "cursor-default opacity-35 hover:bg-transparent hover:text-inherit" : ""}`}
              onPointerEnter={() => setCursor(index)}
              onClick={() => onSelect(item.id)}
            >
              <span className="flex-1 truncate">{item.label}</span>
              {item.hint && (
                <span
                  className={`hidden text-[9px] tracking-[0.14em] pointer-fine:inline ${
                    index === cursor ? "text-black/60" : "text-[#8a8a8a]"
                  }`}
                >
                  {item.hint}
                </span>
              )}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
