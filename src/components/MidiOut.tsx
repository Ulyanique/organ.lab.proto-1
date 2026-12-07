import type { MidiOutController } from "../hooks/useMidiOut";

/** Optional, compact on both touch and desktop; access is requested explicitly. */
export function MidiOut({ midi }: { midi: MidiOutController }) {
  if (!midi.supported) return null;
  const missing = midi.selectedId && !midi.outputs.some((o) => o.id === midi.selectedId);
  return (
    <details className="relative shrink-0 text-[11px] text-stone-300">
      <summary className="tbtn flex cursor-pointer items-center pointer-coarse:min-h-11">
        MIDI ВЫХ
      </summary>
      <div className="absolute left-0 z-50 mt-1 flex min-w-60 flex-col gap-2 border border-[#333] bg-[#141414] p-3 shadow-xl">
        <button className="tbtn text-left" onClick={midi.ensureConnected}>
          {midi.connected ? "ОБНОВЛЕНИЕ АВТОМАТИЧЕСКИ" : "ПОДКЛЮЧИТЬ MIDI"}
        </button>
        {midi.error && <p role="alert">Ошибка MIDI: {midi.error}. Попробуйте снова.</p>}
        {midi.connected && midi.outputs.length === 0 && <p>Нет MIDI-выходов</p>}
        <label className="flex items-center justify-between gap-2">
          Выход
          <select
            className="tsel max-w-44"
            aria-label="MIDI-выход"
            value={midi.selectedId ?? ""}
            onChange={(e) => midi.select(e.target.value || null)}
          >
            <option value="">ВЫКЛ</option>
            {missing && <option value={midi.selectedId!}>Устройство недоступно</option>}
            {midi.outputs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center justify-between gap-2">
          Канал
          <select
            className="tsel"
            aria-label="MIDI-канал выхода"
            value={midi.channel}
            onChange={(e) => midi.setChannel(Number(e.target.value))}
          >
            {Array.from({ length: 16 }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </select>
        </label>
      </div>
    </details>
  );
}
