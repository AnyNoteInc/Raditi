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
| 1.4 | Недостижимый site-mode и `verify()` облачного браузера (`browser`, `browser-providers`, `browser-link`, `core`) | 1 600–1 850 | средний | **сделано** (−1 230), с поправками ниже |
| 1.5 | `vault/wrapping.ts`, заглушки `SecretStore`; forward-миграция без 15 устаревших колонок и `ReceiptStatus`; точечные хвосты | 560–620 | средний | **сделано** (−355), с поправками ниже |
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
- 1.4: правила навигации облачного браузера (`#opens`, `openWeb`, `allowedHosts`, политика) остались — это защита, а не site-mode. Инструмент агента `web_verify` остался и отвечает «объектов нет»: убрать его — значит поменять набор инструментов агента и его тексты, это не этот срез. Старые строки `browser_checkpoints` по-прежнему читает `browser-facts`; новых никто не пишет. Описания `web_click` и `web_verify` для агента в `apps/mcp/src/web/mcp-web.controller.ts` ещё обещают перечитывание объектов и `BROWSER_CHECKPOINT_UNVERIFIED` — поправить вместе с `mcp` в 2.1.
- 1.5: вместе с обёрткой ответов ушли `revokeAccessor` (тоже жил в `wrapping.ts`, вызовов нет) и заглушки `sshSign`/`createToken` с `IssuedToken`. SSH CA и обёртка из P7 служили выкладке на серверы клиентов и выпуску плана 53 — оба ушли с планом 83, строка P7 поправлена. Запрет политике контента делать `sys/wrapping/wrap` стенд `verify:vault` по-прежнему проверяет — сырым запросом, без адаптера (запись переменных и `core` проверялись так и раньше). Колонка `artifacts.recipients_copy` осталась: это решение владельца Ар39 («Получатели могут сделать копию себе»), ещё не построенное, а не хвост. Миграция `20261206100000_drop_unused_columns` удаляет 15 колонок и тип `ReceiptStatus`; проверки, стоявшие и на живых колонках (`plans_limits_check`, `subscription_accounts_json_check`, `subscription_accounts_numbers_check`), заданы заново без удалённых. Миграция сужает схему в одном релизе с кодом: Prisma называет каждую колонку модели, и старый код на новой схеме падает, а `verify:db` требует точного совпадения миграций со `schema.prisma`, так что «поле ушло из схемы, колонка — следующим релизом» здесь не выходит. Поэтому она — исключение по образцу `20261031110000_task_mode_dropped`: web, `core` и `llm` останавливаются до дампа, откат — только из дампа (`infra/app/README.md`, шаги 4–5 и «Откат»; spec §19). Деньги она не теряет молча: строка с `tasks.billed_rub` или чек с `receipt_status` не `pending` останавливают её, и оператор сначала выгружает такие строки. Тест — `packages/db/prisma/drop-unused-columns.test.ts`. Заодно ушли никем не бросаемые причины `TASK_NOT_ACCEPTED` (`site_not_active`, `not_synthetic`, `browser_unavailable`, `browser_insecure`) с их текстами и текст `taskWayText.insecure`; в `verify-images.mjs` — имена несуществующих пакетов `site-adapters` и `site-content` рядом с `site-connections`.
