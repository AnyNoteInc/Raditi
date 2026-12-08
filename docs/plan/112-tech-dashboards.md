# План 112. Технические метрики и дашборды production

Запрос владельца от 01.12.2026: продумать технические метрики Traefik, сервера и PostgreSQL и собрать по системам дашборды так, чтобы покрыть всё нужное, в том числе песочницу, облачный браузер и параметры запросов. Это схема (что собираем, откуда, на каком дашборде и с какими алертами) и порядок работ. Это часть M9 (roadmap): бизнес-дашборды уже сделаны в [плане 110](110-business-dashboards.md), а Prometheus в production пока нет.

## 1. Что есть сейчас

| Что | Состояние |
| --- | --- |
| Grafana в production | Есть (план 110): источник — PostgreSQL через роль `raditi_analytics`, папка «Бизнес» |
| Prometheus, Alertmanager в production | Нет. В dev — профиль `monitoring` (`infra/dev/monitoring`), Prometheus 3.15, postgres-/redis-/blackbox-exporter, cAdvisor (`monitoring-host`) |
| Traefik | `--metrics.prometheus` на внутреннем входе `:9000` с `addrouterslabels`; сеть `metrics-edge` заготовлена «для Prometheus (M9)»; журнал доступа — JSON в journald, query-параметры и заголовки отброшены |
| `/metrics` приложений | `web` (`/api/metrics`), `core`, `llm` (:8084), `browser` (:8086) — по `METRICS_TOKEN`. У `mcp`, `preview`, `runner` и `watchdog` метрик нет |
| Метрики `raditi_*` в коде | `llm`: окна пула, отказы, активные запросы, учёт расхода; `core`: аудит хода (`raditi_turn_model_steps`, контекст, исследование), сырые логи хода, страницы, продление подписок, аудит утверждений; `browser`: сессии, зрители, кадры, действия `{tool,result}`, время трансляции |
| **Дыра** | Правила dev ссылаются на `raditi_tasks`, `raditi_task_oldest_queued_age_seconds` и `raditi_deploys_total`, но в коде их никто не отдаёт. Панель «Задачи по статусам» пустая, алерт `TaskQueuedTooLong` не сработает никогда. `raditi_deploys_total` — остаток `/release` (план 83), его надо удалить |

Сервер — одна ВМ (4 vCPU, 8 ГБ, Selectel). Поэтому стек мониторинга должен быть лёгким, и его потребление тоже придётся отслеживать.

## 2. Схема сбора

```
                      ┌──────────────── сервер 45.8.250.117 ───────────────────────────────┐
 blackbox ──probe──▶  raditi.ru, *.pages, api.z.ai*, ЮKassa, Telegram через прокси, SMTP     │
                      │                                                                    │
 node_exporter (хост, 10.10.0.10:9100) ── CPU/steal/PSI, диск, сеть, OOM, NTP, systemd      │
 cAdvisor ─────────────────────────────── контейнеры: CPU/память против лимитов, троттлинг  │
 runsc metric-server (проверить) ──────── песочницы gVisor изнутри                          │
 traefik:9000 ─────────────────────────── край: RPS, коды, задержки, байты, TLS             │
 postgres_exporter ────────────────────── PostgreSQL + pg_stat_statements                   │
 redis_exporter ───────────────────────── Redis, ключи BullMQ                               │
 SeaweedFS :9324, OpenBao /v1/sys/metrics                                                   │
 web/core/llm/browser /metrics ────────── приложения (METRICS_TOKEN из Vault)               │
 textfile (node_exporter) ─────────────── бэкап, ori-ports, telegram-proxy, watchdog         │
                      │                                                                    │
            Prometheus (30 д) ──▶ Alertmanager ──▶ почта (+ Telegram — второй канал)        │
                      │                                                                    │
 PostgreSQL ──(роль raditi_analytics, представления ops_*)──┐                                     │
                      ▼                               ▼                                     │
                   Grafana: папка «Техника» (Prometheus + SQL)                              │
                      └────────────────────────────────────────────────────────────────────┘
```

Два источника, и у каждого своя роль:

- **Prometheus** — то, что меняется каждую секунду: нагрузка, задержки, ошибки, заполнение (RED и USE). На эти данные ставятся алерты.
- **SQL-представления `ops_*`** — то, что уже лежит в базе по каждому ходу, сессии и вызову: длительность ходов, причины отказов, исход браузерных сессий, задержки поиска, чтения страниц, лаг outbox, опоздание расписаний. Распределения по исходам и причинам без нового кода и без меток с идентификаторами. Читает их та же роль `raditi_analytics` (только `SELECT` на представления, только чтение, 30 с на запрос) — решение этапа 1, см. §9.

Правила spec §19 остаются в силе: в метках нет `task_id`, `user_id`, `workspace_id`, ярлыков аккаунтов и хешей ключей; деньги — только из `token_usage`.

## 3. Дашборды (папка «Техника»)

Метрики помечены по источнику: **[П]** — Prometheus, уже отдаётся; **[П+]** — Prometheus, нужен новый код или экспортёр; **[S]** — SQL-представление `ops_*`.

### 3.0. «Обзор» — домашний

Одна страница, чтобы за 10 секунд понять, всё ли в порядке.

- Светофор целей: `up` и `probe_success` по всем целям [П].
- Край: RPS, доля 5xx, p95 задержки без SSE и WebSocket [П].
- Сервер: CPU (с steal), доступная память, PSI памяти и ввода-вывода, свободное место на `/` и `/var/lib/docker` [П].
- Ходы: в очереди, идут, ждут клиента; возраст самой старой задачи в очереди; доля `failed` за час [П+][S].
- Модель: свободно в окнах пула, отказы шлюза, p95 до первого токена [П][П+].
- Песочницы и браузер: активные сессии против предела [П][П+].
- Активные алерты Alertmanager.

### 3.1. «Край (Traefik)»

Отвечает на вопрос «что запрашивают и как быстро отвечаем».

