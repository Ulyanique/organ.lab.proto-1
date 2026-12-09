import { useEffect, useRef, useState } from "react";
import { parsePatchText, patchFileName, patchShareUrl } from "@/core/graph/patch-codec";
import { PRESETS } from "@/core/graph/presets";
import type { Graph } from "@/core/graph/types";
import { downloadTextFile } from "@/lib/download";
import { serializeGraph } from "@/core/graph/persistence";
import { useLongPress } from "@/hooks/useLongPress";
import { TOOL_ACTION_EVENT } from "@/lib/context-menu";

interface ToolbarProps {
  /** Current graph, for export/share. */
  graph: Graph;
  /** Replace the whole graph (preset, import, share link). */
  onReplace: (graph: Graph) => void;
  onHelp: () => void;
  onInspect?: (trigger?: HTMLElement) => void;
  onResetView: () => void;
  /** Called after a successful file export (baseline for the dirty flag). */
  onExported?: () => void;
  /** Opens the menu of a bar button, anchored in the top bar. */
  onMenu?: (tool: "patch" | "view" | "help", anchor: HTMLElement) => void;
}

type Notice = { kind: "ok" | "error"; text: string } | null;

/**
 * Patch interchange bar: factory presets, file export/import, share link.
 * Parsing/serialisation lives in core; this component only orchestrates
 * browser APIs (file picker, clipboard, download) and reports status.
 */
export function Toolbar({
  graph,
  onReplace,
  onHelp,
  onInspect,
  onResetView,
  onExported,
  onMenu,
}: ToolbarProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const hold = useLongPress();
  const [notice, setNotice] = useState<Notice>(null);

  const show = (kind: "ok" | "error", text: string) => {
    setNotice({ kind, text });
  };

  const handlePreset = (presetId: string) => {
    const preset = PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    onReplace(preset.build());
    show("ok", `Пресет «${preset.title}» загружен`);
  };

  const handleExport = () => {
    downloadTextFile(patchFileName(), serializeGraph(graph));
    onExported?.();
    show("ok", "Патч сохранён в файл");
  };

  const handleShare = async () => {
    try {
      const url = patchShareUrl(graph, window.location.href);
      await navigator.clipboard.writeText(url);
      show("ok", "Ссылка на патч скопирована в буфер обмена");
    } catch {
      show("error", "Не удалось скопировать ссылку");
    }
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const imported = parsePatchText(text);
      if (!imported) {
        show("error", "Файл повреждён или его версия не поддерживается");
        return;
      }
      onReplace(imported);
      show("ok", `Импортирован патч из файла ${file.name}`);
    } catch {
      show("error", "Не удалось прочитать файл");
    }
  };

  // Strict, square, monochrome: same visual language as the top bar. On a
  // coarse pointer (touch) the controls grow to a 44 px target.
  const btn =
    "border border-[#333] px-3 py-1.5 text-[11px] tracking-[0.04em] text-stone-300 transition-colors hover:border-[#777] hover:text-white focus-visible:outline-2 focus-visible:outline-amber-300 pointer-coarse:min-h-11 pointer-coarse:min-w-11";

  /** Menu actions are the same functions the buttons call. */
  useEffect(() => {
    const onToolAction = (e: Event) => {
      const action = (e as CustomEvent<string>).detail;
      switch (action) {
        case "tool.inspect":
          onInspect?.();
          break;
        case "tool.export":
          handleExport();
          break;
        case "tool.import":
          fileRef.current?.click();
          break;
        case "tool.share":
          void handleShare();
          break;
        case "tool.help":
          onHelp();
          break;
        default:
          // `preset.<id>` from the compact `⋯` menu.
          if (action?.startsWith("preset.")) handlePreset(action.slice("preset.".length));
          break;
      }
    };
    window.addEventListener(TOOL_ACTION_EVENT, onToolAction);
    return () => window.removeEventListener(TOOL_ACTION_EVENT, onToolAction);
  });

  /** Right click, long press or `⋯`: the same menu as the context one. */
  const bindMenu = (tool: "patch" | "view" | "help") => ({
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault();
      e.stopPropagation();
      onMenu?.(tool, e.currentTarget);
    },
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (!onMenu) return;
      const el = e.currentTarget;
      hold.start(e, () => onMenu(tool, el));
    },
    onClickCapture: hold.onClickCapture,
  });

  return (
    <div className="pointer-events-auto flex flex-col items-end gap-2">
      <div className="hidden flex-wrap items-center justify-end gap-2 sm:flex">
        <label className="flex items-center gap-1.5 text-[11px] text-stone-400">
          Пресет
          <select
            aria-label="Фабричный пресет"
            className="h-[30px] border border-[#333] bg-[#0d0d0d] px-2 text-[11px] text-stone-200 focus-visible:outline-2 focus-visible:outline-amber-300 pointer-coarse:h-11 pointer-coarse:min-w-11"
            value=""
            onChange={(e) => handlePreset(e.target.value)}
          >
            <option value="" disabled>
              Выберите…
            </option>
            {PRESETS.map((p) => (
              <option key={p.id} value={p.id} title={p.description}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={btn}
          onClick={(e) => onInspect?.(e.currentTarget)}
        >
          Параметры нод
        </button>
        <button
          type="button"
          className={btn}
          onClick={handleExport}
          {...bindMenu("patch")}
        >
          Экспорт файла
        </button>
        <button
          type="button"
          className={btn}
          onClick={() => fileRef.current?.click()}
          {...bindMenu("patch")}
        >
          Импорт файла
        </button>
        <button
          type="button"
          className={btn}
          onClick={() => void handleShare()}
          {...bindMenu("patch")}
        >
          Поделиться ссылкой
        </button>
        <button
          type="button"
          className={btn}
          onClick={onResetView}
          title="Сбросить вид канваса (Shift+F)"
          {...bindMenu("view")}
        >
          Вид
        </button>
        <button
          type="button"
          className={btn}
          onClick={onHelp}
          title="Справка по горячим клавишам (?)"
          {...bindMenu("help")}
        >
          ?
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        aria-label="Файл патча для импорта"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleImportFile(file);
          e.target.value = "";
        }}
      />
      {notice && (
        <div
          role="status"
          className={`border px-3 py-1.5 text-[11px] ${
            notice.kind === "ok"
              ? "border-emerald-500/40 bg-emerald-950/60 text-emerald-200"
              : "border-red-500/40 bg-red-950/60 text-red-200"
          }`}
        >
          {notice.text}
        </div>
      )}
    </div>
  );
}
