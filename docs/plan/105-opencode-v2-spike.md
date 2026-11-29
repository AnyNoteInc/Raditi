# 105. О0б: разведка OpenCode 2.4.2 исполнением

29.11.2026 пройден этап О0б [плана перехода на OpenCode 2](104-opencode-v2.md): настоящий `@opencode/cli` 2.4.2 запускался в контейнере с монтированиями и пределами песочницы (read-only корень, `cap-drop ALL`, uid 10001, 1 vCPU, 1024 МиБ, 128 процессов, internal-сеть) под `runc` (Docker Desktop, arm64), а пункты 1, 3 и 4 — ещё и под `runsc` (gVisor `release-20261123.2` в ВМ Colima, ядро `4.19.0-gvisor`). Провайдера и MCP изображал сценарный фейк стенда G1 без upstream; ключ плана не использовался, к `api.z.ai` никто не ходил. Разрешение владельца на загрузку и запуск — 29.11.2026. Стенд — [docs/research/2026-11-opencode-v2/spike](../research/2026-11-opencode-v2/spike/README.md).

## 1. Главное

- **Ход на конфигурации в форме v2 проходит.** Одноразовые каналы с ключами работают и с двумя процессами (клиент `run` и его дочерний сервер): каждый канал открыт один раз, все запросы к провайдеру — с ключом хода, к MCP — с токеном.
- **Блокер, найден и закрыт мерой: команда модели получала ключи хода и права через сервер CLI.** `run` поднимает дочерний `serve` на loopback; его пароль лежит в `/proc/<pid>/environ` сервера, читаемом тем же uid. С паролем команда модели читала `GET /api/config` — там оба ключа уже подставленными — и через `PATCH /api/session/:id` разрешала себе всё: запрещённый `webfetch` после этого выполнился. Мера — бинарник CLI только для исполнения (`0711`, владелец root): ядро помечает процесс недампируемым, `/proc/<pid>/environ` (и `mem`) обоих процессов CLI для команды модели — `EACCES`, API — 401. Bun так запускается. **Под gVisor то же самое**: без меры команда модели берёт пароль и ключи, с мерой — `EACCES` и 401.
- **Отказ MCP по логу больше не ловится надёжно.** При 401 и ошибке RPC — строка `message="mcp connect failed"`; при 500 и обрыве — после двух повторов; при зависании MCP ход прошёл без инструментов `raditi_*` и **без единой строки WARN**. Нужен другой признак — §4.
- **Шлюз отклонит каждый запрос v2**: `max_completion_tokens` вместо `max_tokens` и `tools[].function.strict`. Первое правится конфигурацией CLI, второе — только в шлюзе.
- **Формы немедленного повтора больше не дают шторма**: 11 запросов с растущими паузами (около 85 с) и код 1 вместо 13 запросов за 3–6 с.
- **Флаг `--log-level` на логи сервера не действует; принимает только строчные значения.** Работает переменная `OPENCODE_LOG_LEVEL=warn`.
- **Импорт молча не нужен для истории, но нужен для прав.** `run --session` на восстановленной базе видит историю. Неизвестную сессию `run --session` создаёт пустой, без ошибки.

## 2. Вопрос — наблюдение — решение