| Панель | Метрика |
| --- | --- |
| RPS по роутеру и сервису (кабинет, `/api/*`, трансляция браузера, `*.pages`, Grafana) | `rate(traefik_router_requests_total[5m])` [П] |
| Коды: 2xx/3xx/4xx/5xx, отдельно 401/403/404/429/499/502/504 | `traefik_service_requests_total{code}` [П] |
| Задержка p50/p95/p99 по сервису | `traefik_service_request_duration_seconds_bucket` [П]. SSE (`/api/tasks/*/stream`) и WebSocket трансляции — отдельным роутером, иначе многоминутные соединения портят квантили |
| Методы | метка `method` [П] |
| Размеры запроса и ответа: p95 и сумма байт в секунду | `traefik_*_requests_bytes_total`, `traefik_*_responses_bytes_total` [П] |
| Открытые соединения по входу (долгоживущие SSE и WS) | `traefik_open_connections{entrypoint,protocol}` [П] |
| Повторы к бэкенду, здоровье серверов сервиса | `traefik_service_retries_total`, `traefik_service_server_up` [П] |
| Срок сертификатов `raditi.ru`, `*.pages.raditi.ru`, `grafana` | `traefik_tls_certs_not_after` [П]; закрывает отдельную задачу M9 «срок сертификата» |
| Версии TLS и шифры | метки `tls_version`, `tls_cipher` [П] |
| **Параметры запросов уровнем глубже** (см. §4) | маршрут приложения, процедура tRPC, размер загрузок, user-agent и боты [П+] |

### 3.2. «Сервер»

