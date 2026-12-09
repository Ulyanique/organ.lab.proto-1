# AGENTS.md — инструкции для ИИ-агентов и разработчиков

> Этот файл — источник правды о том, как устроен проект и как с ним работать.
> Прочитайте его перед любыми изменениями.

## Что это

ORGANUM ∞ (`organ.lab.proto-1`) — браузерный генеративный органный патч:
пользователь собирает граф из нод (гамма, аккорды, мелодия, педаль, дублёр,
орган, фильтр, эхо, реверб, выход), соединяет их кабелями, движок на WebAudio
играет бесконечно. Стек: Vite 7, React 19, TypeScript (strict), Tailwind 4,
Vitest 5. Продакшн-зависимостей только две: `react` и `react-dom`.

## Команды

```bash
npm run dev            # dev-сервер (0.0.0.0:5173)
npm run check          # ПОЛНЫЙ ГЕЙТ: typecheck + lint + format + тесты релиза и покрытия + build
npm test               # тесты без покрытия
npm run test:watch     # тесты в watch-режиме
npm run lint:fix       # автофикс ESLint
npm run format         # форматирование Prettier по всему репозиторию
```

**Definition of Done:** `npm run check` зелёный, `CHANGELOG.md` обновлён
в том же PR, если изменилось поведение.

## Карта репозитория

```
src/core/graph/     Чистая модель: types.ts, node-defs.ts (каталог нод),
                    params.ts, graph-ops.ts (иммутабельные операции),
                    geometry.ts, layout.ts, default-graph.ts,
                    graph-validation.ts, persistence.ts (схема v3 + миграция v2)
src/core/music/     theory.ts (гаммы, MIDI), chords.ts, melody.ts
src/audio/          engine.ts (Engine + синглтон), types.ts (EnginePort),
                    scheduler-clock.ts, runtime-scheduling.ts, nodes/,
                    organ/ — модели, планирование и построение голоса/эффектов
src/hooks/          useGraph (состояние графа), useEngineSync (синк с аудио
                    + дебаунснутая персистентность), useTransport (ПУСК/СТОП),
                    useMidiLearn (привязки и маршрутизация CC)
src/components/     Canvas (viewport/драг/кабели), CableLayer, TopBar,
                    Footer, ErrorBoundary, node/ (NodeView, ParamRow, Scope),
                    canvas/ (viewport, жесты, клавиатура, меню)
src/app/App.tsx     Только композиция. Логики здесь быть не должно.
src/lib/            rng.ts (сидируемый RNG), math.ts, format.ts
tests/helpers/      fake-audio.ts (фейковый WebAudio + стаб движка)
docs/architecture.md Границы, проверки и оставшиеся монолиты
docs/adr/           Архитектурные решения (ADR)
docs/labs.md        Участие в экосистеме LABS (договорённости, adoption)
docs/exchange/      Заметки обмена опытом с LABS и proto-2
```

## Границы слоёв (обязательные правила)

Зависимости текут в одну сторону; обратных импортов быть не должно:

```
lib ← core ← audio (nodes → EnginePort, не конкретный Engine)
core ← hooks ← components ← app
```

1. `core/` не импортирует React, DOM и аудио. Только `lib/` и внутри `core`.
2. Рантайм-ноды (`audio/nodes/*`) зависят от интерфейса `EnginePort`
   (`audio/types.ts`), а не от класса `Engine`. Это даёт тестируемость без браузера.
3. Компоненты не импортируют синглтон `engine` напрямую, кроме двух
   задокументированных исключений: `NodeView` (подписка на статус) и `Scope`
   (анализатор). Новое взаимодействие с аудио — через хуки/пропсы.
4. Циклические импорты запрещены. Общие типы живут в `types.ts` своих слоёв.
5. Граф в `localStorage` сохраняется через `core/graph/persistence.ts`.
   Пользовательские MIDI-настройки хранятся отдельно: `lib/midi-learn.ts`
   и `hooks/useMidiOut.ts`; не включайте их в экспорт патча.
6. Случайность в рантайм-нодах — только через `eng.rng()` (в тестах сидируется).
   `Math.random` в `audio/nodes/*` запрещён; в чистом ядре — через параметр `Rng`.

## Стиль кода

- TypeScript strict + `noUncheckedIndexedAccess`, `verbatimModuleSyntax`
  (все типы импортируются через `import type`), `erasableSyntaxOnly`
  (без enum/namespace/parameter properties).
- Один файл — одна ответственность; ориентир ≤ 300 строк на файл.
- Графовые правки — только через чистые операции `graph-ops.ts`
  (возвращают новый граф или ту же ссылку при no-op).
- Обработчики в пропсах — стрелочные типы (`onChange: (v: number) => void`),
  а не method-syntax: иначе срабатывает `unbound-method`.
- Refs нельзя писать во время рендера (правило react-hooks): синхронизация
  «latest ref» — через `useLayoutEffect`/`useEffect`.
