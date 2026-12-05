import { useRef, useState } from "react";
import { parsePatchText, patchFileName, patchShareUrl } from "@/core/graph/patch-codec";
import { PRESETS } from "@/core/graph/presets";
import type { Graph } from "@/core/graph/types";
import { downloadTextFile } from "@/lib/download";
import { serializeGraph } from "@/core/graph/persistence";

interface ToolbarProps {
  /** Current graph, for export/share. */
  graph: Graph;
  /** Replace the whole graph (preset, import, share link). */
  onReplace: (graph: Graph) => void;
  onHelp: () => void;
  onResetView: () => void;
  /** Called after a successful file export (baseline for the dirty flag). */
  onExported?: () => void;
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
  onResetView,
  onExported,
}: ToolbarProps) {
  const fileRef = useRef<HTMLInputElement>(null);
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
        show("error", "Файл не является патчем Organum");
        return;
      }
      onReplace(imported);
      show("ok", `Импортирован патч из файла ${file.name}`);
    } catch {
      show("error", "Не удалось прочитать файл");
    }
  };

  const btn =
    "rounded-md border border-stone-700 bg-stone-800/80 px-3 py-1.5 text-xs font-medium text-stone-200 transition-colors hover:border-amber-400/60 hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-amber-300";

  return (
    <div className="pointer-events-auto flex flex-col items-end gap-2">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <label className="flex items-center gap-1.5 text-[11px] text-stone-400">
          Пресет
          <select
            aria-label="Фабричный пресет"
            className="rounded-md border border-stone-700 bg-stone-800/80 px-2 py-1.5 text-xs text-stone-200 focus-visible:outline-2 focus-visible:outline-amber-300"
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
        <button type="button" className={btn} onClick={handleExport}>
          Экспорт файла
        </button>
        <button type="button" className={btn} onClick={() => fileRef.current?.click()}>
          Импорт файла
        </button>
        <button type="button" className={btn} onClick={() => void handleShare()}>
          Поделиться ссылкой
        </button>
        <button
          type="button"
          className={btn}
          onClick={onResetView}
          title="Сбросить вид канваса (Shift+F)"
        >
          Вид
        </button>
        <button
          type="button"
          className={btn}
          onClick={onHelp}
          title="Справка по горячим клавишам (?)"
        >
          ?
        </button>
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
      </div>
      {notice && (
        <div
          role="status"
          className={`rounded-md border px-3 py-1.5 text-xs ${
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
