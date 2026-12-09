/**
 * Keyboard shortcut matching, following the shared LABS keymap
 * (`docs/labs/standards/keymap.json`):
 *
 * - `key` matches are checked before `code` (physical position);
 * - `code` matches require no Shift (Shift variants would be `shiftCode`);
 * - without `mod`, Ctrl/⌘ are forbidden; Alt is never used;
 * - events originating in form fields / contentEditable are ignored;
 * - auto-repeat is ignored, except for arrow-key node movement
 *   (local organ.lab domain extension, like mat.lab's in keymap.json).
 *
 * Shared ids used here: `app.help` (?), `app.close` (Escape),
 * `view.fit` (F / Home). Local domain: Space (transport),
 * Delete/Backspace (delete focused node), arrows (move focused node).
 */
export type Shortcut =
  | { id: "app.help" }
  | { id: "app.close" }
  | { id: "view.fit" }
  | { id: "transport.toggle" }
  | { id: "node.delete" }
  | { id: "node.move"; dx: number; dy: number }
  | { id: "edit.undo" }
  | { id: "edit.redo" };

export interface ShortcutEventLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  target?: EventTarget | null;
}

const EDITABLE_NODE_NAMES = new Set(["INPUT", "SELECT", "TEXTAREA"]);

/** True when the event target is a form field or contentEditable element. */
export function isEditableTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { nodeName?: unknown; isContentEditable?: unknown };
  if (typeof el.nodeName === "string" && EDITABLE_NODE_NAMES.has(el.nodeName))
    return true;
  return el.isContentEditable === true;
}

function isButtonTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== "object") return false;
  return (target as { nodeName?: unknown }).nodeName === "BUTTON";
}

const ARROW_DIRS: Record<string, { dx: number; dy: number }> = {
  ArrowLeft: { dx: -1, dy: 0 },
  ArrowRight: { dx: 1, dy: 0 },
  ArrowUp: { dx: 0, dy: -1 },
  ArrowDown: { dx: 0, dy: 1 },
};

/** Map a keyboard event to a shortcut, or `null` when it is not one. */
export function matchShortcut(e: ShortcutEventLike): Shortcut | null {
  if (isEditableTarget(e.target)) return null;
  if (e.altKey) return null; // Alt is unused in the LABS keymap.
  const mod = e.ctrlKey || e.metaKey;

  // `key` matches first (symbol already accounts for Shift/layout).
  if (!mod) {
    if (e.key === "?") return e.repeat ? null : { id: "app.help" };
    if (e.key === "Escape") return e.repeat ? null : { id: "app.close" };
    const arrow = ARROW_DIRS[e.key];
    if (arrow) return { id: "node.move", dx: arrow.dx, dy: arrow.dy }; // repeat allowed
    if (e.key === "Delete" || e.key === "Backspace") {
      return e.repeat ? null : { id: "node.delete" };
    }
  }
  // `mod` (Ctrl/⌘) actions from the shared keymap: undo/redo by physical code.
  if (mod) {
    if (e.repeat) return null;
    if (e.code === "KeyZ") return { id: e.shiftKey ? "edit.redo" : "edit.undo" };
    if (e.code === "KeyY" && !e.shiftKey) return { id: "edit.redo" };
    return null;
  }
  if (e.repeat || e.shiftKey) return null;

  // `code` matches: physical key, no Shift, no mod.
  if (e.code === "KeyF" || e.code === "Home") return { id: "view.fit" };
  if (e.code === "Space") {
    // Space activates focused buttons natively — never steal that.
    return isButtonTarget(e.target) ? null : { id: "transport.toggle" };
  }
  return null;
}
