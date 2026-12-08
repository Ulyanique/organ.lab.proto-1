/**
 * Context menu model (LABS UI rule: strict minimalism, contextual actions,
 * identical on mouse, keyboard and touch).
 *
 * Items are plain data so they can be unit-tested without a DOM, and so the
 * same menu can be opened by right-click, by long press, by the keyboard
 * context-menu key or by an explicit "⋯" button.
 */

/**
 * Window event used by the canvas menu to ask the tool bar to run an action it
 * owns (file export/import, share link, presets, help). A DOM event keeps the
 * menu free of prop drilling while leaving one owner per action.
 */
export const TOOL_ACTION_EVENT = "organum:tool-action";

export interface MenuItem {
  /** Stable id, also used as `data-action` for tests. */
  id: string;
  label: string;
  /** Optional right-aligned hint, e.g. `Del` or `Ctrl+Z`. */
  hint?: string;
  /** Renders a separator *above* this item. */
  separatorBefore?: boolean;
  /** Visually de-emphasised (e.g. undo with an empty history) yet clickable? */
  disabled?: boolean;
  /** Destructive styling (delete). */
  danger?: boolean;
}

export type MenuTarget =
  | { kind: "node"; nodeId: string; title: string }
  | { kind: "edge"; edgeId: string }
  | { kind: "canvas" }
  /** A tool button: shows only the actions for that button. */
  | { kind: "tool"; tool: "patch" | "view" | "help" };

export interface MenuState {
  target: MenuTarget;
  /** `⋯` header menu: no subject was clicked, so only view/history actions. */
  viewOnly?: boolean;
  /** Viewport coordinates (clientX/clientY) of the anchor point. */
  x: number;
  y: number;
}

export interface MenuContext {
  canUndo: boolean;
  canRedo: boolean;
  /** True when the menu is opened from a compact header (`⋯`), not a target. */
  viewOnly?: boolean;
  /** The node target is a visual node (offers «Развернуть»). */
  visualNode?: boolean;
  /** Node types the canvas menu may add (toolbar palette, as data). */
  addable?: readonly { type: string; title: string }[];
  /**
   * Factory presets offered in the compact menu. On a narrow screen the
   * interchange bar is folded away, so the presets must be reachable here —
   * a menu entry that cannot be performed is worse than no entry.
   */
  presets?: readonly { id: string; title: string }[];
}

/**
 * Build the item list for a target. Kept pure and exhaustive so every menu
 * entry has a defined action in one place.
 */
export function buildMenu(target: MenuTarget, context: MenuContext): MenuItem[] {
  const historyAfter: MenuItem[] = [
    {
      id: "undo",
      label: "Отменить",
      hint: "Ctrl+Z",
      separatorBefore: true,
      disabled: !context.canUndo,
    },
    {
      id: "redo",
      label: "Повторить",
      hint: "Ctrl+Y",
      disabled: !context.canRedo,
    },
  ];

  // Compact screens have one `⋯` for everything that does not fit in the bar:
  // view, patch interchange, help and history. Nothing is hidden, only folded.
  if (context.viewOnly) {
    return [
      { id: "tool.inspect", label: "Параметры нод" },
      { id: "view.fit", label: "Вписать патч", hint: "F" },
      { id: "view.reset", label: "Сбросить вид" },
      { id: "view.zoom-in", label: "Увеличить", hint: "+" },
      { id: "view.zoom-out", label: "Уменьшить", hint: "−" },
      ...(context.presets ?? []).map((preset, index) => ({
        id: `preset.${preset.id}`,
        label: `Пресет: ${preset.title}`,
        separatorBefore: index === 0,
      })),
      {
        id: "tool.export",
        label: "Экспорт файла",
        separatorBefore: !context.presets?.length,
      },
      { id: "tool.import", label: "Импорт файла" },
      { id: "tool.share", label: "Поделиться ссылкой" },
      { id: "tool.help", label: "Справка", hint: "?", separatorBefore: true },
      ...historyAfter,
    ];
  }

  if (target.kind === "tool") {
    if (target.tool === "help") return [{ id: "tool.help", label: "Справка", hint: "?" }];
    if (target.tool === "view")
      return [
        { id: "view.fit", label: "Вписать патч", hint: "F" },
        { id: "view.reset", label: "Сбросить вид" },
        { id: "view.zoom-in", label: "Увеличить", hint: "+" },
        { id: "view.zoom-out", label: "Уменьшить", hint: "−" },
      ];
    return [
      ...(context.presets ?? []).map((preset, index) => ({
        id: `preset.${preset.id}`,
        label: `Пресет: ${preset.title}`,
        separatorBefore: index === 0,
      })),
      {
        id: "tool.export",
        label: "Экспорт файла",
        separatorBefore: !context.presets?.length,
      },
      { id: "tool.import", label: "Импорт файла" },
      { id: "tool.share", label: "Поделиться ссылкой" },
    ];
  }

  if (target.kind === "node") {
    return [
      { id: "node.inspect", label: "Параметры" },
      { id: "node.front", label: "На передний план" },
      { id: "node.fit", label: "Показать в центре" },
      ...(context.visualNode ? [{ id: "node.expand", label: "Развернуть" }] : []),
      { id: "node.duplicate", label: "Дублировать" },
      {
        id: "node.delete",
        label: "Удалить ноду",
        hint: "Del",
        separatorBefore: true,
        danger: true,
      },
      ...historyAfter,
    ];
  }

  if (target.kind === "edge") {
    return [
      { id: "edge.delete", label: "Удалить кабель", danger: true },
      ...historyAfter,
    ];
  }

  return [
    { id: "canvas.fit", label: "Вписать патч", hint: "F" },
    // Add-in-place: every addable type, created at the menu anchor.
    ...(context.addable ?? []).map((a, index) => ({
      id: `add.${a.type}`,
      label: `+ ${a.title}`,
      separatorBefore: index === 0,
    })),
    ...historyAfter,
  ];
}

/**
 * Keep a menu inside the viewport: given the anchor and the measured size,
 * return the top-left corner so the panel never leaves the screen.
 */
export function menuPosition(
  anchor: { x: number; y: number },
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  margin = 8,
): { x: number; y: number } {
  let x = anchor.x;
  let y = anchor.y;
  if (x + size.width + margin > viewport.width)
    x = Math.max(margin, viewport.width - size.width - margin);
  if (y + size.height + margin > viewport.height)
    y = Math.max(margin, viewport.height - size.height - margin);
  return { x, y };
}

/** Which item the keyboard cursor is on after a move; wraps around. */
export function stepIndex(current: number, delta: number, length: number): number {
  if (length === 0) return -1;
  if (current < 0) return delta > 0 ? 0 : length - 1;
  return (current + delta + length) % length;
}
