interface HelpOverlayProps {
  open: boolean;
  onClose: () => void;
}

/**
 * In-app help: mouse/touch interactions and patch interchange.
 * Keyboard rows are added together with the keyboard support itself
 * (ROADMAP 0.3) so the help never describes unimplemented behaviour.
 */
export function HelpOverlay({ open, onClose }: HelpOverlayProps) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Справка"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-xl border border-stone-700 bg-stone-900 p-6 text-sm text-stone-200 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold tracking-wide">
            Как пользоваться Organum
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть справку"
            className="rounded-md border border-stone-700 px-2.5 py-1 text-xs hover:border-amber-400/60 hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-amber-300"
          >
            Закрыть
          </button>
        </div>
        <dl className="space-y-3 leading-relaxed">
          <div>
            <dt className="font-medium text-amber-200">Звук</dt>
            <dd className="text-stone-400">
              Кнопка «ПУСК» в шапке запускает генеративный движок. Потяните ручки нод —
              звук изменится на лету.
            </dd>
          </div>
          <div>
            <dt className="font-medium text-amber-200">Холст</dt>
            <dd className="text-stone-400">
              Перетаскивайте ноды за заголовок; пустое место — панорама; колесо мыши —
              масштаб. Кнопка «Вид» вписывает граф в экран.
            </dd>
          </div>
          <div>
            <dt className="font-medium text-amber-200">Соединения</dt>
            <dd className="text-stone-400">
              Тяните кабель от выходного порта ноды к входному порту другой. Клик по
              кабелю удаляет его, кнопка «×» на ноде удаляет ноду со всеми связями.
            </dd>
          </div>
          <div>
            <dt className="font-medium text-amber-200">Патчи</dt>
            <dd className="text-stone-400">
              «Экспорт файла» сохраняет граф JSON-ом, «Импорт файла» загружает такой файл,
              «Поделиться ссылкой» копирует ссылку с патчем в адресной строке (#patch=…).
              Фабричные пресеты — в выпадающем списке «Пресет».
            </dd>
          </div>
          <div>
            <dt className="font-medium text-amber-200">Сохранение</dt>
            <dd className="text-stone-400">
              Граф автоматически сохраняется в localStorage и восстанавливается при
              перезагрузке.
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
