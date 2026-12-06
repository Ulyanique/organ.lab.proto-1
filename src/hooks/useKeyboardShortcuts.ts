import { useEffect, useLayoutEffect, useRef } from "react";
import { matchShortcut } from "../lib/keyboard";

export interface KeyboardShortcutHandlers {
  /** `?` — toggle the help overlay. */
  onHelp: () => void;
  /** Escape — close the help overlay. */
  onClose: () => void;
  /** F / Home — fit the graph into the viewport. */
  onFit: () => void;
  /** Space — start/stop the engine. */
  onToggleTransport: () => void;
  /** Ctrl+Z — undo the last edit (keymap `edit.undo`). */
  onUndo: () => void;
  /** Ctrl+Y / Ctrl+Shift+Z — redo (`edit.redo`). */
  onRedo: () => void;
}

/**
 * App-level keyboard shortcuts (LABS keymap: `app.help`, `app.close`,
 * `view.fit`, plus the local transport toggle). Node-level shortcuts
 * (Delete/arrows) live in `Canvas`, which owns node focus.
 * Handlers are read through a ref, so the listener subscribes once.
 */
export function useKeyboardShortcuts(handlers: KeyboardShortcutHandlers): void {
  const ref = useRef(handlers);
  useLayoutEffect(() => {
    ref.current = handlers;
  }, [handlers]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const shortcut = matchShortcut(e);
      if (!shortcut) return;
      const h = ref.current;
      switch (shortcut.id) {
        case "app.help":
          e.preventDefault();
          h.onHelp();
          break;
        case "app.close":
          h.onClose();
          break;
        case "view.fit":
          e.preventDefault();
          h.onFit();
          break;
        case "transport.toggle":
          e.preventDefault();
          h.onToggleTransport();
          break;
        case "edit.undo":
          e.preventDefault();
          h.onUndo();
          break;
        case "edit.redo":
          e.preventDefault();
          h.onRedo();
          break;
        default:
          break; // node.delete / node.move are handled by Canvas
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