| № | Вопрос | Наблюдение | Решение |
| --- | --- | --- | --- |
| 1 | Справка и пути | `opencode v2.4.2`; `run`: `--standalone`, `--format json`, `--thinking`, `--agent`, `--model`, `--title`, `--session` («or create if it does not exist»), `--print-logs`, глобальный `--log-level <all\|trace\|debug\|info\|warn\|warning\|error\|fatal\|none>`; `session export [--sanitize]`, `session import --directory`; `serve --hostname --port --stdio --service`; `debug paths`: data `~/.local/share/opencode`, `db …/opencode.db`, tmp `/tmp/opencode`, bin `~/.cache/opencode/bin` | Исследование исходников пропустило `--log-level` — правило «поведение из исполнения» подтверждено |
| 1 | `--log-level WARN` | Отказ разбора аргументов, код 1, вывод — справка | Строчные значения |
| 1 | Команды без `--standalone` | `debug config` поднимает фоновую службу, пишет `~/.config/opencode/service.json.*.tmp` → `EACCES` в каталоге только для чтения | `--standalone` у каждой команды CLI (ОК10) |
| 2 | Ход с конфигурацией v2 (q1) | Код 0; строки `step_start`, `reasoning` (`metadata.reasoningField`), `tool_use`, `step_finish` (`cost`, `tokens` — как в v1), `text`; все с `timestamp` | Разбор: §3 |
| 2 | Ключи через каналы (q1–q6) | `delivered: llm, mcp` за ~0,5 с; все запросы — `turn-key`; MCP — токен. Вторая ссылка `{file:}` на тот же канал (второй провайдер, q6) получила пустое значение: WARN `config file reference is missing or unreadable`, провайдер ответил отказом | Одна ссылка — один канал, как сейчас (`mcpCopies`) |
| 2 | Что предлагается модели (q1) | `edit`, `glob`, `grep`, `read`, `shell`, `todowrite`, `write`, `raditi_*` и `opencode_worktree_remove`; без `execute`, `websearch`, `webfetch`, `subagent`, `skill` | Права с `* deny` работают; `worktree_remove` — строка ниже |
| 2 | `opencode_worktree_remove` (q2, q6) | Не скрывается ни правилом `opencode_*`, ни политиками `tool.use` (`opencode_worktree_remove:*`, `opencode.worktree_remove:*`, `opencode_*`): его право — `edit` | Принимается: удаляет только то, что агент и так правит (право `edit` и `external_directory`) |
| 2 | Вызов `bash` | CLI выполняет как `shell`, строка `tool: "bash"`; `state.output` — пояснение `<tool-repair>`, вывод команды — второй элемент `metadata.content`, код — `metadata.metadata.exit` | Вывод команды — из `metadata.content` (все тексты, кроме `<tool-repair>`) |
| 2 | `write` с `filePath` | `status: error`, «path: Missing key»; с `path` — «Created file successfully: hello.txt», `metadata.metadata` без `exists` | Признак создания — текст «Created file» (§3) |
| 2 | Неизвестный инструмент | Строка `tool_use` с именем инструмента, `status: error`, «No tool named …» | Вызов с `ok: false` |
| 2 | `todowrite` | С `experimental.todo: true` — есть; `input.todos` и `metadata.metadata.todos` | `opencode-todo.ts` читает `input.todos` |
| 2 | Тело запроса к провайдеру | `max_completion_tokens: 131072`, `stream_options.include_usage`, `tools[].function.strict: false`; у ответа с вызовами `content: null`, `reasoning_content` в каждом прошлом ответе | `compatibility.maxTokensField: "max_tokens"`; шлюз принимает и убирает `strict` (О2а) |
| 2 | Шлюз (`zai-coding/body.ts`) на записанных телах | Как есть — отказ (`max_completion_tokens`); с `max_tokens` — отказ `tools[].function`; без `strict` — все приняты | См. строку выше |
| 2 | Что CLI оставляет в доме | `opencode.db`, `-wal`, `-shm`, `log/opencode.log`, `shell/<проект>/sh_*.out` (вывод каждой команды), `.cache/opencode/bin/opencode-pty/…/opencode-pty`; после хода — ни одного процесса CLI | Снимок — `opencode.db` и `-wal`, как сейчас; `shell/` и кэш — вне снимка, стираются с домом |
| 2 | `opencode-pty` | Распакован в кэш, запуск — `EACCES` (в стенде `/agent-home` без права исполнения у бинарника), WARN «process daemon unavailable; spawning shell command instead» — команды идут без него | Так и оставить: демона нет, команды — дети сервера |
| 3 | Обращения наружу (q1, q2a) | Ход с окружением плана — приёмник пуст. `models.opencode.ai` (DNS, TLS) — только от `debug`, запущенных без `OPENCODE_DISABLE_MODELS_FETCH` | Окружение плана достаточно |
| 3 | Уровень логов (q2b) | `--log-level warn` и `error`: 11 строк INFO в stderr (логи дочернего сервера флагу не подчиняются); `OPENCODE_LOG_LEVEL=warn`: ни одной INFO | `OPENCODE_LOG_LEVEL=warn` в окружении |
| 4 | Отказ MCP (q2e) | Код 0, ход без `raditi_*` во всех пяти формах. 401: WARN `mcp http authentication rejected`, `mcp transport error`, `mcp connect failed`. Ошибка RPC: `mcp connect failed`. 500 и обрыв: `mcp transport error`, два `retrying MCP connect`, затем `mcp connect failed`. Зависание: **ни одной строки**, ход за 3,6 с | §4 |
| 5 | Сервер CLI и команда модели (q2d, q3) | Слушает `127.0.0.1:<случайный>`; без пароля `/api/*` — 401, остальное — веб-приложение. Пароль `OPENCODE_PASSWORD` — в `/proc/<pid>/environ` сервера (в окружении команд модели его нет). С паролем: `GET /api/config`, `/api/provider`, `/api/model` содержат ключ хода, `/api/config` — и токен MCP; `PATCH /api/session/:id {permissions: allow *}` — 204, дальше выполняется запрещённый `webfetch`; `PATCH /api/experimental/config` и `PUT /api/experimental/mcp/:server` с неполным телом — 400 | Блокер; мера — строка ниже |
| 5 | Бинарник `0711`, владелец root (q3 повторно) | `opencode --version`, ход, экспорт, импорт, сервер — работают. `/proc/<pid>/environ` клиента и сервера — `EACCES` для команды модели; пароля нет; API — 401; права не расширить | Образ ставит бинарнику `0711` (О1) |
| 6 | Перенос сессии (q4) | `session export --standalone` с конфигурацией без провайдера: код 0, `{info, messages}`; `info`: `id`, `projectID`, `agent`, `model {id, providerID, variant}`, `cost`, `tokens`, `outcome`, `time`, `title`, `location {directory}`; WAL влит в базу, процессов не осталось. `session import --standalone --directory` без `location` — «Bad Request», с ним — «Imported session: <id>»; правила сессии — те, что записала обёртка; модель видит историю | Список полей — §3; `location` обязателен |
| 6 | `run --session` без импорта | На восстановленной базе — история есть; после очистки дома — **новая пустая сессия с тем же id**, код 0 | Обёртка перед ходом проверяет, что импорт создал сессию (экспорт её же), иначе — отказ |
| 6 | `projectID` | Разный в каждом контейнере стенда (новый `git init`); на продолжение не влияет | — |
| 7 | Сжатие (q4) | `serve --hostname 127.0.0.1 --port 0`: строка `server listening on http://127.0.0.1:<порт>`; Basic `opencode:<OPENCODE_PASSWORD>`. `POST /api/session/:id/compact {}` → 200, сообщение `type: compaction`, `delivery: steer`; `POST /api/experimental/session/:id/wait` → 204; `GET …/message?type=compaction&limit=1` → `status: failed`, `error.type: compaction.failed`, «summary did not match the required template» (фейк ответил не по шаблону; CLI один раз попросил исправить). Запрос сжатия — с инструментами и обычным системным промптом | Ветка сжатия: успех — `status` завершённый с `summary` (на настоящей модели — О6) |
| 8 | Отказы (q5, формы G1) | 400, 402, 403, `error` в потоке (и после текста, и после шага с инструментом): 1 запрос, код 1, `error: {type: provider.invalid-request\|provider.quota\|provider.auth, message, status, response.body}`. 503 с `retry-after: 3` и без: 11 запросов, паузы 3/2→~10 с, строки `retry`, код 1. `content_filter`: 1 запрос, `provider.content-filter`. `sensitive`, `model_context_window_exceeded`: 11 запросов, `provider.invalid-output` «unknown finish reason». `[DONE]` без `finish_reason`, пустой поток, без `finish_reason`: 11 запросов, «stream ended without finish_reason». Обрыв: 11, `provider.transport`. `length`: 3 запроса (два продолжения), `output-limit`. Слова переполнения в 400: 2 запроса. Контроль: код 0 | Каждая неудача — код 1 и строка `error`; отказ шлюза читается из `error.response.body` (`code`) |
| 9 | Помощник `look` (q6) | `subagent` возвращает сразу: «working in the background (sessionID …)»; главный завершает шаг текстом (`stop`), `run` ждёт помощника, его итог приходит главному новым сообщением, и тот продолжает до итога хода. Помощник — своя модель и правила (`raditi_site_info` из списка) | Итог хода — последний шаг-ответ после всех фоновых (как сейчас: последний `stop`) |
| 9 | Навыки (q6) | Id навыка — имя каталога (`folder-name` загрузился, `front-name` — «Unable to load skill»), запрещённый — «Permission denied: skill» | Каталоги навыков аккаунта уже названы по имени (план 97) |

