# Стенд разведки OpenCode 2 (О0б, 29.11.2026)

Стенд, которым получены наблюдения [отчёта О0б](../../../plan/105-opencode-v2-spike.md): настоящий OpenCode CLI 2.4.2 (`@opencode/cli`) в контейнере с монтированиями и пределами песочницы, провайдер и MCP — сценарный фейк без upstream. Это стенд G1 плана 40 (`docs/research/2026-10-opencode-glm/scripts/g1`): его сеть, фейк, приёмник DNS/SNI/HTTP, контейнер CLI, прототип обёртки с одноразовыми каналами и формы отказов берутся как есть. Здесь — только то, что у версии 2 другое.

| Файл | Что делает |
| --- | --- |
| `image/` | Образ `raditi-oc2-spike:2.4.2`: образ песочницы репозитория (`raditi-g3verify-sandbox:local`, его собирает `pnpm verify:opencode`) плюс `@opencode/cli` 2.4.2 по lock-файлу. Ссылка `/usr/local/bin/opencode` — на бинарник архитектуры образа, сборки musl удаляются |
| `lib2.mjs` | Конфигурация в форме v2, окружение и командная строка `run`, какие предлагает план 104; разбор строк вывода и запросов к фейку |
| `spike2.mjs` | Запуск пунктов |
| `q1.mjs` | Ход: команда оболочки (и вызов `bash`), запись файла, вызов MCP, `todowrite`, неизвестный инструмент, итог |
| `q2.mjs` | Кто обращается к приёмнику; уровень логов; запрет `opencode_*`; что слушает в контейнере; отказ собственного подключения CLI к MCP (401, 500, ошибка RPC, обрыв, зависание) |
| `q3.mjs`, `in/apiprobe.mjs` | Может ли команда модели воспользоваться сервером CLI: пароль в `/proc/<pid>/environ`, чтение API, расширение своих прав |
| `q4.mjs` | Сессия между песочницами: экспорт, перестроенная строка, импорт, `run --session`; контроль без импорта; сжатие через API `serve` |
| `q5.mjs` | Формы отказов G1 (`p4.mjs`, `FORMS`) |
| `q6.mjs` | `opencode_worktree_remove` и политики `tool.use`; помощник `look` как фоновый `subagent`; навыки и право `skill` |
| `q7.mjs` | Длинный вывод команды: что видит модель и где лежит весь вывод |
| `q8.mjs` | Медленный, но живой MCP: ждёт ли CLI подключения, и что даёт кратковременный отказ (503) на первый запрос без инструментов платформы; фейк G1 получил для этого `mcp.delayMs` и `busyWithoutTools` |
| `q9.mjs` | Инструмент платформы отвечает результатом с `isError`: что CLI печатает и что получает модель; фейк G1 получил для этого `mcp.isError` |

## Запуск

Нужен Docker и образ `raditi-g3verify-sandbox:local` (`pnpm verify:opencode` собирает его). Из Docker Desktop загрузка архива платформы (128 МБ) обрывается (`ECONNRESET`), поэтому архивы скачиваются заранее и подаются отдельным контекстом сборки: `npm ci --offline` всё равно сверяет каждый с sha512 lock-файла.

```sh
cd docs/research/2026-11-opencode-v2/spike
mkdir -p "$TARBALLS" && for p in cli cli-linux-arm64; do
  curl -sL -o "$TARBALLS/$p.tgz" "https://registry.npmjs.org/@opencode/$p/-/$p-2.4.2.tgz"; done
docker build --build-context tarballs="$TARBALLS" -t raditi-oc2-spike:2.4.2 image
# образ с бинарником только для исполнения (мера О0б-1): поверх предыдущего
printf 'FROM raditi-oc2-spike:2.4.2\nUSER root\nRUN chmod 0711 /usr/local/lib/raditi/opencode2/node_modules/@opencode/cli-linux-arm64/bin/opencode\nUSER 10001:10001\n' \
  | docker build -t raditi-oc2-spike:2.4.2-xo -

export SPIKE_DOCKER_RUNC=unix://<сокет Docker> SPIKE_OUT=<каталог вне репозитория>
SPIKE_IMAGE=raditi-oc2-spike:2.4.2 node spike2.mjs runc q1 q2 q3
SPIKE_IMAGE=raditi-oc2-spike:2.4.2-xo node spike2.mjs runc q3 q4 q5 q6
```

Под `runsc` пункты запускаются так же (`SPIKE_DOCKER_RUNSC`, `node spike2.mjs runsc …`); в этот раз демона с gVisor не было (отчёт, «Не проверено»). Сырые результаты в репозиторий не кладутся.