| Панель | Метрика (node_exporter) |
| --- | --- |
| CPU: user/system/iowait/**steal** | `node_cpu_seconds_total` — steal на виртуалке Selectel показывает соседей по гипервизору |
| Load против 4 vCPU | `node_load1/5/15` |
| **PSI** — давление CPU, памяти и ввода-вывода | `node_pressure_*_waiting_seconds_total`: на одной ВМ это лучший ранний сигнал, что песочницы и браузер вытесняют остальных |
| Память: available, cache, swap | `node_memory_*` |
| OOM kill | `node_vmstat_oom_kill` |
| Диск: место и **прогноз заполнения в днях** по `/`, `/var/lib/docker`, тому SeaweedFS, тому PostgreSQL, journald | `node_filesystem_avail_bytes`, `predict_linear` |
| Диск: util, латентность, IOPS | `node_disk_*` |
| Сеть: трафик, ошибки и сбросы по интерфейсам, `raditi0` | `node_network_*` |
| conntrack (NAT песочниц и браузера) | `node_nf_conntrack_entries / _limit` |
| Дескрипторы файлов | `node_filefd_allocated` |
| **Время**: синхронизация и смещение | `node_timex_sync_status`, `node_timex_offset_seconds` — без точного времени ломаются TLS, HMAC карточек и окна пула |
| systemd: упавшие юниты `raditi-*`, `openbao`, `docker`, `nftables` | `node_systemd_unit_state{state="failed"}` (коллектор systemd, фильтр юнитов) |
| Последний успешный бэкап PostgreSQL и снапшот Vault, ori-ports, пул telegram-proxy | textfile-коллектор: скрипты пишут `raditi_backup_last_success_timestamp_seconds{kind}`, `raditi_ori_ports_last_success_timestamp_seconds`, `raditi_telegram_proxy_pool_size` [П+] |

### 3.3. «Контейнеры»

cAdvisor с `--docker_only`, `--housekeeping_interval=30s` и выключенными тяжёлыми коллекторами (`disk`, `diskIO` для томов, `tcp`, `udp`, `process`).

- CPU каждого сервиса против его `cpus` из compose, троттлинг (`container_cpu_cfs_throttled_periods_total`).
- Память против `mem_limit`, working set, OOM-события (`container_oom_events_total`).
- Перезапуски: `changes(container_start_time_seconds[1h])`.
- Сеть по контейнерам.
- **Песочницы и браузерные контейнеры — только агрегатом** по префиксу ярлыка (`io.raditi.sandbox.`, `io.raditi.browser.`, `io.raditi.gateway.`): `sum by (kind)`, без id контейнера в итоговых рядах (правило записи), иначе кардинальность растёт с каждым ходом.

### 3.4. «PostgreSQL»

postgres_exporter плюс `pg_stat_statements`. В production нужен `shared_preload_libraries` — один перезапуск базы в окне выкладки; в dev это уже есть в `perf-verify`.

| Панель | Зачем |
| --- | --- |
| Соединения по `application_name` и состоянию против `max_connections` | Prisma-пулы web, core, llm, mcp, Grafana. **Нужно** задать `application_name=<app>` в `DATABASE_URL` каждого приложения, иначе всё видно как `raditi` |
| `idle in transaction` и самая длинная транзакция | Висящие транзакции держат блокировки и мешают vacuum |
| Ожидания блокировок, deadlocks | `pg_locks`, `pg_stat_database_deadlocks` |
| TPS: commit и rollback | Рост rollback — признак ошибок приложений |
| Cache hit ratio | Должна быть больше 99 % |
| Temp files и temp bytes | Тяжёлые сортировки в аналитике и Grafana |
| Размер базы и топ-10 таблиц, рост за сутки | `task_events`, `outbox_events`, `llm_calls`, `token_usage`, `turn_raw_logs`, `artifact_ops`, `web_page_reads` |
| Мёртвые строки и последний autovacuum горячих таблиц | Bloat очередей и журналов |
| WAL в секунду, checkpoints (по требованию против по времени) | Нагрузка на диск |
| **Топ запросов** по total time, mean time и вызовам | `pg_stat_statements` — главный инструмент поиска медленного |
| Роль `raditi_analytics` и `raditi_ops`: длительность и таймауты | Дашборды не должны грузить базу |

### 3.5. «Очереди и Redis»

- Redis: память против `maxmemory`, вытеснения (должно быть 0 — BullMQ теряет задания), команды в секунду, клиенты, задержка (`redis_exporter`) [П].
- **BullMQ по очередям** (`agent-turns`, `artifact-edits` и остальные): waiting, active, delayed, failed, возраст самого старого waiting-задания [П+] — gauge в `core` (`raditi_queue_jobs{queue,state}`, `raditi_queue_oldest_waiting_seconds{queue}`) раз в 15 с через `Queue.getJobCounts`.
- Outbox: pending, возраст самого старого, попытки, `lastError` по типу [S] и gauge [П+] для алерта.
- Расписания: запуски по статусу, опоздание `startedAt − dueAt`, пропуски `missedCount` [S].

### 3.6. «Ходы агента»

Сердце сервиса: от сообщения клиента до ответа.

| Панель | Источник |
| --- | --- |
| Задачи по статусам spec §7 (`queued`…`cancelled`) | `raditi_tasks{status}` [П+] — gauge в `core`, правило уже на него ссылается |
| Возраст самой старой `queued` | `raditi_task_oldest_queued_age_seconds` [П+] (алерт 10 минут, spec §19) |
| Ожидание в очереди: `queued → running`, p50/p95 | [S] из `tasks`/`task_events`; [П+] гистограмма `raditi_turn_queue_wait_seconds` |
| Подготовка: песочница и восстановление снимка | [П+] `raditi_turn_prepare_seconds{phase="sandbox_start\|snapshot_restore\|warm_hit"}` |
| Длительность хода p50/p95/p99 по `kind` и классу модели | [S] `task_turns.startedAt → finishedAt`; [П+] гистограмма |
| Исходы: done, failed, cancelled, rolled_back; доля в час | [S] |
| **Причины отказа**: топ `failureReason`, исходы `TurnAssignment.outcome` | [S] |
| Повторы: `attempt > 1`, `recoveryAttempts`, истёкшие аренды (`deadlineAt`) | [S] |
| Шаги модели, максимальный контекст, сбойные вызовы инструментов, доля неудачных исследований | `raditi_turn_model_steps`, `raditi_turn_max_context_tokens`, `raditi_turn_bad_tool_run`, `raditi_turn_research_failed_ratio` [П] |
| Вызовы инструментов агента по имени и результату | [П+] `raditi_tool_calls_total{tool,ok,code}` — имя инструмента из закрытого списка |
| Ждут клиента и карточку (`awaiting_user`, `awaiting_approval`) и сколько | [S] |
| Сырые логи хода: сегменты, отброшенные строки и байты | `raditi_turn_raw_log_*` [П] |
| Аудит утверждений | `raditi_claims_audit_*` [П] |
| Быстрые правки артефактов (план 98): очередь, длительность, исход | [П+] |

### 3.7. «Песочница»

| Панель | Источник |
| --- | --- |
| Раннер жив: последний опрос `core`, версия | [П+] `raditi_runner_last_seen_timestamp_seconds{runner}` в `core` (раннер и так ходит в API `core`; своего порта у раннера не открываем) |
| Активные песочницы и предел | [П+] gauge от раннера через отчёт в `core` и [П] cAdvisor по ярлыку |
| **Тёплый пул** (план 93): размер, попадания и промахи | [П+] `raditi_runner_warm_pool{state}`, `raditi_runner_warm_total{result="hit\|miss"}` |
| Старт песочницы p95, создание контейнера, docker exec | [П+] гистограммы `raditi_sandbox_start_seconds`, `raditi_sandbox_exec_errors_total{reason}` (план 95) |
| Снимки сессии: сохранение и восстановление, длительность, размер, ошибки S3 | [П+] `raditi_snapshot_seconds{op}`, `raditi_snapshot_bytes`, `raditi_snapshot_errors_total{op}` |
| CPU, память, троттлинг и OOM песочниц — агрегатом | cAdvisor [П] |
| gVisor изнутри: syscalls, ошибки | `runsc --metric-server` [П+] — проверить на сервере, совместимо ли с текущим запуском `runsc` |
| Watchdog: убранные контейнеры по виду (sandbox, lease, gateway, preview, browser) | [П+] textfile или счётчик в отчёте; рост = утечки контейнеров |
| **Выход в сеть**: разрешено и запрещено шлюзом и `client-egress` по причине | [П+] `raditi_sandbox_egress_total{decision,reason}` — без хоста в метке, хосты — в журнале |
| Место: `/var/lib/docker`, образы, тома песочниц | node_exporter [П] |
| Pull и размер образа песочницы | [П+] при обновлении образа |

### 3.8. «Облачный браузер»

| Панель | Источник |
| --- | --- |
| Сессии и зрители против предела | `raditi_browser_sessions`, `raditi_browser_viewers` [П] |
| Запуск сессии p50/p95 (`createdAt → readyAt`) | [S] `browser_sessions`; [П+] гистограмма в воркере |
| Длительность сессии, причины закрытия (`closeReason`), `errorCode` | [S] |
| **Просьбы о помощи** (капча, вход): доля сессий с `helpReason`, по причине | [S] |
| Передачи управления клиенту (`controlEpoch`) | [S] |
| Действия агента по инструменту и результату, ошибки | `raditi_browser_actions_total{tool,result}` [П] |
| Задержка действия по инструменту | [П+] гистограмма `raditi_browser_action_seconds{tool}` |
| Трансляция: кадры отправлены и сброшены по причине, время кадра | `raditi_browser_frames_*`, `raditi_browser_stream_*_seconds` [П] |
| Память и CPU Chromium — агрегатом по `io.raditi.browser.` | cAdvisor [П] |
| Чекпоинты (`browser_checkpoints`): сохранения и размер | [S] |
| Поиск в вебе: вызовы, статус, `latencyMs` p95 | [S] `web_search_calls` |
| Чтение страниц: коды ответа, `busy`, `ms` p95, байты, топ доменов по ошибкам (в SQL, не в метках) | [S] `web_page_reads` |

### 3.9. «Модель и шлюз llm»

| Панель | Источник |
| --- | --- |
| Запросы, отказы по причине, завершённые, активные | `raditi_llm_*_total`, `raditi_llm_active_requests` [П] |
| Окна пула и аккаунтов, ошибка прогноза окна | `raditi_llm_pool_window_remaining_ratio`, `raditi_llm_account_window_*`, `raditi_llm_window_projection_error_ratio` [П] |
| Отказы окон пространств | `raditi_workspace_window_refusals_total` [П] |
| **До первого токена и полная длительность** по бэкенду и модели | [П+] гистограммы `raditi_llm_ttft_seconds`, `raditi_llm_request_seconds{backend,model}` |
| Статусы и коды провайдера (`zai_<код>`), сигналы | [П+] `raditi_llm_upstream_total{backend,status,signal}`; [S] `llm_calls.upstreamStatus`, `signal` |
| **Параметры запросов к модели**: размер запроса (`requestBytes`), оценка входных токенов, размер ответа, токены вход/выход/кэш в секунду | [S] `llm_calls`, `token_usage` (распределения, p95); [П+] счётчики токенов без идентификаторов |
| Расход без usage, поздний учёт, сбой записи | `raditi_llm_estimated_total`, `raditi_llm_usage_late_total`, `raditi_llm_persistence_failed_total` [П] |
| Канал до `api.z.ai`: соединения, keepalive (план 94), ошибки TLS | [П+] и blackbox из сети `llm` |

### 3.10. «Приложения»

По каждому из web, core, llm, browser (метрики по умолчанию `@prometheus-io/client`) [П]:

- event loop lag p99, heap used против лимита контейнера, GC, активные handles, перезапуски процесса;
- web: **процедуры tRPC** — RPS, ошибки по коду, p95 по `procedure` (имя из роутера, кардинальность конечная) [П+]; активные SSE-потоки задач [П+]; вебхуки (Telegram, ЮKassa, git, расписания) — принято, отклонено по причине [П+];
- core: уведомления и письма — отправлено и ошибки по каналу [П+]; Telegram `getUpdates` — успех, ошибка, пул прокси [П+]; очистка (`raditi_retention_swept_total`), продление подписок, учётные данные шлюза [П];
- mcp и preview: пока только blackbox `/health`; метрики им не нужны, пока нет инцидентов.

### 3.11. «Хранилища и Vault»

- SeaweedFS: запросы S3 по типу, ошибки, задержка, место по томам, размер бакетов `raditi-*` [П]; размер бакета — [П+] раз в час из `core`, если SeaweedFS его не отдаёт.
- OpenBao: `vault_core_unsealed` (запечатан — всё стоит), задержка запросов, ошибки, число токенов и аренд, срок TLS-сертификата внутреннего CA [П].
- Ошибки обращения приложений к Vault и S3 [П+] — по одному счётчику `raditi_dependency_errors_total{dep}`.

### 3.12. «Внешние зависимости» (blackbox)

`raditi.ru` и `/api/health` снаружи (через край), случайная `*.pages`, `api.z.ai` из сети `llm`, API ЮKassa, Telegram через прокси, SMTP, DNS reg.ru. Для каждой — доступность, время ответа по фазам (DNS, TLS, первый байт) и срок сертификата.

## 4. Параметры запросов — на каком уровне что видно

Понимаю «параметры запрашиваемых» как «что и как у нас запрашивают». Уровней три, и у каждого своя цена:

1. **Метрики Traefik** — роутер, сервис, метод, код, задержка, байты, TLS. Дёшево, есть сразу. Пути там нет.
2. **Метрики приложений с шаблоном маршрута** — `route` из App Router (`/api/tasks/[id]/stream`, не настоящий путь) и `procedure` tRPC. Кардинальность конечная, точно видно, какая процедура медленная. Делается в `web` одним middleware и обёрткой tRPC [П+].
3. **Журнал доступа** — настоящие пути, user-agent, боты, сканеры, 429 по IP. Query-параметры и заголовки Traefik уже отбрасывает. Сейчас журнал только в journald; для дашбордов нужен Loki (этап 3). IP-адрес — персональные данные (152-ФЗ): в Loki хранить без IP или с хешем подсети, 14 дней.

У модели параметры запроса (размер, токены, модель, бэкенд, длительность) — в `llm_calls` и `token_usage` [S] плюс гистограммы шлюза [П+].

## 5. Алерты

**Критично** (почта сразу, Telegram вторым каналом) и **важно** (почта, сводкой).

| Алерт | Условие | Уровень |
| --- | --- | --- |
| Сервис или проба упали | `up == 0` или `probe_success == 0` 2 мин | Критично |
| OpenBao запечатан | `vault_core_unsealed == 0` | Критично |
| Задача в очереди дольше 10 мин | `raditi_task_oldest_queued_age_seconds > 600` | Критично |
| Раннер молчит | нет опроса дольше 2 мин | Критично |
| 5xx на краю | доля > 2 % 5 мин при RPS > 0,2 | Критично |
| Диск кончится за 3 дня / свободно < 10 % | `predict_linear` / `avail` | Критично / важно |
| OOM kill | рост `node_vmstat_oom_kill` или `container_oom_events_total` | Важно |
| Память: PSI some > 20 % 10 мин, available < 10 % | — | Важно |
| Steal > 20 % 15 мин | соседи на гипервизоре | Важно |
| Время рассинхронизировано | `node_timex_sync_status == 0` или смещение > 0,5 с | Критично |
| Сертификат истекает < 14 дней | Traefik и blackbox | Важно (7 дней — критично) |
| PostgreSQL: соединения > 80 %, транзакция > 5 мин, deadlock | — | Важно |
| Бэкап старше 26 ч | textfile | Критично |
| Redis: вытеснения > 0, память > 85 % | — | Критично / важно |
| BullMQ: failed растёт, waiting старше 5 мин | — | Важно |
| Outbox: pending старше 10 мин | — | Важно |
| Доля `failed` ходов > 20 % за час | при числе ходов ≥ 5 | Важно |
| Браузер: сессии на пределе 10 мин; запуск p95 > 30 с | — | Важно |
| Шлюз: окно пула < 20 %, неделя аккаунта > 85 %, лимиты кончились, учёт не записан | уже есть в dev-правилах | Критично / важно |
| Шлюз: p95 до первого токена > 30 с, 5xx провайдера | — | Важно |
| Юнит `raditi-*` упал (ori-ports, telegram-proxy) | systemd | Важно |
| Контейнер перезапускается > 3 раз в час | cAdvisor | Важно |

Убрать из правил `DeployFailed` и `DeployRolledBack` (`/release` удалён, план 83).

Доставка — Alertmanager. Канал — Telegram через прокси хоста (§9, решение этапа 1): SMTP у платформы нет, письма уходят через API Sendsay. Почта — вторым каналом позже, через `core`. И нужен «сторож сторожей»: внешний пинг `Watchdog`-алерта (dead man's switch) — открытый вопрос В3.

## 6. Ресурсы и безопасность

Оценка памяти на 8 ГБ ВМ: Prometheus ~400–600 МБ (≈50–80 тыс. рядов, 30 дней, 2–4 ГБ диска), cAdvisor ~150 МБ, Alertmanager, node-/postgres-/redis-/blackbox-exporter — по 20–40 МБ. Всего ≈0,8 ГБ. Перед выкладкой сверить запас по сумме `mem_limit` compose и реальному working set: если его нет, cAdvisor — первый кандидат на отказ (контейнеры частично видны через node_exporter и `/sys/fs/cgroup`).

- Prometheus и экспортёры — только внутренние сети (`metrics-edge` уже есть), не публикуются; node_exporter — на `10.10.0.10`, снаружи закрыт `raditi-host.nft`.
- `METRICS_TOKEN` — из Vault через `credentials_file` (рендер `platform-secrets.mjs`), не в файле конфигурации выпуска.
- Grafana получает источник Prometheus во внутренней сети. Папка «Техника» рядом с «Бизнесом»; дашборды — файлы выпуска, как в плане 110.
- Образы закреплены по digest, телеметрии наружу нет (как у Grafana).
- Кардинальность: метки только из закрытых списков (статус, инструмент, причина, бэкенд, модель). Правило записи схлопывает cAdvisor по песочницам и браузеру. Тест на конфиг в духе `monitoring.test.mjs` проверяет, что в метках нет `id`.

## 7. Этапы

**Этап 1 — без нового кода в приложениях** (инфраструктура и SQL):

1. В `infra/server`: Prometheus, Alertmanager, node_exporter (с textfile и systemd), cAdvisor, postgres_exporter, redis_exporter, blackbox; scrape Traefik `:9000`, приложений, SeaweedFS, OpenBao.
2. `application_name` в `DATABASE_URL` приложений; `pg_stat_statements` в production.
3. Миграция с представлениями `ops_*` (ходы, исходы и причины, браузерные сессии, поиск, чтения страниц, outbox, расписания, вызовы модели — распределения), права на них — роли `raditi_analytics`.
4. Textfile-метрики из `dump-db.sh`, `ori-ports.sh`, `telegram-proxy.mjs`, watchdog.
5. Дашборды: «Обзор», «Край», «Сервер», «Контейнеры», «PostgreSQL», «Хранилища и Vault», «Внешние зависимости», SQL-части «Ходов», «Песочницы» и «Браузера».
6. Алерты из §5, у которых есть метрики; удалить правила `/release`.

**Этап 2 — инструментирование** ([П+]):

1. `core`: `raditi_tasks`, `raditi_task_oldest_queued_age_seconds`, очереди BullMQ, outbox, гистограммы ожидания, подготовки и длительности хода, вызовы инструментов, отчёт раннера (живость, тёплый пул, старт, снимки, exec, выход в сеть), уведомления и Telegram.
2. `web`: `route` и `procedure` tRPC, SSE, вебхуки.
3. `llm`: время до первого токена, длительность, статусы провайдера, токены.
4. `browser`: длительность запуска сессии и действия.
5. Проверка `runsc --metric-server`.

**Этап 3 — логи** (отдельное решение): Loki и Alloy из journald на 14 дней, без IP; панели журнала доступа (пути, user-agent, боты) и переход от алерта к логам. Трассировка задачи от сообщения до ответа — остаток M9, отдельный план.

## 8. Вопросы владельцу (с решением по умолчанию)

- **В1.** Хранить метрики 30 дней на этом же сервере? По умолчанию — да, 30 дней, локальный диск.
- **В2.** Канал алертов? Решено в этапе 1: Telegram через прокси хоста — бота и чат задаёт владелец (`platform-secrets.mjs set app/alertmanager …`); почта — позже, через `core`.
- **В3.** Внешний «сторож сторожей» (если упал весь сервер, Alertmanager молчит)? По умолчанию — бесплатный пинг-сервис с российским размещением, раз в 5 минут; выбор сервиса — за владельцем.
- **В4.** Логи (этап 3)? По умолчанию — откладываем до первого инцидента, где не хватило journald. Владелец 02.12.2026: делать — сделано, §11.
- **В5.** Писать ли `User-Agent` в журнал запросов Traefik ради панелей ботов и клиентов? Он попадёт и в journald на 90 дней рядом с адресом. По умолчанию — нет.

## 9. Этап 1 — отчёт (01.12.2026)

Сделано без изменения кода приложений:

- **Сервер** (`infra/server/docker-compose.server.yml`): Prometheus 3.15, Alertmanager 0.35, node-exporter 1.12, cAdvisor 0.60, postgres-exporter 0.20, redis_exporter 1.92, blackbox 0.28 — образы по digest в `env.example`, ни одного опубликованного порта. Сети: `metrics` (Prometheus, Grafana, Alertmanager, экспортёры), по одной внутренней сети Prometheus с web и с core (`metrics-web`, `metrics-core`) — web по-прежнему не делит сеть с core, — `metrics-pg`, `metrics-redis`, мост `rd-metrics` к частному адресу (публичные адреса закрыты `raditi-host.nft`) и `rd-probe` для проб. SeaweedFS отдаёт метрики на `:9324`. Grafana — 512 МБ и сеть `metrics`.
- **Конфиги** (`infra/server/prometheus`): 15 заданий сбора, 9 проб, 15 сводок (сервисы compose; песочницы, шлюзы, аренды и сессии браузера — суммой по виду; край без SSE и WebSocket) и 34 алерта. `promtool`, `amtool` и blackbox их принимают; все 201 выражение дашбордов разбираются Prometheus.
- **PostgreSQL**: `pg_stat_statements` (загрузка при старте, `track=top`), роль `raditi_monitor` (`pg_monitor`, только чтение, 3 соединения, 10 с) и схема `monitoring` в `init-roles.sh`; `application_name` в `DATABASE_URL` каждого приложения. Миграция `20261202090000_ops_views`: 12 представлений `ops_*`, все 37 SQL-запросов дашбордов выполняются от `raditi_analytics`, к таблицам у неё доступа нет.
- **Redis**: пользователь `exporter` — INFO и длины ключей `bull:*`; проверено вживую: `LLEN` можно, `LRANGE` и `DEL` — `NOPERM`. Глубина очередей BullMQ видна без кода в `core`.
- **Хост**: textfile `/var/lib/raditi/metrics` — `dump-db.sh` и `ori-ports.sh` отмечают успех; прокси Telegram отвечает на `GET /metrics` (пул, туннели, отказы).
- **Grafana**: источник «Prometheus» и папка «Техника» — 13 дашбордов из `grafana/tech-dashboards.mjs` (их JSON в репозитории не хранится, его пишет выкладка — план 115, опция A): «Обзор», «Край (Traefik)», «Сервер», «Контейнеры», «PostgreSQL», «Очереди и Redis», «Ходы агента», «Песочница», «Облачный браузер», «Модель и шлюз llm», «Приложения», «Хранилища и Vault», «Внешние зависимости».
- **Выкладка**: `deploy.sh` создаёт каталог textfile, проверяет и загружает `raditi-host.nft`, один раз перезапускает Redis с пользователем экспортёра, передаёт пароль `raditi_monitor` в `init-roles.sh`, рендерит секреты мониторинга и пересоздаёт его вместе с Grafana.
- Из dev-правил убраны алерты `/release` (`raditi_deploys_total`).

Решения этапа (по умолчанию, указание владельца):

- **Одна роль чтения.** `ops_*` читает `raditi_analytics`, а не отдельная `raditi_ops`: тот же доступ (только представления, только чтение), без второго пароля и второго источника Grafana.
- **Алерты — в Telegram.** У платформы нет SMTP (письма — API Sendsay), а прокси Telegram уже есть: Alertmanager ходит через него. Пока владелец не задал бота и чат, алерты видны только в Grafana.
- **Ожидание хода** считается от первого сообщения клиента (`feed.request`), на которое ход отвечает, до старта хода: строка `task_turns` создаётся в момент старта, и её `created_at` об ожидании ничего не говорит (на проде — 0 у всех ходов). Медиана на проде — около 0,5 с.
- **Алерта «бэкап старше суток» нет**: ежедневного бэкапа базы на сервере нет — только дамп `dump-db.sh` перед миграциями выкладки (spec §19 требует ежедневных бэкапов в `raditi-platform`). «Сервер» показывает возраст последнего дампа. Ежедневный бэкап — отдельная задача.

Проверить на сервере после первой выкладки:

- cAdvisor и контейнеры под `runsc`: видны ли песочницы и сессии браузера в `raditi:kind_containers`.
- Имена контейнеров песочниц и сессий браузера в рядах cAdvisor заменены коротким id Docker.
- Проба Telegram раз в 30 с идёт через бесплатные прокси; если она заметно портит их пул — реже.

Исправлено по проверке на соответствие spec (`spec-reviewer`, 01.12.2026), до коммита:

- **Пароли в `pg_stat_statements`.** PostgreSQL не заменяет на `$1` литерал `PASSWORD '…'` служебных команд, а `init-roles.sh` на каждой выкладке выполняет `ALTER ROLE … PASSWORD`: текст попал бы в представление, в метку `query` экспортёра и на дашборд. Теперь `pg_stat_statements.track_utility=off`, а Prometheus вдобавок отбрасывает ряды, в тексте которых есть `password`, `secret` или `token`. На проде библиотека ещё не загружалась — собирать было нечего.
- **id задач в метках cAdvisor.** Контейнеры песочниц и браузера названы по задаче и сессии (`raditi-turn-<задача>-…`, `raditi-browser-<сессия>-…`); метка `name` у контейнеров вне compose заменяется коротким id Docker до записи.
- **`core` и `llm` не собираются.** Их `METRICS_TOKEN` открывает и управляющий канал `core` → `llm`; spec §19 и roadmap M9 требуют отдельного токена канала до второго держателя. Первый пункт этапа 2 — `LLM_CONTROL_TOKEN` в `core` и `llm`, затем сбор их метрик. До тех пор панели «Ходов агента» и «Модели и шлюза llm» на метриках `core` и `llm` пустые, SQL-панели работают.
- Пользователь Redis `exporter` — без `SLOWLOG GET` (его аргументы — данные заданий). Сообщение Telegram — только состояние, уровень и текст алерта. Мост `rd-metrics` — только `10.10.0.10` и подсети Docker.

Оставлено как есть, решение за владельцем: метка `account` у `raditi_llm_account_window_*` и алерта `LlmAccountWeekHigh` (код был до этого плана; spec §19 запрещает ярлыки аккаунтов в метках — в Telegram она теперь не уходит).

Этап 2 (код приложений) — §7, первым пунктом — отдельный токен управляющего канала `core` → `llm`.

## 10. Этап 2 — отчёт (02.12.2026)

Сделано в ветке `feat/tech-metrics-code` поверх этапа 1 (`feat/tech-dashboards`, миграция `ops_*` переименована в `20261202090000_ops_views`: в `main` появилась другая миграция с тем же временем).

**Токен управляющего канала.** `LLM_CONTROL_TOKEN` — свой Bearer у `POST /internal/subscriptions/probe`, один у `core` и `llm`. В production он обязателен (если задан `LLM_CONTROL_URL`), не короче 32 знаков и не равен `METRICS_TOKEN` (`llmControlTokenProblem` в `@repo/observability`). `METRICS_TOKEN` `llm` больше канал не открывает — тест шлюза это проверяет. На сервере токен создаёт `platform-secrets.mjs seed` в `app/core`, рендер кладёт его только в `core` и `llm`. Prometheus получил `core-token` (`METRICS_TOKEN` из `app/core`) и собирает `core:8081` (сеть `metrics-core`) и `llm` на `10.10.0.10:8084`. `deploy.sh` теперь рендерит и пересоздаёт `llm` вместе с web и `core`: раньше `llm` выкладывался со старым `app.env`, без нового токена он бы в production не стартовал. Обновлены `llm-preflight.mjs` раскладки `infra/app`, примеры секретов, стенды и spec (§5, §15, §19; вопрос §20 закрыт).

**Метрики в коде.** Метки — только из закрытых списков, без id; у каждого набора свои тесты.

| Где | Метрики |
| --- | --- |
| `core`, раз в 15 с (только с `BACKGROUND_JOBS`) | `raditi_tasks{status}` — все 11 статусов spec §7, точный счёт; `raditi_task_oldest_queued_age_seconds` (по `updated_at`: задача, которую придержал `waitForAgents`, выглядит моложе); `raditi_queue_jobs{queue,state}`, `raditi_queue_oldest_waiting_seconds{queue}` — 12 очередей BullMQ; `raditi_outbox_pending`, `raditi_outbox_oldest_pending_seconds` |
| `core`, по событию | `raditi_outbox_deliveries_total{type,result}` (`type` — очередь из закрытого списка или `other`); `raditi_turn_duration_seconds{outcome}` (completed, failed, cancelled; с подготовкой); `raditi_turn_queue_wait_seconds`; `raditi_tool_calls_total{tool,ok}` (из аудита хода, отменённые ходы не входят); `raditi_notifications_total{channel,result}` (email, push, telegram); `raditi_telegram_updates_total{result}`; `raditi_artifact_edits_total{result}`, `raditi_artifact_edit_seconds` |
| `core`, раннер и снимки | `raditi_runners_connected`, `raditi_runner_last_seen_timestamp_seconds` (0 до первого опроса); `raditi_sandbox_start_seconds{result}` (команда подготовки → `created`); `raditi_sandbox_warm_total{result}` (попадание — контейнер прошлого хода той же сессии); `raditi_turn_prepare_seconds{phase}` (`sandbox_start`, `workspace` — импорт бандла, восстановление снимка и файлы на раннере); `raditi_snapshot_seconds{op,result}`, `raditi_snapshot_bytes{op}`, `raditi_snapshot_errors_total{op,reason}`; `raditi_sandbox_exec_errors_total{reason}` |
| `web` | `raditi_trpc_calls_total{procedure,type,code}`, `raditi_trpc_duration_seconds` (процедура сверяется с роутером, иначе `unknown`); `raditi_http_requests_total{route,method,status}`, `raditi_http_request_duration_seconds` — все 35 маршрутов `app/api` кроме health и metrics, `route` — шаблон App Router (тест сверяет список с файлами); `raditi_sse_streams{stream}`; `raditi_webhooks_total{source,result}` |
| `llm` | `raditi_llm_ttft_seconds{backend,model}`, `raditi_llm_request_seconds{backend,model,outcome}`, `raditi_llm_upstream_total{backend,status,signal}` (каждый ответ провайдера, повторы «занят» тоже), `raditi_llm_tokens_total{backend,model,kind}` (только то, что сообщил провайдер); `model` — из `chatModels` и моделей картинок, иначе `other` |
| `browser` | `raditi_browser_session_start_seconds{result}`, `raditi_browser_action_seconds{tool}`, `raditi_browser_sessions_closed_total{reason}` |

**Метка `account` (замечание проверки на соответствие spec).** С началом сбора `llm` ряды `raditi_llm_account_window_used_credits` и `raditi_llm_account_window_limit_credits` с ярлыком аккаунта пула попали бы в Prometheus на 30 дней (spec §19 это запрещает). По умолчанию задание `llm` отбрасывает их при сборе, а алерт `LlmAccountWeekHigh` заменён на `LlmPoolWeekLow`: в недельном окне пула свободно меньше 15 %. Аккаунт, который упёрся в неделю, оператор видит в `llm:usage`. В dev-правилах метка осталась: там Prometheus локальный. Это закрывает вопрос §9.

**Дашборды и алерты.** На «Обзор», «Ходы агента», «Очереди и Redis», «Песочница», «Облачный браузер», «Модель и шлюз llm» и «Приложения» добавлены панели этих метрик; все 240 выражений PromQL дашбордов разбирает `promtool`. Новые алерты: `TaskQueuedTooLong` и `RunnerSilent` (критично; раннер молчит больше 2 минут или раннеров нет), `QueueWaitingTooLong`, `OutboxStuck`, `SnapshotErrors`, `BrowserStartSlow`, `LlmFirstTokenSlow`, `LlmProviderErrors`, `LlmPoolWeekLow` вместо `LlmAccountWeekHigh` (важно). На «Песочнице» — тёплый пул и выход в сеть по исходу, подготовка хода — по пяти фазам.

**`runsc --metric-server`** (решение по умолчанию подтверждено 02.12.2026: не включаем). На сервере `runsc release-20261102.0`, подкоманда `metric-server` есть. Включение — флаг `--metric-server` в `runtimeArgs` `/etc/docker/daemon.json` и перезагрузка Docker; ряды помечены id песочниц — их пришлось бы схлопывать правилом записи. Решение по умолчанию: пока не включаем, CPU, память и OOM песочниц даёт cAdvisor; включить — отдельным шагом на хосте, если понадобятся syscalls gVisor.

**Метрики со стороны раннера** (доделано 02.12.2026 тем же этапом). Протокол раннера получил два необязательных поля, `core` принимает раннер и без них:

- отчёт `prepared` — `timings` (`bundleMs`, `restoreMs`, `filesMs`, каждое до часа): `core` пишет их в `raditi_turn_prepare_seconds{phase}` фазами `bundle_import`, `snapshot_restore`, `files` рядом с `sandbox_start` и `workspace`;
- опрос — `stats`: тёплый пул (`warm: {idle, limit}` → `raditi_sandbox_warm_pool{state}`) и накопленные с начала сессии раннера исходы выхода в сеть (`egress` → `raditi_sandbox_egress_total{result}`). Исходы — закрытый список `sandboxEgressResults` в `@repo/domain`, контрактный тест держит его равным тому, что пишет прокси.

Счёт выхода в сеть: прокси выхода клиента в контейнере шлюза считает свои записи журнала только по исходу и не чаще раза в секунду атомарно пишет `/run/raditi-gateway/egress.json` в свой tmpfs — песочница до него не достаёт, новых портов нет. Раннер читает файл через `docker exec cat` раз в 60 с и ещё раз перед удалением шлюза (`archive` Docker не читает tmpfs). Двойного счёта нет: раннер прибавляет только рост по каждому шлюзу, `core` — только рост по каждой сессии раннера, а первые числа сессии берёт за базу: `core` перезапускается на каждой выкладке, раннер — нет. Новый раннер со старым `core` строгая схема опроса отвергла бы, но на сервере `core` всегда выкатывается раньше раннера (`depends_on`). Прокси пишет файл не чаще раза в секунду и при выходе не дописывает: последняя секунда перед удалением шлюза может не попасть в счёт. Чтение ограничено и по времени ожидания самой команды: файл, подменённый FIFO, не оставит в раннере бесконечного опроса Docker (замечание проверки на соответствие spec).

**Проверки.** `typecheck`, `lint` и `test` пакетов `core`, `web`, `llm`, `browser`, `@repo/trpc`, `@repo/observability`; `pnpm check-architecture`, `pnpm check-env`; `pnpm test:infra` (667 тестов, 0 упавших); `promtool` (42 алерта, 15 сводок, 240 выражений дашбордов); Prettier.

Проверить после выкладки: `raditi_sandbox_egress_total` растёт во время хода с выходом в интернет (чтение `egress.json` через `docker exec` проверено только на поддельном Docker); у `raditi_turn_prepare_seconds` есть фазы `bundle_import`, `snapshot_restore`, `files`. И ещё: Prometheus достаёт `llm` через шпильку (`up{job="llm"} == 1`; иначе — источник не в `LLM_GATEWAY_CLIENTS`); `core` отдаёт `raditi_tasks` (сборщик работает только в процессе с `BACKGROUND_JOBS`); после первого опроса раннера `RunnerSilent` не горит.

## 11. Этап 3 — логи, отчёт (02.12.2026)

Запрос владельца от 02.12.2026 «делай этап 3». Решения — по умолчанию (§8, В4: логи без IP, 14 дней).

**Что стоит на сервере.** Два сервиса в `docker-compose.server.yml`, оба на внутренней сети `logs` (Alloy пишет, Grafana и Prometheus читают), без опубликованных портов, образы по digest:

- **Alloy** v1.22.0 читает journald хоста: `/var/log/journal` и `/etc/machine-id` только на чтение, больше ничего от хоста, без сокета Docker; root без единой capability (файлы журнала принадлежат root); `--disable-reporting`. 256 МБ.
- **Loki** 3.6.21 — один процесс, файлы на томе `loki-data`, хранение 336 ч (14 дней, компактор с `retention_enabled`), без отчётов наружу. 512 МБ.

Сам journald не тронут: он хранит свои 90 дней, и из него читает сборщик ОРИ.

**Что попадает в Loki** (`infra/server/alloy/config.alloy`):

- метки — `service` (сервис compose) или `unit` (службы `raditi-*`, сам Docker, containerd, ядро; только строкам без контейнера — драйвер Docker пишет строки всех контейнеров от имени `docker.service`), у строк журнала запросов — `status_class`. Имени контейнера в метках нет. Контейнеры не из compose (чужие, разовые `docker run`), ssh и cron не собираются. Песочницы, шлюзы и сессии браузера пишут драйвером `local`, не в journald, — в Loki их нет. Приоритета journald тоже нет: Docker пишет весь stderr как `err`, уровень Loki определяет по тексту строки (`detected_level`);
- журнал запросов Traefik — список разрешённых полей, собранный заново в строку logfmt: метод, путь, статус, время (мс), размер, роутер, хост, протокол. Адрес и порт клиента и ключ факта ОРИ (`X-Raditi-Fact`) остаются в journald. В пути query срезается, почта (и `%40`) → `:email`, UUID → `:id`, любой сегмент от 20 знаков → `:token` (целиком, с точкой: токены `/v/<data>.<mac>` и `/api/artifact-frame/…`; самый длинный обычный сегмент маршрутов кабинета — 16 знаков), число → `:n`; имя страницы клиента — `*.pages`. Строка Traefik, в которой после этого остались поля клиента или ключ факта (кусок строки, которую Docker разрезал на 16 КиБ), отбрасывается;
- в каждой строке IPv4 и IPv6 → `[ip]`, почта (и кириллическая) → `[email]`, российский телефон → `[phone]` (152-ФЗ). Время вида `12:34:56` не задевается. id задач в строках приложений остаются: по ним ищут ход.

User-Agent в журнал запросов не добавлен: journald хранит его 90 дней рядом с адресом клиента, а решение В4 касается только Loki. Боты и user-agent на «Журнале доступа» — вопрос владельцу (§8, В5).

**Дашборды** (папка «Техника», источник «Loki», `raditi-loki`):

- «Журнал доступа»: запросы по классу ответа, самые частые и самые медленные пути (p95), пути с 4xx, 5xx и 429, роутеры по байтам, последние 5xx;
- «Журналы»: ошибки и строки в секунду по сервису, хост, журнал сервиса с поиском (переменные «Сервис» и «Текст»), только ошибки, ядро и Docker (OOM), службы хоста.

У каждого дашборда «Техники» есть ссылка «Журналы» с тем же временем: это переход от алерта к логам. В Telegram ссылок по-прежнему нет.

**Алерты:** `LogsNotShipped` — журнал читается, а в Loki ничего не уходит 15 минут; `LogsDropped` — Loki отверг строки. Prometheus собирает `loki:3100` и `alloy:12345`, их падение ловит `TargetDown`.

**Проверки.** Новый стенд `pnpm verify:logs` (`infra/dev/logs-verify`) поднимает Loki и Alloy из образов `env.example` с конфигами сервера, подменяет только источник journald файлами и проверяет:

- строку Traefik целиком;
- что не дошли адрес, порт, ключ факта, токен, почта, IPv4 и IPv6;
- набор меток;
- что выполняются все запросы LogQL обоих дашбордов;
- токен `/v/<data>.<mac>`, почту в пути, кириллическую почту, телефон и обрывок строки Traefik с адресом и ключом факта.

Исправлено по проверке на соответствие spec (02.12.2026), до коммита:

- токены с точкой оставляли MAC в пути;
- `User-Agent` расширил бы 90-дневный journald;
- метка `unit=docker` уходила на строки всех контейнеров, в том числе чужих;
- обрывки строк Traefik обходили список разрешённых полей;
- почта с кириллицей и в `%40`, телефоны и query в пути не заменялись;
- метка `kind` и её панель обещали логи песочниц, которых в journald нет.

Alloy работает под root без capabilities, видит только журнал и `machine-id`, только на чтение. Запуск под своим uid с группой `systemd-journal` хоста — возможное усиление, сейчас не нужно.

Ещё проверено:

- `loki -verify-config`;
- источник journald создаётся в образе Alloy (libsystemd есть);
- `promtool` — 44 алерта;
- тесты `infra/server` — 22.

Проверить после выкладки:

- Alloy читает `/var/log/journal` на сервере (`up{job="alloy"}`, рост `loki_source_journal_target_lines_total`);
- метки `service` совпадают с именами сервисов compose (`raditi-app-<сервис>-1`);
- память Loki на реальном потоке.

## 12. После выкладки (02.12.2026)

v1.97.0 выложил все три этапа. Проверка на сервере нашла три ошибки, исправлены выпусками v1.97.1 и v1.97.2:

- Prometheus не доставал Alertmanager: правило `rd-metrics` в `raditi-host.nft` резало трафик между контейнерами моста. Пулы Docker на сервере — и `192.168.0.0/16`, а не только `172.16.0.0/12`.
- Alloy не мог писать в свой каталог: root без `DAC_OVERRIDE` не входит в `/var/lib/alloy` образа.
- Первый том Alloy достался пользователю образа (`473`, `0770`). Теперь том новый, `-alloy-state`; старый выкладка удалила.

**Алерт `QueueFailedGrowing` и очереди опроса.** Он сработал на `bull:leads:failed`: в очереди заявок было 222 упавших задания. Упали не заявки, а опросы кнопок бота: опрос идёт раз в 5 с одной попыткой, упавший хранится час. Telegram в России заблокирован, и опросы ходят через бесплатные прокси хоста, которые то и дело умирают. Обычно падает около 7% опросов и у бота заявок, и у бота чата. Все заявки дошли, самая долгая — за 550 с.

- Решение по умолчанию: `QueueFailedGrowing` очереди опроса (`leads`, `telegram-updates`) не смотрит.
- За ними следит `TelegramPollsFailing`: за час упала больше чем половина опросов (`raditi_queue_jobs{state="failed"}` больше 360 у `leads` и больше 900 у `telegram-updates`), 15 минут подряд.

Свой прокси Telegram вместо бесплатных — решение владельца. Он убрал бы и ошибки опросов, и задержки заявок, и ненадёжность доставки алертов в Telegram.