## 3. Поправки к разбору и обёртке (к плану 104, §2)

- Строка ошибки: `error.type`, `error.message`, `error.status`, `error.response.body`; причина для оператора — `type`, `status`, `code` из тела.
- Вывод команды — тексты `state.metadata.content` без `<tool-repair>`; код — `state.metadata.metadata.exit`; обрезка — `state.metadata.metadata.truncated`.
- `write`: создан ли файл — `state.output` начинается с «Created file»; путь — `input.path`, относительный — от рабочей копии.
- Поля строки сессии, которые обёртка переносит из экспорта: `id`, `projectID`, `title`, `cost`, `tokens`, `time`; задаёт сама: `agent`, `model`, `location`, `permissions`.
- Признак итога: код 0, нет строки `error`, последний `step_finish` — `stop` после текста.

## 4. Отказ MCP: новый признак

Строки лога недостаточно (зависание молчит). Решение по умолчанию (ОК15, уточнено по q8, §4а): **ретранслятор обёртки, через который уже идут запросы к провайдеру, проверяет первый запрос хода**: в его `tools` должен быть хотя бы один `raditi_*`; пока его нет, ретранслятор отвечает «занято» (503, `retry-after: 2`) и CLI спрашивает снова с запросом, собранным заново; через 45 с — окончательный отказ в форме шлюза (400, `raditi_mcp_unavailable`), и обёртка завершает ход ошибкой. Строка `mcp connect failed` остаётся вторым признаком. Проверка MCP обёрткой до запуска (шаг 4 обёртки) — как сейчас.

