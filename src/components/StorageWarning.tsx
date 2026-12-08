import type { GraphStorageStatus } from "../core/graph/persistence";

/** Recovery actions are explicit: opening the app never overwrites protected data. */
export function StorageWarning({
  status,
  onBackup,
  onReplace,
  onRetry,
}: {
  status: GraphStorageStatus;
  onBackup: () => void;
  onReplace: () => void;
  onRetry: () => void;
}) {
  if (status === "ready") return null;
  const protectedData = status === "protected";
  return (
    <div
      role="alert"
      className="flex shrink-0 flex-wrap items-center gap-2 border-b border-amber-900 bg-[#20190f] px-4 py-2 text-xs text-amber-100"
    >
      <span className="min-w-0 flex-1">
        {protectedData
          ? "Автосохранение отключено: сохранённый патч повреждён, содержит неизвестные данные или имеет неподдерживаемую версию. Скачайте исходные данные перед заменой."
          : "Автосохранение недоступно. Экспортируйте текущий патч в файл."}
      </span>
      {protectedData ? (
        <>
          <button className="tbtn" onClick={onBackup}>
            Скачать исходник
          </button>
          <button className="tbtn" onClick={onReplace}>
            Заменить сохранение
          </button>
        </>
      ) : (
        <button className="tbtn" onClick={onRetry}>
          Повторить
        </button>
      )}
    </div>
  );
}
