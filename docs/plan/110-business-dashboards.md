# 110. Бизнес-дашборды в Grafana: выходим ли мы в плюс (30.11.2026)

Запрос владельца от 30.11.2026: «какие можно сделать дашборды для отслеживания бизнес метрик и понимания выходим ли мы в плюс или нет с учётом трат и покупки тарифов и кредитов», затем — «давай начинай с плана и добавим графану». План берёт часть M9 roadmap («расход по оболочкам, аккаунтам и клиентам — из `token_usage`», «стоимость аккаунтов», «две себестоимости задачи») и переносит Grafana в production. Prometheus, алерты, логи и трассировка M9 сюда не входят — M9 остаётся открытой.

## 1. Что показал разбор production 30.11.2026

- 5 пользователей, все с 08.11.2026; платящих внешних клиентов нет, единственный платёж — подписка владельца (1 990 ₽, 21.11.2026). Подарено около 2 200 кредитов (50 при регистрации и ручные корректировки).
- `tasks.cost_rub` всегда 0: колонку никто не пишет (spec §17, «Проводка и запись аудита»: «колонка — очереди задач (P12)»). Расход вызовов — в `token_usage.cost_rub`.
- `token_usage.cost_rub` — **учётная** стоимость: цена API Z.ai × курс ЦБ × 1,30 (× k у дешёвых моделей, план 108). Фактические затраты другие: вызовы через `zai-coding-1` (план Lite) стоят долю абонентской платы, через `zai-api-1` — живые деньги по цене API. На 30.11.2026: план — 2 578 вызовов, 8 166 ₽ учётных, 20 779 кредитов окон плана; API — 740 вызовов, 3 063 ₽ учётных (≈ 2 356 ₽ по цене API).
- Расход, не попавший в списания: упавшие проходы до 22.11.2026 (тогда их не списывали) и отменённые чаты. У одного клиента — 1 928 ₽ учётных из 6 011. Это расход платформы, его нужно видеть отдельной строкой.
- Постоянных расходов (сервер, план Z.ai, комиссия ЮKassa, НПД) в базе нет — без них прибыль не посчитать.

## 2. Что делаем

Grafana на сервере production читает PostgreSQL через отдельную роль только для чтения, и только представления `analytics_*` (ЭК13: в схеме `public` под префиксом). Постоянные расходы вводит оператор командой в таблицу `operating_costs`. Пять дашбордов лежат в репозитории как код (provisioning), правка из интерфейса в production не сохраняется.

```
оператор ──ops:costs──▶ operating_costs ─┐
orders, credit_ledger, token_usage, tasks ───┼─▶ представления analytics_* (владелец raditi)
                                             │        │ SELECT
                                             │   роль raditi_analytics (только чтение, таймаут)
                                             │        │
                                  grafana.raditi.ru ◀─ Grafana 13.2 (provisioning из infra/server/grafana)
```

Почему так:
- метрики — денежные и по клиентам, им место в SQL над базой, а не в Prometheus: в метках Prometheus идентификаторов быть не должно (CLAUDE.md, «Метрики»), а M9 прямо говорит «из `token_usage`, а не из Prometheus»;
- роль видит только представления `analytics_*`: ни email, ни телефонов, ни текстов чатов, ни таблиц аутентификации; формулы — в представлениях, под тестами, а не в JSON панелей;
- данные не покидают российский сервер (правило 1), Grafana без обращений наружу — как в dev.

## 3. Решения (значения по умолчанию, владелец может поменять)

Действует указание владельца «принимай все решения по умолчанию»; вопросы ниже работу не останавливают.

