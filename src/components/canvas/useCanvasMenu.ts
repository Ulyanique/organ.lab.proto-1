import {
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { ADDABLE, NODE_DEFS } from "../../core/graph/node-defs";
import type { GNode, Graph, NodeType } from "../../core/graph/types";
import type { View } from "../../core/graph/geometry";
import {
  TOOL_ACTION_EVENT,
  type MenuState,
  type MenuTarget,
} from "../../lib/context-menu";

interface Options {
  graphRef: RefObject<Graph>;
  setView: Dispatch<SetStateAction<View>>;
  fitToNodes: (nodes: readonly GNode[]) => void;
  zoomBy: (factor: number) => void;
  toWorld: (x: number, y: number) => { x: number; y: number };
  onBringToFront: (id: string) => void;
  onRemoveEdge: (id: string) => void;
  onDelete: (id: string) => void;
  onDuplicate?: (id: string) => void;
  onExpand?: (id: string) => void;
  onInspect?: (id: string) => void;
  onAddNode?: (type: NodeType, x: number, y: number) => void;
}

/** Context menu state, dispatch, and the canvas long-press timer. */
export function useCanvasMenu({
  graphRef,
  setView,
  fitToNodes,
  zoomBy,
  toWorld,
  onBringToFront,
  onRemoveEdge,
  onDelete,
  onDuplicate,
  onExpand,
  onInspect,
  onAddNode,
}: Options) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  /* ---------------- Context menu: mouse, touch and keyboard ---------------- */

  const openMenu = useCallback((target: MenuTarget, x: number, y: number) => {
    setMenu({ target, x, y });
  }, []);

  const closeMenu = useCallback(() => setMenu(null), []);

  /**
   * Long press = the touch equivalent of a right click. A timer starts on
   * pointerdown over a node or the canvas; moving more than a few pixels
   * (a real drag) cancels it.
   */
  const longPress = useRef<{ timer: number; x: number; y: number } | null>(null);
  const cancelLongPress = useCallback(() => {
    if (longPress.current) {
      window.clearTimeout(longPress.current.timer);
      longPress.current = null;
    }
  }, []);
  const startLongPress = useCallback(
    (target: MenuTarget, x: number, y: number) => {
      cancelLongPress();
      const timer = window.setTimeout(() => {
        longPress.current = null;
        openMenu(target, x, y);
      }, 550);
      longPress.current = { timer, x, y };
    },
    [cancelLongPress, openMenu],
  );

  const nodeMenuTarget = useCallback(
    (id: string): MenuTarget => {
      const node = graphRef.current.nodes.find((n) => n.id === id);
      return { kind: "node", nodeId: id, title: node ? NODE_DEFS[node.type].title : "" };
    },
    [graphRef],
  );

  /* Menu actions map to the same operations the keyboard and toolbar use. */
  const runMenu = useCallback(
    (action: string) => {
      const target = menu?.target;
      setMenu(null);
      if (!target) return;
      const nodeId = target.kind === "node" ? target.nodeId : null;
      switch (action) {
        case "node.inspect":
          if (nodeId) onInspect?.(nodeId);
          break;
        case "node.front":
          if (nodeId) onBringToFront(nodeId);
          break;
        case "node.fit": {
          const node = graphRef.current.nodes.find((n) => n.id === nodeId);
          if (node) fitToNodes([node]);
          break;
        }
        case "node.duplicate":
          if (nodeId) onDuplicate?.(nodeId);
          break;
        case "node.expand":
          if (nodeId) onExpand?.(nodeId);
          break;
        case "node.delete":
        case "edge.delete":
          if (nodeId) onDelete(nodeId);
          else if (target.kind === "edge") onRemoveEdge(target.edgeId);
          break;
        case "tool.inspect":
        case "tool.export":
        case "tool.import":
        case "tool.share":
        case "tool.help":
          // The tool bar owns these; it listens for the event.
          window.dispatchEvent(new CustomEvent(TOOL_ACTION_EVENT, { detail: action }));
          break;
        case "canvas.fit":
        case "view.fit":
          fitToNodes(graphRef.current.nodes);
          break;
        case "view.reset":
          setView({ x: 40, y: 40, k: 1 });
          break;
        case "view.zoom-in":
          zoomBy(1.2);
          break;
        case "view.zoom-out":
          zoomBy(1 / 1.2);
          break;
        default:
          if (action.startsWith("add.")) {
            // Add-in-place from the canvas menu: create at the anchor.
            const type = action.slice(4) as NodeType;
            if ((ADDABLE as readonly string[]).includes(type)) {
              const world = toWorld(menu?.x ?? 0, menu?.y ?? 0);
              onAddNode?.(type, world.x, world.y);
            }
          }
          // Tool-owned actions (file export/import, share, help, presets) are
          // performed by the bar that owns them; unknown ids are ignored there.
          else if (action.startsWith("tool.") || action.startsWith("preset.")) {
            window.dispatchEvent(new CustomEvent(TOOL_ACTION_EVENT, { detail: action }));
          }
          break;
      }
    },
    [
      menu,
      onBringToFront,
      onDelete,
      onDuplicate,
      onExpand,
      onInspect,
      onAddNode,
      toWorld,
      onRemoveEdge,
      fitToNodes,
      zoomBy,
      graphRef,
      setView,
    ],
  );

  const openAnchored = useCallback(
    (state: Omit<MenuState, "x" | "y">, anchor: HTMLElement) => {
      const r = anchor.getBoundingClientRect();
      setMenu({ ...state, x: r.right - 8, y: r.bottom + 4 });
    },
    [],
  );

  const openViewMenu = useCallback(
    (anchor: HTMLElement) => {
      openAnchored({ target: { kind: "canvas" }, viewOnly: true }, anchor);
    },
    [openAnchored],
  );

  const openToolMenu = useCallback(
    (tool: "patch" | "view" | "help", anchor: HTMLElement) => {
      openAnchored({ target: { kind: "tool", tool } }, anchor);
    },
    [openAnchored],
  );

  return {
    menu,
    openMenu,
    closeMenu,
    longPress,
    cancelLongPress,
    startLongPress,
    nodeMenuTarget,
    runMenu,
    openViewMenu,
    openToolMenu,
  };
}