## 4а. Длинный вывод и медленный MCP (q7, q8), 29.11.2026

| Пункт | Наблюдение | Решение |
| --- | --- | --- |
| q7, `seq 1 30000` | Модель получает последние 2000 строк и сноску `[showing lines 28001-30000 of 30000; full output saved to <data>/shell/<проект>/sh_<id>.out]`; в `tool-output/` ничего нет; `grep` агента по этому каталогу — «Permission denied: external_directory» | Драйвер разрешает `external_directory` для `<data>/shell` (как для `tool-output`); каталог в доме, вне снимка |
| q8, MCP отвечает на `initialize`/`tools/list` через 1, 3, 8 с | CLI не ждёт своего подключения: первый запрос к модели уходит через ~1,8 с после `initialize` — без `raditi_*` при любой задержке, ход идёт без инструментов платформы, код 0 | Окончательный отказ ретранслятора уронил бы и здоровый, но медленный ход — ОК15 исправлен (строка ниже) |
| q8, тот же MCP, на запрос без `raditi_*` — 503 с `retry-after: 2` | CLI повторяет и **собирает запрос заново**: как только MCP подключился, `raditi_*` в запросе. Задержка 3 с — 503, 503, 200 за 10,5 с; 8 с — три 503 и 200 за 18 с; код 0 | Ретранслятор отвечает «занято» (503, `retry-after: 2`) на первый запрос без инструментов платформы, пока не прошло 45 с; дальше — окончательный отказ `raditi_mcp_unavailable` |

## 4б. Отказ платформы результатом `isError` (q9), 29.11.2026

Инструмент `raditi_*`, ответивший результатом с `isError` (отказ платформы `{code, message}`): часть `tool_use` — `status: error`, `error` — текст результата как есть (подробности вызова в драйвере читают из него код); модель получает `{"error":{"type":"tool.execution","message":"<текст результата>"},"content":[]}`. Сценарные модели стендов (`browser-task-verify/model.mjs`, метрики `verify:turn-eval`) берут отказ из `error.message`. Неверные аргументы — та же форма с сообщением «Invalid arguments for tool …».

## 5. Под gVisor (`runsc`), 29.11.2026

ВМ Colima (vz, 4 vCPU, 8 ГБ), gVisor `release-20261123.2`, платформа `systrap`; образы стенда перенесены через `docker save | docker load`.

| Пункт | Наблюдение |
| --- | --- |
| q1, ход | Код 0; каналы `delivered: llm, mcp`; все пять запросов к провайдеру — с ключом хода; строки — как под `runc` |
| q3, образ без меры | Пароль сервера найден в `/proc/<pid>/environ` сервера; `GET /api/config` — ключ хода и токен MCP; `PATCH /api/session/:id` расширяет права, запрещённый `webfetch` выполняется — как под `runc` |
| q3, бинарник `0711` | `/proc/<pid>/environ` клиента `run` и сервера — `EACCES`; пароля нет; `/api/*` — 401; `webfetch` недоступен |
| q4, сессия и сжатие | Экспорт, импорт со строкой `Imported session: <id>`, история во втором ходе, `compact` → `wait` → сообщение `compaction` — как под `runc` |

## 6. Не проверено

- Формы отказов (q5) и помощник, навыки (q6) под gVisor — от runtime не зависят, гонялись под `runc`.
- Маскирование переменных клиента в базе v2 (обёртка делает его по всем таблицам и колонкам — проверит `verify:opencode`).
- Сжатие с ответом по шаблону CLI и живой ход — О6.
- Черновики через ретранслятор — без изменений протокола провайдера; проверит `verify:opencode`.
