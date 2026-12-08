interface HelpOverlayProps {
  open: boolean;
  onClose: () => void;
}

/**
 * In-app help: interactions and keyboard shortcuts.
 * Keyboard rows mirror `src/lib/keyboard.ts` (LABS keymap conventions);
 * keep them in sync when shortcuts change.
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
            <dt className="font-medium text-amber-200">Качество и нагрузка</dt>
            <dd className="text-stone-400">
              Щелчки в плотной музыке могут быть связаны с нагрузкой. В ноде ОРГАН
              поставьте КАЧЕСТВО «ЭКОНОМ» и уменьшите ГОЛОСА; на мощной машине — «МАКС».
              Режим «АВТО» сам шагает между этими ступенями по лагу и загрузке: вниз —
              сразу при перегрузке, вверх — только после нескольких спокойных секунд.
              Статус ноды ВЫХОД показывает живую загрузку: голоса, осцилляторы и лаг
              планировщика. У ноды РЕВЕРБ режим «ЛЁГКИЙ ЗАЛ» заменяет конволюцию лёгкой
              сетью задержек — характер другой, а нагрузка на поток в разы ниже.
            </dd>
          </div>
          <div>
            <dt className="font-medium text-amber-200">Визуализаторы</dt>
            <dd className="text-stone-400">
              Ноды СПЕКТР, СПЕКТРОГРАММА, ВОЛНА, УРОВЕНЬ и ФАЗА только смотрят сигнал (он
              проходит насквозь). УРОВЕНЬ показывает RMS и пики левого/правого каналов,
              ФАЗА — вектороскоп и корреляцию: уход ниже нуля предупреждает о противофазе.
              Кнопка ⤢ в заголовке, двойной щелчок по картине или пункт «Развернуть» в
              меню ноды открывают вид крупно; Esc закрывает.
            </dd>
          </div>
          <div>
            <dt className="font-medium text-amber-200">Холст</dt>
            <dd className="text-stone-400">
              Перетаскивайте ноды за заголовок; пустое место — панорама; колесо мыши или
              щипок двумя пальцами — масштаб. Кнопка «Вид» вписывает граф в экран. Правый
              клик по ноде, кабелю или пустому месту (на сенсоре — удержание 550 мс, на
              клавиатуре — клавиша меню или Shift+F10) открывает контекстное меню: те же
              действия, что у кнопок и горячих клавиш. Для редактирования маленькой ноды
              выберите в её меню «Показать в центре» или увеличьте масштаб щипком. В меню
              «⋯» → «Параметры нод» есть крупный редактор с выбором ноды; он доступен и из
              контекстного меню самой ноды.
            </dd>
          </div>
          <div>
            <dt className="font-medium text-amber-200">Клавиатура</dt>
            <dd className="text-stone-400">
              <span className="text-stone-200">Tab</span> — фокус по нодам;{" "}
              <span className="text-stone-200">стрелки</span> двигают сфокусированную ноду
              (Shift — точнее); <span className="text-stone-200">Delete</span> удаляет её;{" "}
              <span className="text-stone-200">Ctrl+Z</span> отменяет,{" "}
              <span className="text-stone-200">Ctrl+Y</span> повторяет;{" "}
              <span className="text-stone-200">Колесо</span> — масштаб (или кнопки − +),{" "}
              <span className="text-stone-200">Shift+колесо</span> — сдвиг вбок;{" "}
              <span className="text-stone-200">Пробел</span> — пуск/стоп;{" "}
              <span className="text-stone-200">F</span> — вписать вид;{" "}
              <span className="text-stone-200">?</span> — эта справка;{" "}
              <span className="text-stone-200">Esc</span> — закрыть. В полях ввода горячие
              клавиши не срабатывают.
            </dd>
          </div>
          <div>
            <dt className="font-medium text-amber-200">MIDI</dt>
            <dd className="text-stone-400">
              Внешняя MIDI-клавиатура играет через текущий граф, пока идёт ПУСК: ноты идут
              в ОРГАН и другие нодовые входы так же, как от генератора. Индикатор в шапке
              показывает состояние MIDI-входа и подсвечивается при нажатии клавиши. Нужен
              браузер с Web MIDI (Chrome, Edge, Opera) и https или localhost.
            </dd>
            <dd className="mt-1 text-stone-400">
              Ручки контроллера привязываются к параметрам (MIDI-learn): клик по точке
              справа от параметра — точка загорится янтарным, — затем крутите ручку.
              Заполненная точка означает привязку CC; правый клик по точке снимает её, Esc
              отменяет обучение. Одна ручка может вести несколько параметров. Привязки
              хранятся отдельно от патча и переживают перезагрузку.
            </dd>
            <dd className="mt-1 text-stone-400">
              MIDI-выход: откройте «MIDI ВЫХ», подключите MIDI и выберите синтезатор и
              канал — ноты генераторов (МЕЛОДИЯ, АККОРДЫ, ПЕДАЛЬ) уйдут на него в такт
              органу. Ноты MIDI-клавиатуры и обработчиков, например ДУБЛЁРА, не
              отправляются. Темперация органа не передаётся. Избегайте обратной
              маршрутизации на внешнем устройстве. При остановке очередь очищается и
              отправляется all-notes-off; поддержка этой команды зависит от синтезатора.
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
              перезагрузке. Если данные повреждены или несовместимы, автосохранение
              приостанавливается: скачайте исходник и заменяйте его только после
              подтверждения. При ошибке хранилища экспортируйте текущий патч в файл.
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
