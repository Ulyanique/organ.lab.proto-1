import { useEffect, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { Graph } from "../../core/graph/types";
import type { MenuTarget } from "../../lib/context-menu";
import { matchShortcut } from "../../lib/keyboard";

/** Arrow-key step for the focused node; Shift = fine step. */
const MOVE_STEP = 10;
const MOVE_STEP_FINE = 1;

interface Options {
  graphRef: RefObject<Graph>;
  focusedRef: RefObject<string | null>;
  setFocusedId: Dispatch<SetStateAction<string | null>>;
  onDelete: (id: string) => void;
  onMoveNode: (id: string, x: number, y: number) => void;
  openMenu: (target: MenuTarget, x: number, y: number) => void;
  nodeMenuTarget: (id: string) => MenuTarget;
}

export function useCanvasKeyboard({
  graphRef,
  focusedRef,
  setFocusedId,
  onDelete,
  onMoveNode,
  openMenu,
  nodeMenuTarget,
}: Options) {
  /* Node-level shortcuts: Delete removes the focused node, arrows move it. */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
        const id = focusedRef.current;
        if (id) {
          const el = [...document.querySelectorAll<HTMLElement>("[data-node-id]")].find(
            (node) => node.dataset.nodeId === id,
          );
          const r = el?.getBoundingClientRect();
          e.preventDefault();
          openMenu(nodeMenuTarget(id), r ? r.left + 24 : 40, r ? r.top + 16 : 40);
        }
        return;
      }
      const shortcut = matchShortcut(e);
      if (!shortcut || (shortcut.id !== "node.delete" && shortcut.id !== "node.move"))
        return;
      const id = focusedRef.current;
      if (!id) return;
      const node = graphRef.current.nodes.find((n) => n.id === id);
      if (!node) {
        setFocusedId(null); // stale focus (node removed elsewhere)
        return;
      }
      e.preventDefault();
      if (shortcut.id === "node.delete") {
        setFocusedId(null);
        onDelete(id);
      } else {
        const step = e.shiftKey ? MOVE_STEP_FINE : MOVE_STEP;
        onMoveNode(id, node.x + shortcut.dx * step, node.y + shortcut.dy * step);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    onDelete,
    onMoveNode,
    openMenu,
    nodeMenuTarget,
    graphRef,
    focusedRef,
    setFocusedId,
  ]);
}