| № | Вопрос | По умолчанию |
| --- | --- | --- |
| ЭК1 | Адрес | `grafana.raditi.ru`, сертификат Let's Encrypt через Traefik, как у панели Traefik. **Владельцу:** A-запись на `45.8.250.117` |
| ЭК2 | Вход | Своя учётная запись Grafana: один администратор, пароль в Vault `kv/platform/app/grafana`, регистрация и анонимный доступ выключены, защита от перебора включена. Basic auth Traefik не добавляем — два пароля подряд не повышают защиту одного пользователя |
| ЭК3 | Персональные данные | В представлениях — id и название пространства и имя владельца (`users.name`), без email, телефона и текстов. Имя нужно, чтобы видеть, кто из клиентов убыточен |
| ЭК4 | Как признаём выручку | Кассовый метод: оплаченные `orders` по `paid_at`, возвраты — по `refunded_at` минусом. Отдельной панелью — непогашенное обязательство: остаток купленных кредитов (тариф и пакет) в рублях по цене покупки |
| ЭК5 | Комиссия ЮKassa | Константа дашборда 3,5 % — подтверждено владельцем 01.12.2026; когда придёт акт, факт месяца вводится в `operating_costs` (`payment_fee`) и заменяет оценку |
| ЭК6 | Налог | НПД 4 % от выручки (платят только физлица, spec §17) — константа дашборда; факт из «Мой налог» — `operating_costs` (`tax`) |
| ЭК7 | Фактическая стоимость API | Оценка — `cost_rub ÷ 1,30` по вызовам аккаунтов `payg` (для моделей с k > 1 завышает — оценка осторожная). Факт месяца (выписка Z.ai в ₽ с комиссией карты) — `operating_costs` (`model_api`), он заменяет оценку |
| ЭК8 | Стоимость плана на клиента | Абонентская плата месяца (`operating_costs`, `model_plan`) делится между клиентами пропорционально `token_usage.plan_credits` за месяц |
| ЭК9 | Свои и тестовые пространства | Новый флаг `workspaces.internal` (по умолчанию `false`), ставит оператор командой; дашборды по умолчанию их не считают, переключатель «Учитывать внутренние». Пространства `data_class = 'synthetic'` не считаются никогда. Пространство владельца при выкладке помечается внутренним |
| ЭК10 | `subscription_account_costs` из spec (вопрос 25 §20, M9) | Не отдельная таблица: `operating_costs` со ссылкой на аккаунт (`subscription_account_id`, необязательно). Одна таблица для всех расходов проще вводить и сводить |
| ЭК11 | Границы дней и месяцев | Europe/Moscow |
| ЭК12 | Образ | `grafana/grafana` 13.2.x, как в dev (spec §19), закреплён digest в `infra/server/env.example` |
| ЭК13 | Где представления | При реализации: в `public` с префиксом `analytics_`, а не в схеме `analytics` — тесты `@repo/db` прогоняют миграции в отдельных схемах, и общая схема `analytics` смотрела бы не на их таблицы. Роль получает `SELECT` только на эти представления |
| ЭК14 | Как роль попадает в production | При реализации: её создаёт `deploy.sh` после миграций, пароль — через tmpfs контейнера PostgreSQL; рендер каталога `postgres` на выкладке подменил бы каталог, смонтированный в работающую базу |

## 4. Срезы

### 110.1. База: расходы, флаг, представления `analytics_*`

Миграция `20261201100000_analytics` (одна транзакция):
- `operating_costs`: `id`, `month DATE` (первое число месяца, CHECK), `category` — enum `OperatingCostCategory` (`model_plan`, `model_api`, `infra`, `payment_fee`, `tax`, `marketing`, `team`, `other`), `amount DECIMAL(14,2) > 0`, `subscription_account_id UUID NULL` → `subscription_accounts` (Restrict), `note VARCHAR(500)`, `created_at`, `created_by VARCHAR(128)`; уникальность `(month, category, subscription_account_id, note)` не ставим — повторная запись того же расхода — ошибка оператора, команда показывает итог месяца перед записью;
- `workspaces.internal BOOLEAN NOT NULL DEFAULT false`;
- представления `analytics_*` (раздел 5) в схеме миграции (ЭК13). Владелец — `raditi`; представления выполняются с правами владельца, поэтому читателю не нужен доступ к таблицам. `GRANT SELECT` роли — в той же миграции, если роль уже есть.

Модель Prisma — для `operating_costs` и флага; представления Prisma не описывает, и `migrate diff` их не видит (проверено: «No difference»). Тесты представлений — интеграционные, в `packages/db` на одноразовой базе: фикстуры заказов, журнала, расхода и проверка чисел каждой формулы, включая месяц с фактом и без факта (ЭК5–ЭК7), распределение плана (ЭК8) и исключение внутренних (ЭК9).

