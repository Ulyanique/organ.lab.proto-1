# Changelog

Все значимые изменения проекта. Формат основан на
[Keep a Changelog](https://keepachangelog.com/ru/1.1.0/), версии — по
[Semantic Versioning](https://semver.org/lang/ru/).

## Версионирование

- `MAJOR.MINOR.PATCH`: ломающие изменения → MAJOR (на серии 0.x — MINOR),
  новые возможности обратно совместимым способом → MINOR (на 0.x — PATCH),
  исправления → PATCH.
- Версия приложения (`package.json`) не равна версии схемы сохранённого
  патча: схема версионируется отдельно (`GRAPH_SCHEMA_VERSION`, сейчас 3),
  старые данные мигрируют автоматически.
- Заметки готовятся в секции `Unreleased` в том же PR, где меняется поведение.

## [Unreleased]

### Added

- Участие в экосистеме LABS зафиксировано в документации: `docs/labs.md`
  (договорённость, reuse-first, статус adoption, вклад в экосистему),
  ADR-0004, раздел LABS в `AGENTS.md`. Первая заметка обмена —
  `docs/exchange/2026-12-05-organ-proto-1-labs-onboarding.md`
  (также в папке Drive `arena.ai/LABS`).
- Экспорт/импорт патчей: JSON-файл, ссылка с `#patch=` (base64url конверта
  схемы v3) и три фабричных пресета. Общий конверт с proto-2 предложен
  экосистеме (`labs-export`).
- Канон LABS v0.5.1 вендорен в `docs/labs/standards/` (33 файла, sha256-пин);
  `npm run labs:check` сверяет копию с манифестом. Пять файлов в Drive новее
  пина — зафиксировано как DRIFT в `docs/labs/SYNC-STATUS.md`, перегенерация
  манифеста предложена канону. Вторая заметка обмена — о конверте патча.
- Клавиатура и доступность (LABS keymap): `?` — справка, Esc — закрыть,
  F — вписать вид, Space — пуск/стоп, Tab — фокус по нодам, стрелки двигают
  сфокусированную ноду, Delete удаляет её. Щипок двумя пальцами — масштаб
  холста. Контраст мелкого текста поднят до WCAG AA (≥ 5.7:1).
- Браузерный smoke по LABS BROWSER-TESTING: `npm run test:browser`
  (playwright-core + @sparticuz/chromium, шесть вьюпортов QA-03, job в CI);
  процедура, версии и честные ограничения — `docs/browser-testing.md`.

## [0.1.0] — 2026-12-05

Первый модульный релиз: поведение и звук прототипа сохранены, архитектура
пересобрана под развитие и автоматическую проверку качества.

### Added

- Тестовый контур: Vitest + Testing Library, 150+ юнит- и компонентных
  тестов, фейковый WebAudio и сидируемый RNG для детерминированных тестов
  генеративной музыки. Пороги покрытия — гейт CI (строки ≥ 90%).
- ESLint 10 (flat, type-aware правила) и Prettier; скрипт `npm run check`.
- CI на GitHub Actions (Node 22/24): типы, линт, формат, тесты с покрытием,
  обе сборки.
- `AGENTS.md`, `ROADMAP.md`, `CONTRIBUTING.md`, `SECURITY.md`, ADR 0001–0003,
  шаблоны PR и issue, Dependabot.
- `ErrorBoundary` с понятным fallback-экраном.
- `aria-label` у слайдеров, селектов и кнопок удаления нод; `aria-pressed`
  у кнопки ПУСК/СТОП; meta-описание и theme-color в `index.html`.

### Changed

- **BREAKING (сборка):** по умолчанию Vite собирает хешированные ассеты
  в `dist/` вместо одного HTML. Однофайловая сборка сохранена как
  `npm run build:single` — результат тот же, но теперь это явный режим.
- Монолиты разнесены по слоям: `src/core/graph`, `src/core/music`,
  `src/audio` (каждая рантайм-нода — свой файл), `src/hooks`,
  `src/components`, `src/app`, `src/lib`.
- Движок зависит от интерфейса `EnginePort`; случайность инжектится
  (`mulberry32` для тестов, `Math.random` в проде).
- Состояние viewport переехало из `App` в `Canvas`: панорама и зум больше
  не перерендеривают всё дерево приложения.
- **BREAKING (хранилище):** патч пишется в конверт схемы v3
  (`organum.graph.v3`); данные v2 (`organum.graph.v2`) мигрируют при загрузке.
- Удалены неиспользуемые зависимости `clsx` и `tailwind-merge`
  (остались только `react` и `react-dom`).

### Fixed

- Запись патча в `localStorage` больше не выполняется на каждый `pointermove`
  при перетаскивании нод: дебаунс 300 мс + flush при скрытии страницы.
- Синхронизация с аудио не срабатывает от чистого перемещения нод
  (структурная сигнатура без позиций, кеш сигнатур параметров по `WeakMap`).
- `Scope` не падает при недоступном 2D-контексте канваса.
- Восстановление патча из хранилища валидирует данные: битые ноды/рёбра
  отбрасываются, отсутствующие параметры заполняются дефолтами,
  значения клампятся по спекам нод.

### Removed

- `vite-plugin-singlefile` из сборки по умолчанию (доступен через `--mode single`).
- Мёртвый код: `src/utils/cn.ts`, god-компонент в `App.tsx`, монолитный
  `audio/engine.ts` (заменён модулями `audio/nodes/*`).

[Unreleased]: https://github.com/Ulyanique/organ.lab.proto-1/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Ulyanique/organ.lab.proto-1/releases/tag/v0.1.0
