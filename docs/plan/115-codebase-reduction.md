# План 115. Сокращение кода без сокращения функционала

Задача владельца от 06.12.2026: план сокращения кодовой базы (аудит ~994 тыс. строк, 4 573 файла) — убрать мёртвый код, хвосты прошлых планов и копипасту, не меняя возможностей, API, правил `.dependency-cruiser.cjs` и тестового покрытия. Значения — по умолчанию. Roadmap: P55.

Каждый подпункт — отдельный тематический коммит (Conventional Commits, `plan 115, N.N`) и, по возможности, отдельный PR. Порядок: этап 1 → 2 → 3 → 4 → 5 → 6. Опции A–D — решения владельца, без них базовая программа полна.

## Что не трогаем

Границы пакетов и процессов из dependency-cruiser (`llm-minimal-packages`, `mcp-minimal-packages`, `runner-no-platform-access`, `pages-request-path` и др.) — пакеты не сливаются, если их правила различаются. Операторские CLI (`apps/core/scripts/*.mjs`, `apps/llm/scripts/*.mjs`) — их имена проверяет `infra/app/verify-images.mjs` и вызывают ранбуки. Два живых оффера Z.ai в `llm-backends`. Живые «исторические имена»: `site_info` в `mcp`, таблица `site_leases`, `feed-legacy.ts`, `diagram-renderer.ts`. Compose-файлы (overlay) и два файрвола. Правило `ui-is-pure`.

## Этапы

| № | Что | Оценка, строк | Риск | Статус |
| --- | --- | ---: | --- | --- |
| 1.1 | `packages/db`: писатели `doc_*` плана 69, дубли резервирований страниц, мёртвый rewind чата | 1 300–1 500 | низкий | **сделано** (−990) |
| 1.2 | `packages/domain`: ответы команд плана 83, неиспользуемые помощники | 300–350 | низкий | **сделано** (−289), с поправками ниже |
| 1.3 | `apps/web`: словари плана 83, игнорируемые пропсы, флаг `reach-flags`, мёртвые моки | 900–1 000 | низкий | **сделано** (−510), с поправками ниже |
| 1.4 | Недостижимый site-mode и `verify()` облачного браузера (`browser`, `browser-providers`, `browser-link`, `core`) | 1 600–1 850 | средний | — |
| 1.5 | `vault/wrapping.ts`, заглушки `SecretStore`; forward-миграция без 14 устаревших колонок и `ReceiptStatus`; точечные хвосты | 560–620 | средний | — |
| 2.1 | `apps/mcp`: общие помощники 12 контроллеров, таблица `mcpBodyAllowed`, `site-info` одним контроллером | 445–565 | низкий | — |
| 2.2 | Каркас Nest-приложений: `BullJobScheduler`, `CoreWorkerHost`, `PeriodicLifecycle`, `runAppMain`, общий `MetricsModule`, конфиги, DI-церемония | 1 850–2 230 | низкий | — |
| 2.3 | Дубли SQL, сервисов и CLI в `core`, `llm`, `runner` | 800–1 050 | низкий–средний | — |
| 2.4 | `packages/domain`: кодек HMAC-токенов, форматы биллинга, Web/Zod-утилиты, каталог внешности, комбинатор схем `client-feed`, порты | 2 000–2 600 | низкий–средний | — |
| 3.1 | `packages/db`: общие транзакционные помощники, лишние реэкспорты | 570–830 | низкий | — |
| 3.2 | `packages/trpc`: гарды `requireTask`/`requireProject`, прослойки, `errors.ts`, git-сервисы | 1 050–1 450 | низкий | — |
| 3.3 | `packages/billing`: блокировки, ретраи ЮKassa, стабы, скелет `apply*Payment` | 750–1 050 | средний (деньги) | — |
| 3.4 | Адаптеры: Docker exec, git-providers, agent-drivers, mail, notifications и др.; слияние `snapshots` + `local-turns` | 1 200–1 500 | низкий–средний | — |
| 4.1–4.4 | `apps/web`: серверный слой (`*-runtime.ts`, скачивания, загрузки, куки, сигналы), маршруты и тема, общие UI-примитивы, крупные компоненты | 3 850–5 300 | низкий–средний | — |
| 5.1–5.3 | `infra/dev/lib/` для стендов `verify:*`, монолитные скрипты, базовые конфиги ESLint и Vitest | 5 700–8 700 | низкий | — |
| 6 | Тестовые обвязки и фабрики (`web`, `db`, `trpc`, `billing`, `core`, `mcp`, `llm`, `domain`, `e2e`) | 16 500–24 000 | низкий | — |

Опции владельца: A — генерировать `infra/server/grafana/tech/*.json` при выпуске (−16,7 тыс.); B — архив спайков `docs/research/` и макетов `docs/landing/` в git-тег (−48–50 тыс. кода); C — исторические тесты миграций свести в `constraints.test.ts` (−3,6–4,5 тыс.); D — `knip` в CI против нового мёртвого кода.

Проверки на каждый срез: `pnpm format:check && pnpm check-env && pnpm typecheck && pnpm lint && pnpm check-architecture`, `pnpm test` затронутых пакетов, `/spec-check`. Стенды: 1.1, 1.5, 3.1, 3.3 — `verify:db`, `verify:billing`; 1.4, 3.4 — `verify:browser-task`, `verify:opencode`, `verify:pages`; 2.x — `verify:llm-gateway`, `verify:projects`, `verify:artifacts` и др.; 4 — e2e `test:site`, `test:billing`, `test:landing`; 5 — `test:infra`.

## Поправки к аудиту (проверено по коду)

- 1.1: `servedPage` остался — это 12 строк, на них стоят тесты `core`, `trpc` и `db`, а подпути `@repo/db/testing` нет. Заодно ушли осиротевшие `docLimitReached`, `docSectionUnknown`, лимиты `docsPerWorkspace` и `sectionWritesPerTurn` в `@repo/domain`. Тесты читателей документов плана 69 (`readChatDocument`, `currentDocMarkdown`, `docVersions`, `clearStaleUncheckedSections`) остались: строки документа они теперь пишут сами; тесты удалённого конвейера (проверка в конце хода, `doc_finish`, вставка и перенос разделов) ушли вместе с ним.
- 1.2: `artifactReleasedKinds` жив (`web`, `db`, шаблоны) — остаётся. `client-feed-fixtures.ts` уже не экспортируется из пакета — переносить нечего. Строгие схемы записи событий плана 53 (`feed.candidate`, `feed.decision`, `feed.release`, `feed.update`, `feed.undo`, `feed.edit`) требуют разделить `feedEventTypes` на записываемые и только читаемые типы — перенесено в 2.4, где тот же файл перестраивается.
- 1.3: кодмод `appearance-reach.ts` и переписывающая часть `reach-scan.ts` остались: сторож `appearance-reach.test.ts` по-прежнему проверяет весь `src`, а кодмод — описанный способ исправить найденное; правки строит тот же проход `scanReach`. `withSite` убран только в `web`; одноимённый параметр `feed-markdown` и текстов отказов в `@repo/domain` — отдельный хвост плана 83.