### 110.2. Команды оператора

`apps/core/scripts/ops-costs.mjs` (как `billing-rates.mjs`, в `OPERATOR_SCRIPTS` образа `core`):
- `ops:costs add --month 2026-11 --category model_plan --amount 1472.00 [--account zai-coding-1] [--note …]` — Decimal строкой, zod; печатает итог месяца по статьям до и после записи;
- `ops:costs list [--month …]`, `ops:costs remove <id>` (с подтверждением `--yes`);
- `ops:internal <workspace-id> on|off` — флаг ЭК9; запись в `audit_log` (`ops.workspace.internal`).

Деньги — только с тестами (CLAUDE.md): разбор сумм, отказ на `number`, на 0 и отрицательных, на дробном месяце.

### 110.3. Роль только для чтения

- `infra/app/postgres/init-roles.sh`: роль `raditi_analytics` — `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT`, `CONNECTION LIMIT 5`, `default_transaction_read_only = on`, `statement_timeout = '30s'`, `idle_in_transaction_session_timeout = '60s'`; `GRANT CONNECT`, `USAGE ON SCHEMA public` и `SELECT` на каждое представление `analytics\_%`. Пароль — `ANALYTICS_PASSWORD_FILE`, по умолчанию `/run/raditi/analytics-password`; нет файла — роль не создаётся и не меняется, скрипт не падает (dev и стенды без Grafana).
- Стенд `verify:db` (`verifyAnalyticsReader`): после миграций, после повторного bootstrap и после восстановления дампа роль читает все десять представлений, а `SELECT` из `users` и `operating_costs`, `INSERT`, `DELETE` из представления и `CREATE TABLE` отказываются с 42501 даже при выключенном `default_transaction_read_only`.
- Vault: `kv/platform/app/grafana` — `admin_password`, `db_password` (`platform-secrets.mjs seed`); `render` кладёт `analytics-password` в `/run/raditi/postgres/` (для `initdb` и загрузки), а `admin-password` и `db-password` — в `/run/raditi/grafana/`. Секреты — только в Vault (правило 2).
- Выкладка (`infra/server/deploy.sh`, ЭК14): после миграций и сидов — `render grafana`, пароль через stdin во временный файл tmpfs контейнера `postgres`, `init-roles.sh` с `ANALYTICS_PASSWORD_FILE`, файл удаляется; Grafana пересоздаётся после рендера.

### 110.4. Grafana в production

- `infra/server/docker-compose.server.yml`: сервис `grafana` (`GRAFANA_IMAGE`), сеть только к `postgres` и Traefik, без опубликованных портов, `mem_limit: 256m`, том `grafana-data`; переменные как в dev (без телеметрии, без новостей, без внешних снимков, без предустановки плагинов) плюс `GF_SERVER_ROOT_URL=https://${GRAFANA_HOST}/`, `GF_SECURITY_ADMIN_PASSWORD__FILE`, `GF_AUTH_ANONYMOUS_ENABLED=false`, `GF_SECURITY_COOKIE_SECURE=true`, `GF_USERS_DEFAULT_TIMEZONE=Europe/Moscow`, `GF_PANELS_DISABLE_SANITIZE_HTML=false`.
- `infra/server/grafana/provisioning/datasources/analytics.yml`: PostgreSQL `postgres:5432/raditi`, пользователь `raditi_analytics`, пароль `$__file{/run/raditi/db-password}`, `editable: false`, `maxOpenConns: 3`.
- `infra/server/grafana/provisioning/dashboards/raditi.yml` и `dashboards/*.json`: `allowUiUpdates: false`.
- `infra/server/traefik/server.yml`: роутер `grafana` на `GRAFANA_HOST` (ЭК1); `deploy.sh` копирует каталог `grafana`; `GRAFANA_HOST` и `GRAFANA_IMAGE` — в `infra/server/env.example`.
- Тесты `server.test.mjs`: образ закреплён digest, порта наружу нет, переменные телеметрии выключены, источник данных — роль `raditi_analytics`, а не `raditi`, у каждого JSON дашборда — `uid` и он читается.

### 110.5. Дашборды