- `console.log` запрещён; допустимы только `console.warn`/`console.error`.
- Интерактивные элементы — с `aria-label`/`title` там, где нет видимой подписи.
- Продакшн-зависимости не добавляются без ADR: предпочитаем ноль новых пакетов.

## Тесты

- Файлы тестов лежат рядом с кодом: `*.test.ts(x)` в `src/`.
- Чистая логика (`core/`, `lib/`) покрывается юнит-тестами обязательно.
- Аудио-ноды тестируются на `makeStubEngine()` из `tests/helpers/fake-audio.ts`
  с сидированным RNG — никаких реальных `AudioContext` в тестах.
- Компоненты — Testing Library (`render`, `fireEvent`), без `user-event`.
- Пороги покрытия в `vite.config.ts` только повышаются (ratchet):
  сейчас строки ≥ 90%, функции ≥ 88%, ветвления ≥ 75%.
- Падение покрытия = красный CI. Не снижайте пороги без ADR.

## Производительность (регрессии недопустимы)

- Позиции нод не входят в структурную сигнатуру `useEngineSync`:
  перетаскивание не должно пересинхронизировать аудио.
- Запись в `localStorage` — дебаунс 300 мс (+ flush на `visibilitychange`/unmount).
- Кабели и карты нод считаются в `useMemo` по графу; `NodeView`, `ParamRow`,
  `CableLayer`, `TopBar`, `Footer` мемоизированы.
- Сигнатуры параметров движка кешируются `WeakMap` по идентичности объекта.
- Следите за размером: `npm run check:bundle` измеряет gzip JS в KiB.
  Бюджет — 100 KiB (см. ROADMAP).

## Экосистема LABS (обязательно)

Проект — участник экосистемы **LABS** вместе с родственным
[organ.lab.proto-2](https://github.com/Ulyanique/organ.lab.proto-2)
и соседями `parts.lab.proto-*` / `mat.lab.proto-*`. Договорённости —
в [docs/labs.md](docs/labs.md), обоснование — ADR-0004. Правила:

- **Reuse-first.** Перед реализацией общей механики (RNG, токены UI,
  экспорт/импорт, визуальные проверки, состояние в URL) проверьте LABS:
  пакеты соседей (`labs-rng`, `labs-export`, `labs-visual`,
  `labs-ui-tokens`, `labs-template`), `PRACTICES.md`,
  `REPOSITORIES-USED.md`, `standards/` на Drive (`arena.ai/LABS`).
  Локальная реализация — только при соблюдении общего контракта
  и с явными ограничениями в документации.
- **Обмен опытом.** Значимые решения и проверки фиксируются заметками
  `docs/exchange/<проект>-<тема>-<дата>.md` (+ плоско в папку Drive LABS).
  Чужие тексты канона не переписываются — расхождения решаются слиянием.
- **Предложения экосистеме приветствуются**: в заметках обмена и в
  реестре идей Drive (`IDEAS.md`). До согласования с владельцами
  статус предложения — рабочее, принятым оно не считается.
- **Честный статус.** Adoption LABS заявляется по профилям с evidence
  (коммит/тесты) самого проекта — см. таблицу в `docs/labs.md`.
- Совместимость патчей proto-1 ↔ proto-2 — приоритет при изменении
  схемы графа: сначала конверт/миграция, потом локальная фича.

## Git и PR

- Работа — только в своей ветке от `main`; пуш только в неё.
- Коммиты — Conventional Commits: `feat:`, `fix:`, `refactor:`,
  `test:`, `docs:`, `chore:`, `perf:`; `!` в заголовке — breaking change.
- PR открывается по шаблону `.github/pull_request_template.md`;
  в теле — что/почему, тест-план с фактическими командами, breaking changes.
- Файлы CI и их изменения агенты размещают в `.github/workflows-updates/`
  (например, `.github/workflows-updates/ci.yml`), а не в `.github/workflows/`.
  Пользователь вручную переносит подготовленные файлы из `workflows-updates/`
  в `.github/workflows/`: только там GitHub Actions их запускает. Агент не
  переносит их в `.github/workflows/` и не изменяет этот каталог самостоятельно.
- После ручного переноса CI должен быть зелёным: Node 22 и 24, `npm ci` →
  typecheck → lint → format:check → тесты с покрытием → build.

## Версионирование и релизы

- Версия приложения — SemVer (`package.json` → `version`), сейчас серия 0.x.
  Правила — [CHANGELOG.md](CHANGELOG.md) и ADR-0002.
- Версия схемы сохранённого графа (`GRAPH_SCHEMA_VERSION` в `persistence.ts`)
  независима от версии приложения. Ломающее изменение схемы = новый ключ
  хранилища + миграция со старой версии + тесты на миграцию.
- Релиз: обновить `version` и lockfile, подготовить `CHANGELOG.md`, прогнать
  проверки. Порядок ручной установки workflow и выпуска тега —
  [docs/releasing.md](docs/releasing.md). Не создавать и не отправлять тег
  автоматически без явного запроса пользователя.