Пять дашбордов (раздел 5), переменные: период, «Учитывать внутренние» (ЭК9), константы ЭК5 и ЭК6. Числа — Decimal на стороне SQL, в панели — ₽ с двумя знаками.

### 110.6. Документы

spec §17 (себестоимости: учётная и фактическая, как их считаем — ЭК4–ЭК8), §19 (Grafana в production, роль, адрес), §20 (решения ЭК1–ЭК12; вопрос 25 закрыт ЭК10); `docs/business.md` §5 — где теперь видна фактическая себестоимость; `infra/server/README.md` — шаги оператора; roadmap — пометка у M9.

## 5. Представления и дашборды

### Представления `analytics_*`

| Представление | Строка | Что в ней |
| --- | --- | --- |
| `analytics_workspaces` | пространство | id, название, имя владельца, `internal`, `created_at`, тариф сейчас |
| `analytics_revenue_daily` | день × пространство × вид заказа | оплачено, возвращено (по своим датам), число платежей |
| `analytics_model_usage_daily` | день × пространство × аккаунт | вызовы, токены, учётная стоимость, кредиты клиента (`cost_rub ÷ K`), `plan_credits`, вид аккаунта (`plan` / `api` по виду провайдера), оценка API (ЭК7) |
| `analytics_model_cost_monthly` | месяц × пространство | фактическая стоимость модели: доля плана (ЭК8) + API (ЭК7: факт, иначе оценка) и признак «оценка/факт» |
| `analytics_credit_flow_daily` | день × пространство × счёт × вид проводки | сумма `credit_ledger` (`grant`, `topup`, `charge`, `refund`, `expire`, `adjust`) |
| `analytics_credit_balances` | пространство × счёт | остаток, резерв, долг; для тарифа и пакета — в ₽ по цене покупки (ЭК4) |
| `analytics_unbilled_work_daily` | день × пространство × причина | учётная стоимость вызовов, не попавших в списание: упавший проход до 22.11.2026, отменённый чат, ещё не списанное. Разбор 30.11.2026: попытки задачи против `billing.task.charge` по `firstAttempt…lastAttempt` |
| `analytics_funnel` | пользователь | регистрация, первый чат, первое списание, подарок исчерпан, первая оплата, число оплат и их сумма, последний чат; без email |
| `analytics_operating_costs_monthly` | месяц × статья | сумма расходов, признак «введено» |
| `analytics_pnl_monthly` | месяц | выручка, возвраты, комиссия (факт или оценка), НПД (факт или оценка), модель (план + API), инфраструктура, прочее, маржа |

### Дашборды

1. **«Прибыль и убытки»** — главный. По месяцам: выручка → вычеты → валовая маржа (выручка минус модель, комиссия, налог) → операционный итог (минус постоянные расходы). Плитки текущего месяца с пометкой «оценка», пока факт не введён. Точка безубыточности: постоянные расходы ÷ средняя валовая маржа платящего клиента = сколько платящих нужно, рядом — сколько есть.
2. **«Клиенты»** — таблица пространств за период: заплатил, списано кредитов, фактическая стоимость модели, маржа в ₽ и %, доля выбранной квоты, последний чат; сортировка по марже (убыточные сверху). Средние по тарифам рядом с прогнозом business.md (67,6 % вклада, средний чек 4 140 ₽).
3. **«Воронка и удержание»** — регистрации → первый чат → подарок исчерпан → оплата → продление; когорты по неделям регистрации; доля вернувшихся на 7-й и 30-й день.
4. **«Кредиты»** — выдано, списано, сгорело, остаток по счетам (тариф, пакет, подарок) по дням; подарки и корректировки в ₽ фактической себестоимости как расход на маркетинг; обязательство из ЭК4.
5. **«Модель»** — загрузка окон плана (`plan_credits`) и доля вызовов, ушедших на API; учётная против фактической стоимости; ₽ на удачный ход; потери (`analytics_unbilled_work_daily`) по причинам; когда план Lite перестаёт хватать (рядом — цены Pro и Max из business.md §5).

## 6. Выкладка (оператору, один раз)

1. Обычная выкладка тега: `deploy.sh` сам добавит `GRAFANA_HOST` (пустой) и `GRAFANA_IMAGE` в `.env`, засеет `kv/platform/app/grafana`, заведёт роль и поднимет Grafana — пока без маршрута снаружи.
2. A-запись `grafana.raditi.ru` → `45.8.250.117` (ЭК1; поставлена 01.12.2026), затем в `/opt/raditi/app/.env` — `GRAFANA_HOST=grafana.raditi.ru` и `docker compose up -d traefik grafana`: Traefik заказывает сертификат только с этим значением, без записи заказ бы падал и тратил лимит Let's Encrypt.
3. Пароль администратора: `curl -s -H "X-Vault-Token: $(cat /etc/raditi/openbao/root-token)" http://127.0.0.1:8200/v1/kv/data/platform/app/grafana | jq -r '.data.data.admin_password'`.
4. Z.ai — 20 $ в месяц, API входит в них (ответы владельца 01.12.2026, ЭК15): каждый месяц `model_plan` — 20 $ по курсу ЦБ на первое число месяца (ноябрь — 1 611,15 ₽) и `model_api 0`; сервер — `infra 3200` (ЭК16). Расходы и пространство владельца — в работающем `core`: `docker compose exec -T core node --env-file=/run/raditi/app.env scripts/ops-costs.mjs add …` и `scripts/ops-internal.mjs <UUID пространства> on --operator <имя>` (`compose run` не годится: закреплённый адрес `core` в `core-egress`). Внесено 01.12.2026 (v1.93.0): ноябрь и декабрь — план 1 611,15 и 1 647,38 ₽, API 0, сервер 3 200 ₽; пространство владельца — своё.

## 7. Проверки

- `pnpm --filter @repo/db test` и `pnpm verify:db` (миграция, представления, роль); `pnpm --filter core test` (команды); `infra/server/server.test.mjs`.
- Сверка с разбором 30.11.2026 на копии production: выручка 1 990 ₽ за ноябрь, учётная стоимость по аккаунтам — как в разделе 1, потери одного клиента — 1 928 ₽.
- `pnpm typecheck && pnpm lint && pnpm test`, `pnpm check-architecture`, `pnpm check-env`; `/spec-check`.

## 8. Что сделано (30.11.2026)

| Срез | Что | Проверено |
| --- | --- | --- |
| 110.1 | Миграция `20261201100000_analytics`, модель `OperatingCost`, `OperatingCostCategory`, `workspaces.internal`, 10 представлений | `analytics.test.ts` — 11 проверок на синтетическом месяце (границы суток МСК, доля плана 1104/368 ₽, выписка API вместо оценки, разрыв списания 60 ₽, отменённый чат, обязательство 995 + 596 ₽, воронка, P&L); `migrate diff` — без расхождений |
| 110.2 | `@repo/db`: `addOperatingCost`, `listOperatingCosts`, `operatingCostTotals`, `removeOperatingCost`, `setWorkspaceInternal`; `core`: `ops:costs`, `ops:internal` | `operating-costs.test.ts` — 4, `costs-cli.test.ts` — 9, `operating-costs.test.ts` домена — 5; запуск команд на временной базе |
| 110.3 | Роль `raditi_analytics`, секреты Grafana, шаг выкладки | `verify:db` — роль трижды; ручная проверка передачи пароля через файл и без файла |
| 110.4 | Grafana 13.2.2 по digest в `docker-compose.server.yml`, маршрут Traefik, provisioning | `server.test.mjs` — 4 новых теста; `docker compose config`; Grafana с `read_only`, `cap_drop: ALL` на временной базе: 5 дашбордов в папке «Бизнес», источник «Database Connection OK», вход формой — да, basic auth и аноним — 401 |
| 110.5 | Пять дашбордов, 30 запросов | каждый запрос выполнен ролью `raditi_analytics`; числа сверены вручную на синтетических данных (выручка 3 480 ₽, расходы 5 589 ₽, итог −2 109 ₽, нужно 4 платящих) |

## 9. Вне плана

- Prometheus в production, алерты, логи, трассировка — остаток M9.
- Запись `tasks.cost_rub` (P12): дашбордам не нужна, расход берётся из `token_usage`.
- Расходы команды и маркетинга — категории есть (`team`, `marketing`), но вводить их или нет, решает владелец.
