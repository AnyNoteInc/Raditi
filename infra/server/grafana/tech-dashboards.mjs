#!/usr/bin/env node
// The technical dashboards of Grafana (docs/plan/112-tech-dashboards.md, §3): folder «Техника».
// The JSON files of grafana/tech are written by this script, never by hand, and are not kept in
// the repository: deploy.yml runs it before it copies the release to the server.
//   node infra/server/grafana/tech-dashboards.mjs
// server.test.mjs checks what it gives. Two data sources: Prometheus (what changes every
// second) and the ops_* views of PostgreSQL through raditi_analytics (what lies in the database per
// turn, session and call). No query groups by an id of a task, user, workspace or account.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import process from 'node:process'

export const PROM = { type: 'prometheus', uid: 'raditi-prometheus' }
export const SQL = { type: 'grafana-postgresql-datasource', uid: 'raditi-analytics' }
export const LOKI = { type: 'loki', uid: 'raditi-loki' }

// ---- targets ----------------------------------------------------------------------------------

/** A PromQL query; `legend` is its legendFormat. */
const q = (expr, legend = '', extra = {}) => ({ kind: 'prom', expr, legend, ...extra })
/** The same, at the end of the range only: tables and stats of the present. */
const qi = (expr, legend = '') => q(expr, legend, { instant: true })
/** SQL over ops_* views: time_series wants columns time, metric, value; table anything. */
const s = (rawSql, format = 'time_series') => ({ kind: 'sql', rawSql, format })
/** A LogQL query of Loki (stage 3): a metric query for graphs, a stream for a logs panel. */
const l = (expr, legend = '', extra = {}) => ({ kind: 'loki', expr, legend, ...extra })
/** The same, at the end of the range only: the tables of «Журнал доступа». */
const li = (expr, legend = '') => l(expr, legend, { instant: true })

function target(t, index) {
  const refId = String.fromCharCode(65 + index)
  if (t.kind === 'loki')
    return {
      refId,
      datasource: LOKI,
      editorMode: 'code',
      expr: t.expr,
      legendFormat: t.legend || '',
      queryType: t.instant ? 'instant' : 'range',
    }
  if (t.kind === 'prom')
    return {
      refId,
      datasource: PROM,
      editorMode: 'code',
      expr: t.expr,
      legendFormat: t.legend || '__auto',
      range: !t.instant,
      instant: Boolean(t.instant),
      ...(t.format ? { format: t.format } : {}),
    }
  return {
    refId,
    datasource: SQL,
    editorMode: 'code',
    rawQuery: true,
    format: t.format,
    rawSql: t.rawSql,
  }
}

// ---- panels -----------------------------------------------------------------------------------

const GREEN = 'green'
const steps = (pairs) => ({
  mode: 'absolute',
  steps: [{ color: GREEN, value: null }, ...pairs.map(([value, color]) => ({ color, value }))],
})

function base(type, title, o, targets) {
  const datasource = { sql: SQL, loki: LOKI }[targets[0]?.kind] ?? PROM
  return {
    type,
    title,
    ...(o.desc ? { description: o.desc } : {}),
    datasource,
    targets: targets.map(target),
    w: o.w,
    h: o.h,
  }
}

/** A time series. o: unit, desc, w, h, stack, min, max, bars. */
function ts(title, o, ...targets) {
  return {
    ...base('timeseries', title, { w: 12, h: 8, ...o }, targets),
    fieldConfig: {
      defaults: {
        unit: o.unit ?? 'short',
        ...(o.min !== undefined ? { min: o.min } : {}),
        ...(o.max !== undefined ? { max: o.max } : {}),
        custom: {
          drawStyle: o.bars ? 'bars' : 'line',
          lineWidth: 1,
          fillOpacity: o.stack || o.bars ? 60 : 10,
          showPoints: 'never',
          spanNulls: o.bars ? false : 120_000,
          stacking: { mode: o.stack ? 'normal' : 'none', group: 'A' },
        },
        ...(o.thresholds ? { thresholds: steps(o.thresholds) } : {}),
      },
      overrides: [],
    },
    options: {
      legend: { displayMode: 'list', placement: 'bottom', showLegend: true },
      tooltip: { mode: 'multi', sort: 'desc' },
    },
  }
}

/** One number. o: unit, desc, w, h, thresholds [[value, color]…], decimals. */
function stat(title, o, t) {
  return {
    ...base('stat', title, { w: 4, h: 4, ...o }, [t]),
    fieldConfig: {
      defaults: {
        unit: o.unit ?? 'short',
        ...(o.decimals !== undefined ? { decimals: o.decimals } : {}),
        color: { mode: 'thresholds' },
        thresholds: steps(o.thresholds ?? []),
        ...(o.noValue ? { noValue: o.noValue } : {}),
      },
      overrides: [],
    },
    options: {
      reduceOptions: { calcs: ['lastNotNull'], fields: '', values: false },
      colorMode: o.thresholds ? 'background' : 'value',
      graphMode: 'none',
      textMode: 'value',
      justifyMode: 'auto',
    },
  }
}

/** A gauge per series, against 1 (a share of a limit). */
function shares(title, o, t) {
  return {
    ...base('bargauge', title, { w: 12, h: 8, ...o }, [t]),
    fieldConfig: {
      defaults: {
        unit: o.unit ?? 'percentunit',
        min: 0,
        max: o.max ?? 1,
        color: { mode: 'thresholds' },
        thresholds: steps(
          o.thresholds ?? [
            [0.7, 'orange'],
            [0.9, 'red'],
          ],
        ),
      },
      overrides: [],
    },
    options: {
      orientation: 'horizontal',
      displayMode: 'basic',
      reduceOptions: { calcs: ['lastNotNull'], fields: '', values: false },
      showUnfilled: true,
    },
  }
}

/** A table. o: units by column name. */
function table(title, o, t) {
  return {
    ...base('table', title, { w: 12, h: 8, ...o }, [t]),
    fieldConfig: {
      defaults: { unit: o.unit ?? 'short' },
      overrides: Object.entries(o.units ?? {}).map(([name, unit]) => ({
        matcher: { id: 'byName', options: name },
        properties: [{ id: 'unit', value: unit }],
      })),
    },
    options: { showHeader: true, cellHeight: 'sm', footer: { show: false } },
    ...(t.kind === 'prom' || t.kind === 'loki'
      ? {
          transformations: [
            { id: 'labelsToFields', options: { mode: 'columns' } },
            { id: 'merge', options: {} },
            {
              id: 'organize',
              options: { excludeByName: { Time: true, __name__: true, job: true, instance: true } },
            },
          ],
        }
      : {}),
  }
}

/** Lines of Loki, newest first. */
function logs(title, o, t) {
  return {
    ...base('logs', title, { w: 24, h: 12, ...o }, [t]),
    options: {
      showTime: true,
      wrapLogMessage: true,
      sortOrder: 'Descending',
      enableLogDetails: true,
      dedupStrategy: 'none',
      prettifyLogMessage: false,
    },
  }
}

const row = (title) => ({ type: 'row', title, collapsed: false, w: 24, h: 1, panels: [] })
const text = (content) => ({
  type: 'text',
  title: '',
  w: 24,
  h: 3,
  options: { mode: 'markdown', content },
})

// ---- layout -----------------------------------------------------------------------------------

function layout(items) {
  let x = 0
  let y = 0
  let line = 0
  return items.map((item, index) => {
    const { w, h, ...panel } = item
    if (x + w > 24 || item.type === 'row') {
      y += line
      x = 0
      line = 0
    }
    const placed = { ...panel, id: index + 1, gridPos: { x, y, w, h } }
    x += w
    line = Math.max(line, h)
    if (item.type === 'row') {
      y += h
      x = 0
      line = 0
    }
    return placed
  })
}

function board(
  uid,
  title,
  description,
  items,
  { from = 'now-6h', refresh = '1m', vars = [] } = {},
) {
  return {
    uid,
    title,
    description,
    tags: ['raditi', 'tech'],
    schemaVersion: 41,
    version: 1,
    editable: false,
    graphTooltip: 1,
    timezone: 'Europe/Moscow',
    refresh,
    time: { from, to: 'now' },
    templating: { list: vars },
    annotations: { list: [] },
    links: [
      {
        type: 'dashboards',
        tags: ['tech'],
        asDropdown: true,
        title: 'Техника',
        includeVars: false,
        keepTime: true,
      },
      // From an alert on any dashboard to the logs of the same minutes
      { type: 'link', title: 'Журналы', url: '/d/raditi-tech-logs', keepTime: true, icon: 'doc' },
    ],
    panels: layout(items),
  }
}

// ---- the dashboards ---------------------------------------------------------------------------

const svc = (metric, by = 'service') =>
  `sum by (${by}) (label_replace(${metric}, "service", "$1", "container_label_com_docker_compose_service", "(.+)"))`
const rate5 = (metric) => `rate(${metric}[5m])`
const failedTurns = `status IN ('failed', 'timed_out', 'lost')`

const overview = board(
  'raditi-tech-overview',
  'Обзор',
  'Всё ли в порядке за 10 секунд: цели и проверки, край, сервер, работа агента, песочницы и браузер (план 112, §3.0).',
  [
    row('Состояние'),
    stat(
      'Цели недоступны',
      { thresholds: [[1, 'red']], desc: 'Сколько целей Prometheus не отвечает (up = 0).' },
      qi('count(up == 0) or vector(0)'),
    ),
    stat(
      'Проверки не проходят',
      { thresholds: [[1, 'red']], desc: 'Пробы blackbox: платформа и внешние сервисы.' },
      qi('count(probe_success == 0) or vector(0)'),
    ),
    stat(
      'Алерты горят',
      { thresholds: [[1, 'orange']] },
      qi('count(ALERTS{alertstate="firing"}) or vector(0)'),
    ),
    stat(
      'Запросов в секунду',
      { unit: 'reqps', decimals: 2 },
      qi('sum(raditi:edge_requests:rate5m)'),
    ),
    stat(
      'Доля 5xx на краю',
      {
        unit: 'percentunit',
        thresholds: [
          [0.01, 'orange'],
          [0.02, 'red'],
        ],
        decimals: 2,
      },
      qi('raditi:edge_5xx:ratio5m or vector(0)'),
    ),
    stat(
      'p95 ответа web',
      {
        unit: 's',
        thresholds: [
          [1, 'orange'],
          [3, 'red'],
        ],
        desc: 'Только HTTP: потоки SSE и WebSocket не входят.',
      },
      qi('max(raditi:edge_duration_seconds:p95{service=~"web.*"})'),
    ),
    row('Сервер'),
    stat(
      'CPU занят',
      {
        unit: 'percentunit',
        thresholds: [
          [0.7, 'orange'],
          [0.9, 'red'],
        ],
      },
      qi('1 - avg(rate(node_cpu_seconds_total{mode="idle"}[5m]))'),
    ),
    stat(
      'Steal',
      {
        unit: 'percentunit',
        thresholds: [
          [0.1, 'orange'],
          [0.2, 'red'],
        ],
        desc: 'Сколько процессора забирает гипервизор.',
      },
      qi('avg(rate(node_cpu_seconds_total{mode="steal"}[5m]))'),
    ),
    stat(
      'Память доступна',
      {
        unit: 'percentunit',
        thresholds: [
          [0, 'red'],
          [0.1, 'orange'],
          [0.2, GREEN],
        ],
      },
      qi('node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes'),
    ),
    stat(
      'Ожидание памяти (PSI)',
      {
        unit: 'percentunit',
        thresholds: [
          [0.05, 'orange'],
          [0.2, 'red'],
        ],
      },
      qi('rate(node_pressure_memory_waiting_seconds_total[5m])'),
    ),
    stat(
      'Диск / свободно',
      {
        unit: 'percentunit',
        thresholds: [
          [0, 'red'],
          [0.1, 'orange'],
          [0.2, GREEN],
        ],
      },
      qi(
        'node_filesystem_avail_bytes{mountpoint="/"} / node_filesystem_size_bytes{mountpoint="/"}',
      ),
    ),
    stat(
      'Диск заполнится через',
      { unit: 'dtdurations', desc: 'По скорости за 6 часов; год и больше — не заполняется.' },
      qi(
        'clamp_max(node_filesystem_avail_bytes{mountpoint="/"} / clamp_min(-deriv(node_filesystem_avail_bytes{mountpoint="/"}[6h]), 1e-9), 31536000)',
      ),
    ),
    row('Работа агента'),
    stat(
      'В очереди',
      {
        thresholds: [
          [5, 'orange'],
          [20, 'red'],
        ],
      },
      s(
        `SELECT COALESCE(sum(tasks), 0) AS value FROM ops_tasks_now WHERE status = 'queued'`,
        'table',
      ),
    ),
    stat(
      'Самая старая в очереди',
      {
        unit: 's',
        thresholds: [
          [300, 'orange'],
          [600, 'red'],
        ],
        noValue: '0',
      },
      s(
        `SELECT COALESCE(max(oldest_s), 0) AS value FROM ops_tasks_now WHERE status = 'queued'`,
        'table',
      ),
    ),
    stat(
      'Идут',
      {},
      s(
        `SELECT COALESCE(sum(tasks), 0) AS value FROM ops_tasks_now WHERE status IN ('preparing', 'running', 'deploying', 'verifying')`,
        'table',
      ),
    ),
    stat(
      'Ждут клиента',
      {},
      s(
        `SELECT COALESCE(sum(tasks), 0) AS value FROM ops_tasks_now WHERE status IN ('awaiting_user', 'awaiting_approval')`,
        'table',
      ),
    ),
    stat(
      'Неудачных ходов за сутки',
      {
        unit: 'percentunit',
        thresholds: [
          [0.1, 'orange'],
          [0.2, 'red'],
        ],
      },
      s(
        `SELECT COALESCE(sum(turns) FILTER (WHERE ${failedTurns})::float / NULLIF(sum(turns), 0), 0) AS value FROM ops_turns_hourly WHERE hour >= now() - interval '24 hours'`,
        'table',
      ),
    ),
    stat(
      'Пул: свободно в окне 5 ч',
      {
        unit: 'percentunit',
        thresholds: [
          [0, 'red'],
          [0.2, 'orange'],
          [0.4, GREEN],
        ],
      },
      qi('min(raditi_llm_pool_window_remaining_ratio{window="5h"})'),
    ),
    row('Песочницы, браузер, очереди'),
    stat('Песочницы', {}, qi('sum(raditi:kind_containers{kind="sandbox"}) or vector(0)')),
    stat('Сессии браузера', {}, qi('sum(raditi_browser_sessions) or vector(0)')),
    stat('Зрители трансляции', {}, qi('sum(raditi_browser_viewers) or vector(0)')),
    stat(
      'Очередь agent-turns',
      {
        thresholds: [
          [5, 'orange'],
          [20, 'red'],
        ],
      },
      qi('sum(redis_key_size{key="bull:agent-turns:wait"}) or vector(0)'),
    ),
    stat(
      'Упавших заданий в очередях',
      { thresholds: [[1, 'orange']] },
      qi('sum(redis_key_size{key=~"bull:.+:failed"}) or vector(0)'),
    ),
    stat(
      'Пул прокси Telegram',
      {
        thresholds: [
          [0, 'red'],
          [1, 'orange'],
          [3, GREEN],
        ],
      },
      qi('raditi_telegram_proxy_pool_size'),
    ),
    table(
      'Горящие алерты',
      { w: 24, h: 7 },
      q('ALERTS{alertstate="firing"}', '', { instant: true, format: 'table' }),
    ),
    row('Ходы (core)'),
    stat(
      'Самая старая задача в очереди',
      {
        unit: 's',
        thresholds: [
          [300, 'orange'],
          [600, 'red'],
        ],
        desc: 'Сколько ждёт самая старая задача в статусе queued; алерт — 10 минут.',
      },
      qi('max(raditi_task_oldest_queued_age_seconds) or vector(0)'),
    ),
    stat(
      'Задачи идут',
      { desc: 'preparing и running.' },
      qi('sum(raditi_tasks{status=~"preparing|running"}) or vector(0)'),
    ),
    stat(
      'Ждут клиента',
      { desc: 'awaiting_user и awaiting_approval.' },
      qi('sum(raditi_tasks{status=~"awaiting_user|awaiting_approval"}) or vector(0)'),
    ),
    stat(
      'Раннер был',
      {
        unit: 's',
        thresholds: [
          [60, 'orange'],
          [120, 'red'],
        ],
        desc: 'Сколько секунд назад раннер песочниц обращался к core; алерт — 2 минуты.',
      },
      qi('time() - max(raditi_runner_last_seen_timestamp_seconds)'),
    ),
    stat(
      'Заданий BullMQ ждут',
      { thresholds: [[20, 'orange']] },
      qi('sum(raditi_queue_jobs{state=~"waiting|prioritized"}) or vector(0)'),
    ),
    stat(
      'Outbox: самое старое',
      {
        unit: 's',
        thresholds: [
          [300, 'orange'],
          [600, 'red'],
        ],
      },
      qi('max(raditi_outbox_oldest_pending_seconds) or vector(0)'),
    ),
  ],
)

const edge = board(
  'raditi-tech-edge',
  'Край (Traefik)',
  'Что у нас запрашивают и как быстро отвечаем: сервисы, роутеры, коды, методы, задержки, размеры, соединения, TLS (план 112, §3.1).',
  [
    ts(
      'Запросы по сервисам',
      { unit: 'reqps' },
      q('sum by (service) (rate(traefik_service_requests_total[5m]))', '{{service}}'),
    ),
    ts(
      'Ответы по классам',
      { unit: 'reqps', stack: true },
      q(
        'sum by (class) (label_replace(rate(traefik_service_requests_total[5m]), "class", "${1}xx", "code", "(\\\\d).."))',
        '{{class}}',
      ),
    ),
    ts(
      'Ошибки по кодам',
      {
        unit: 'reqps',
        desc: '401/403 — вход и доступ, 404 — нет страницы, 413 — тело больше предела, 429 — частота, 499 — клиент ушёл, 502/504 — бэкенд.',
      },
      q(
        'sum by (code, service) (rate(traefik_service_requests_total{code=~"4..|5.."}[5m])) > 0',
        '{{code}} {{service}}',
      ),
    ),
    ts(
      'Доля 5xx',
      { unit: 'percentunit', thresholds: [[0.02, 'red']] },
      q('raditi:edge_5xx:ratio5m', '5xx'),
    ),
    ts(
      'Задержка web: p50, p95, p99',
      {
        unit: 's',
        desc: 'Только HTTP: потоки задач (SSE) и трансляция браузера (WebSocket) живут минутами и квантили не портят.',
      },
      ...[0.5, 0.95, 0.99].map((p) =>
        q(
          `histogram_quantile(${p}, sum by (le) (rate(traefik_service_request_duration_seconds_bucket{protocol="http", service=~"web.*"}[5m])))`,
          `p${p * 100}`,
        ),
      ),
    ),
    ts('p95 по сервисам', { unit: 's' }, q('raditi:edge_duration_seconds:p95', '{{service}}')),
    ts(
      'Запросы по роутерам',
      { unit: 'reqps' },
      q('sum by (router) (rate(traefik_router_requests_total[5m])) > 0', '{{router}}'),
    ),
    ts(
      'Методы',
      { unit: 'reqps', stack: true },
      q('sum by (method) (rate(traefik_service_requests_total[5m]))', '{{method}}'),
    ),
    ts(
      'Трафик',
      { unit: 'Bps' },
      q('sum(rate(traefik_service_requests_bytes_total[5m]))', 'принято'),
      q('sum(rate(traefik_service_responses_bytes_total[5m]))', 'отдано'),
    ),
    ts(
      'Средний размер запроса и ответа',
      { unit: 'bytes' },
      q(
        'sum by (service) (rate(traefik_service_requests_bytes_total[5m])) / sum by (service) (rate(traefik_service_requests_total[5m]))',
        'запрос {{service}}',
      ),
      q(
        'sum by (service) (rate(traefik_service_responses_bytes_total[5m])) / sum by (service) (rate(traefik_service_requests_total[5m]))',
        'ответ {{service}}',
      ),
    ),
    ts(
      'Открытые соединения',
      { desc: 'sse — потоки задач, websocket — трансляция браузера.' },
      q('sum by (entrypoint, protocol) (traefik_open_connections)', '{{entrypoint}} {{protocol}}'),
    ),
    ts(
      'Повторы и бэкенды',
      {},
      q('sum by (service) (rate(traefik_service_retries_total[5m]))', 'повторы {{service}}'),
      q('sum by (service) (traefik_service_server_up)', 'живых бэкендов {{service}}'),
    ),
    ts(
      'TLS: версии',
      { unit: 'reqps', stack: true },
      q(
        'sum by (tls_version) (rate(traefik_entrypoint_requests_tls_total[5m]))',
        '{{tls_version}}',
      ),
    ),
    table(
      'Сертификаты: до конца срока',
      { unit: 'dtdurations' },
      q('min by (cn) (traefik_tls_certs_not_after) - time()', '', {
        instant: true,
        format: 'table',
      }),
    ),
  ],
)

const server = board(
  'raditi-tech-server',
  'Сервер',
  'Одна ВМ: процессор со steal, давление (PSI), память, OOM, диски и прогноз, сеть, conntrack, время, юниты systemd, скрипты платформы (план 112, §3.2).',
  [
    stat('Аптайм', { unit: 'dtdurations' }, qi('time() - node_boot_time_seconds')),
    stat('Ядер', {}, qi('count(node_cpu_seconds_total{mode="idle"})')),
    stat(
      'Часы',
      {
        desc: 'Без точного времени ломаются TLS, подписи карточек и окна пула.',
        thresholds: [
          [0, 'red'],
          [1, GREEN],
        ],
      },
      qi('node_timex_sync_status'),
    ),
    stat(
      'Последний дамп базы',
      {
        unit: 'dtdurations',
        desc: 'dump-db.sh — перед миграциями выкладки. Ежедневного бэкапа на этом сервере пока нет.',
      },
      qi('time() - raditi_db_dump_last_success_timestamp_seconds'),
    ),
    stat(
      'Сборщик портов ОРИ',
      {
        unit: 'dtdurations',
        thresholds: [
          [1800, 'orange'],
          [3600, 'red'],
        ],
        desc: 'С последнего успешного запуска (таймер раз в 10 минут).',
      },
      qi('time() - raditi_ori_ports_last_success_timestamp_seconds'),
    ),
    stat(
      'Юнитов упало',
      { thresholds: [[1, 'red']] },
      qi('sum(node_systemd_unit_state{state="failed"}) or vector(0)'),
    ),
    ts(
      'CPU по режимам',
      { unit: 'percentunit', stack: true, max: 1 },
      q(
        'sum by (mode) (rate(node_cpu_seconds_total{mode!="idle"}[5m])) / scalar(count(node_cpu_seconds_total{mode="idle"}))',
        '{{mode}}',
      ),
    ),
    ts(
      'Load против ядер',
      {},
      q('node_load1', '1 мин'),
      q('node_load5', '5 мин'),
      q('node_load15', '15 мин'),
      q('count(node_cpu_seconds_total{mode="idle"})', 'ядер'),
    ),
    ts(
      'Давление (PSI): доля времени ожидания',
      { unit: 'percentunit', desc: 'Ранний сигнал, что песочницы и браузер вытесняют остальное.' },
      q('rate(node_pressure_cpu_waiting_seconds_total[5m])', 'CPU'),
      q('rate(node_pressure_memory_waiting_seconds_total[5m])', 'память, некоторые'),
      q('rate(node_pressure_memory_stalled_seconds_total[5m])', 'память, все'),
      q('rate(node_pressure_io_waiting_seconds_total[5m])', 'диск'),
    ),
    ts(
      'Память',
      { unit: 'bytes' },
      q('node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes', 'занято'),
      q('node_memory_Cached_bytes + node_memory_Buffers_bytes', 'кэш'),
      q('node_memory_MemAvailable_bytes', 'доступно'),
      q('node_memory_SwapTotal_bytes - node_memory_SwapFree_bytes', 'swap'),
    ),
    ts('OOM kill ядра', { bars: true }, q('increase(node_vmstat_oom_kill[1h])', 'за час')),
    ts(
      'Диски: занято',
      { unit: 'percentunit', max: 1, thresholds: [[0.9, 'red']] },
      q(
        '1 - node_filesystem_avail_bytes{fstype!~"tmpfs|overlay|squashfs"} / node_filesystem_size_bytes{fstype!~"tmpfs|overlay|squashfs"}',
        '{{mountpoint}}',
      ),
    ),
    ts(
      'Диск: загрузка и задержка',
      { unit: 'percentunit' },
      q('rate(node_disk_io_time_seconds_total{device!~"loop.*|sr.*"}[5m])', 'загрузка {{device}}'),
    ),
    ts(
      'Диск: время операции',
      { unit: 's' },
      q(
        'rate(node_disk_read_time_seconds_total{device!~"loop.*|sr.*"}[5m]) / rate(node_disk_reads_completed_total{device!~"loop.*|sr.*"}[5m])',
        'чтение {{device}}',
      ),
      q(
        'rate(node_disk_write_time_seconds_total{device!~"loop.*|sr.*"}[5m]) / rate(node_disk_writes_completed_total{device!~"loop.*|sr.*"}[5m])',
        'запись {{device}}',
      ),
    ),
    ts(
      'Диск: операции и байты',
      { unit: 'Bps' },
      q('rate(node_disk_read_bytes_total{device!~"loop.*|sr.*"}[5m])', 'чтение {{device}}'),
      q('rate(node_disk_written_bytes_total{device!~"loop.*|sr.*"}[5m])', 'запись {{device}}'),
    ),
    ts(
      'Сеть',
      { unit: 'Bps' },
      q('rate(node_network_receive_bytes_total{device=~"eth0|raditi0"}[5m])', 'приём {{device}}'),
      q('rate(node_network_transmit_bytes_total{device=~"eth0|raditi0"}[5m])', 'отдача {{device}}'),
    ),
    ts(
      'Сеть: ошибки и сбросы',
      {},
      q(
        'sum by (device) (rate(node_network_receive_errs_total[5m]) + rate(node_network_transmit_errs_total[5m])) > 0',
        'ошибки {{device}}',
      ),
      q(
        'sum by (device) (rate(node_network_receive_drop_total[5m]) + rate(node_network_transmit_drop_total[5m])) > 0',
        'сбросы {{device}}',
      ),
    ),
    ts(
      'conntrack',
      { desc: 'NAT песочниц и браузера.' },
      q('node_nf_conntrack_entries', 'записей'),
      q('node_nf_conntrack_entries_limit', 'предел'),
    ),
    ts('Смещение часов', { unit: 's' }, q('node_timex_offset_seconds', 'смещение')),
    ts(
      'Дескрипторы файлов',
      {},
      q('node_filefd_allocated', 'открыто'),
      q('node_filefd_maximum', 'предел'),
    ),
    table(
      'Юниты systemd платформы',
      { w: 12 },
      q('node_systemd_unit_state{state=~"active|failed|activating"} == 1', '', {
        instant: true,
        format: 'table',
      }),
    ),
  ],
)

const containers = board(
  'raditi-tech-containers',
  'Контейнеры',
  'Сервисы против своих лимитов cpus и mem_limit, троттлинг, перезапуски, OOM; песочницы и сессии браузера — суммой по видам (план 112, §3.3).',
  [
    ts(
      'CPU по сервисам',
      { unit: 'short', desc: 'Ядер.' },
      q('raditi:service_cpu_cores:rate5m', '{{service}}'),
    ),
    shares(
      'CPU против лимита',
      {},
      qi('raditi:service_cpu_cores:rate5m / raditi:service_cpu_limit_cores', '{{service}}'),
    ),
    ts('Память по сервисам', { unit: 'bytes' }, q('raditi:service_memory_bytes', '{{service}}')),
    shares(
      'Память против лимита',
      {},
      qi('raditi:service_memory_bytes / raditi:service_memory_limit_bytes', '{{service}}'),
    ),
    ts(
      'Троттлинг CPU',
      { unit: 'percentunit', desc: 'Доля периодов, когда сервис упёрся в cpus.' },
      q('raditi:service_cpu_throttled:ratio5m > 0', '{{service}}'),
    ),
    table(
      'Перезапуски за час',
      {},
      q('raditi:service_restarts:1h > 0', '', { instant: true, format: 'table' }),
    ),
    ts(
      'OOM в контейнерах',
      { bars: true },
      q(
        svc(
          'increase(container_oom_events_total{container_label_com_docker_compose_service!=""}[1h])',
        ) + ' > 0',
        '{{service}}',
      ),
      q('raditi:kind_oom_events:increase1h > 0', '{{kind}}'),
    ),
    ts(
      'Сеть по сервисам (отдача)',
      { unit: 'Bps' },
      q(
        svc(
          rate5(
            'container_network_transmit_bytes_total{container_label_com_docker_compose_service!=""}',
          ),
        ),
        '{{service}}',
      ),
    ),
    row('Свои контейнеры платформы'),
    ts('Сколько по видам', {}, q('raditi:kind_containers', '{{kind}}')),
    ts(
      'Память по видам',
      { unit: 'bytes', stack: true },
      q('raditi:kind_memory_bytes', '{{kind}}'),
    ),
    ts('CPU по видам', { desc: 'Ядер.' }, q('raditi:kind_cpu_cores:rate5m', '{{kind}}')),
    ts('Самый большой по памяти', { unit: 'bytes' }, q('raditi:kind_memory_max_bytes', '{{kind}}')),
  ],
)

const postgres = board(
  'raditi-tech-postgres',
  'PostgreSQL',
  'Соединения по приложениям, транзакции, кэш, блокировки, размеры и vacuum таблиц, чекпоинты, самые дорогие запросы (pg_stat_statements; план 112, §3.4).',
  [
    stat(
      'База отвечает',
      {
        thresholds: [
          [0, 'red'],
          [1, GREEN],
        ],
      },
      qi('pg_up'),
    ),
    stat(
      'Соединений',
      {
        unit: 'percentunit',
        thresholds: [
          [0.6, 'orange'],
          [0.8, 'red'],
        ],
      },
      qi('sum(pg_stat_activity_count) / max(pg_settings_max_connections)'),
    ),
    stat(
      'Попадания в кэш',
      {
        unit: 'percentunit',
        decimals: 2,
        thresholds: [
          [0, 'red'],
          [0.95, 'orange'],
          [0.99, GREEN],
        ],
      },
      qi(
        'sum(rate(pg_stat_database_blks_hit{datname="raditi"}[1h])) / (sum(rate(pg_stat_database_blks_hit{datname="raditi"}[1h])) + sum(rate(pg_stat_database_blks_read{datname="raditi"}[1h])))',
      ),
    ),
    stat('Размер базы', { unit: 'bytes' }, qi('pg_database_size_bytes{datname="raditi"}')),
    stat(
      'Самая длинная транзакция',
      {
        unit: 's',
        thresholds: [
          [60, 'orange'],
          [300, 'red'],
        ],
      },
      qi('max(pg_long_running_transactions_oldest_timestamp_seconds)'),
    ),
    stat(
      'Взаимных блокировок за сутки',
      { thresholds: [[1, 'orange']] },
      qi('sum(increase(pg_stat_database_deadlocks{datname="raditi"}[1d]))'),
    ),
    ts(
      'Соединения по приложениям',
      {
        stack: true,
        desc: 'application_name из DATABASE_URL: web, core, llm, mcp, browser, preview, migrate; Grafana и экспортёр — своими ролями.',
      },
      q(
        'sum by (application_name, usename) (pg_stat_activity_count{datname="raditi"}) > 0',
        '{{application_name}} {{usename}}',
      ),
    ),
    ts(
      'Соединения по состоянию',
      {},
      q('sum by (state) (pg_stat_activity_count{datname="raditi"}) > 0', '{{state}}'),
      q('max(pg_settings_max_connections)', 'предел'),
    ),
    ts(
      'Транзакции в секунду',
      {},
      q('rate(pg_stat_database_xact_commit{datname="raditi"}[5m])', 'commit'),
      q('rate(pg_stat_database_xact_rollback{datname="raditi"}[5m])', 'rollback'),
    ),
    ts(
      'Строки в секунду',
      { stack: true },
      ...['fetched', 'inserted', 'updated', 'deleted'].map((kind) =>
        q(`rate(pg_stat_database_tup_${kind}{datname="raditi"}[5m])`, kind),
      ),
    ),
    ts(
      'Блокировки по режимам',
      {},
      q('sum by (mode) (pg_locks_count{datname="raditi"}) > 0', '{{mode}}'),
    ),
    ts(
      'Временные файлы',
      { unit: 'Bps', desc: 'Сортировки и хеши, не уместившиеся в work_mem.' },
      q('rate(pg_stat_database_temp_bytes{datname="raditi"}[5m])', 'байт'),
    ),
    ts('Размер базы', { unit: 'bytes' }, q('pg_database_size_bytes{datname="raditi"}', 'raditi')),
    ts(
      'Чекпоинты и WAL',
      {},
      q('increase(pg_stat_checkpointer_num_timed_total[1h])', 'по времени, за час'),
      q('increase(pg_stat_checkpointer_num_requested_total[1h])', 'по требованию, за час'),
      q('pg_wal_segments', 'сегментов WAL'),
    ),
    table(
      'Самые большие таблицы',
      { unit: 'bytes', w: 12, h: 10 },
      q(
        'topk(15, pg_stat_user_tables_table_size_bytes{datname="raditi"} + pg_stat_user_tables_index_size_bytes{datname="raditi"})',
        '',
        { instant: true, format: 'table' },
      ),
    ),
    table(
      'Мёртвые строки',
      {
        w: 12,
        h: 10,
        desc: 'Очереди и журналы (task_events, outbox_events) растут быстрее всего.',
      },
      q('topk(15, pg_stat_user_tables_n_dead_tup{datname="raditi"} > 0)', '', {
        instant: true,
        format: 'table',
      }),
    ),
    table(
      'Самые дорогие запросы за час',
      {
        w: 24,
        h: 10,
        unit: 's',
        desc: 'Время выполнения за час. Текст нормализован: каждая константа — $1, значений клиентов в нём нет.',
      },
      q(
        'topk(15, sum by (queryid, user) (increase(pg_stat_statements_seconds_total{datname="raditi"}[1h]))) * on (queryid) group_left (query) max by (queryid, query) (pg_stat_statements_query_id)',
        '',
        { instant: true, format: 'table' },
      ),
    ),
  ],
  { from: 'now-24h' },
)

const queues = board(
  'raditi-tech-queues',
  'Очереди и Redis',
  'Redis (память, вытеснения, клиенты), очереди BullMQ core по длине ключей, outbox и запуски расписаний (план 112, §3.5).',
  [
    stat(
      'Redis отвечает',
      {
        thresholds: [
          [0, 'red'],
          [1, GREEN],
        ],
      },
      qi('redis_up'),
    ),
    stat(
      'Память Redis',
      {
        unit: 'percentunit',
        thresholds: [
          [0.7, 'orange'],
          [0.85, 'red'],
        ],
      },
      qi('redis_memory_used_bytes / redis_memory_max_bytes'),
    ),
    stat(
      'Вытеснено ключей',
      { thresholds: [[1, 'red']] },
      qi('sum(increase(redis_evicted_keys_total[1d])) or vector(0)'),
    ),
    stat('Клиентов', {}, qi('redis_connected_clients')),
    stat(
      'Outbox: не отправлено',
      {
        thresholds: [
          [50, 'orange'],
          [500, 'red'],
        ],
      },
      s(
        `SELECT COALESCE(sum(events), 0) AS value FROM ops_outbox_now WHERE status = 'pending'`,
        'table',
      ),
    ),
    stat(
      'Outbox: самое старое',
      {
        unit: 's',
        thresholds: [
          [300, 'orange'],
          [600, 'red'],
        ],
      },
      s(
        `SELECT COALESCE(max(oldest_s), 0) AS value FROM ops_outbox_now WHERE status = 'pending'`,
        'table',
      ),
    ),
    ts(
      'Очереди: ждут',
      { desc: 'Длина bull:<очередь>:wait и prioritized.' },
      q('sum by (key) (redis_key_size{key=~"bull:.+:(wait|prioritized)"})', '{{key}}'),
    ),
    ts('Очереди: идут', {}, q('sum by (key) (redis_key_size{key=~"bull:.+:active"})', '{{key}}')),
    ts(
      'Очереди: отложены',
      {},
      q('sum by (key) (redis_key_size{key=~"bull:.+:delayed"})', '{{key}}'),
    ),
    ts('Очереди: упали', {}, q('sum by (key) (redis_key_size{key=~"bull:.+:failed"})', '{{key}}')),
    ts(
      'Redis: память',
      { unit: 'bytes' },
      q('redis_memory_used_bytes', 'занято'),
      q('redis_memory_max_bytes', 'maxmemory'),
    ),
    ts('Redis: команды в секунду', {}, q('rate(redis_commands_processed_total[5m])', 'команд')),
    table(
      'Outbox: не отправлено',
      { units: { oldest_s: 's' } },
      s(
        `SELECT topic, type, status, events, oldest_s, max_attempts FROM ops_outbox_now ORDER BY oldest_s DESC LIMIT 30`,
        'table',
      ),
    ),
    ts(
      'Outbox: задержка отправки p95',
      { unit: 's' },
      s(
        `SELECT hour AS time, topic AS metric, max(lag_p95_s) AS value FROM ops_outbox_hourly WHERE $__timeFilter(hour) GROUP BY 1, 2 ORDER BY 1`,
      ),
    ),
    ts(
      'Расписания: запуски по исходу',
      { bars: true, stack: true },
      s(
        `SELECT day AS time, status || ' ' || reason AS metric, sum(runs) AS value FROM ops_scheduled_runs_daily WHERE $__timeFilter(day) GROUP BY 1, 2 ORDER BY 1`,
      ),
    ),
    ts(
      'Расписания: опоздание старта p95',
      { unit: 's' },
      s(
        `SELECT day AS time, trigger AS metric, max(late_p95_s) AS value FROM ops_scheduled_runs_daily WHERE $__timeFilter(day) GROUP BY 1, 2 ORDER BY 1`,
      ),
    ),
    row('BullMQ и outbox по метрикам core'),
    ts(
      'Задания очередей по состоянию',
      { stack: true },
      q('sum by (queue, state) (raditi_queue_jobs{state!="completed"})', '{{queue}} {{state}}'),
    ),
    ts(
      'Самое старое ждущее задание',
      { unit: 's', thresholds: [[300, 'orange']] },
      q('max by (queue) (raditi_queue_oldest_waiting_seconds)', '{{queue}}'),
    ),
    ts(
      'Outbox: ждут и самое старое',
      { desc: 'Число неотправленных событий и возраст самого старого, с.' },
      q('max(raditi_outbox_pending)', 'ждут'),
      q('max(raditi_outbox_oldest_pending_seconds)', 'самое старое, с'),
    ),
    ts(
      'Outbox: доставки в час',
      { stack: true },
      q('sum by (result) (increase(raditi_outbox_deliveries_total[1h]))', '{{result}}'),
    ),
    ts(
      'Уведомления по каналу',
      { stack: true },
      q(
        'sum by (channel, result) (increase(raditi_notifications_total[1h]))',
        '{{channel}} {{result}}',
      ),
    ),
    ts(
      'Telegram: обновления бота',
      { stack: true },
      q('sum by (result) (increase(raditi_telegram_updates_total[1h]))', '{{result}}'),
    ),
  ],
)

const turns = board(
  'raditi-tech-turns',
  'Ходы агента',
  'От сообщения клиента до ответа: очередь, старт, длительность, исходы и причины отказов, назначения раннеру, аудит хода (план 112, §3.6).',
  [
    table(
      'Задачи сейчас',
      {
        w: 12,
        h: 7,
        units: { oldest_s: 's' },
        desc: 'Незавершённые задачи по статусу spec §7; oldest_s — сколько самая старая стоит в этом статусе.',
      },
      s(`SELECT status, kind, tasks, oldest_s FROM ops_tasks_now ORDER BY status, kind`, 'table'),
    ),
    ts(
      'Ходы по исходу',
      { bars: true, stack: true, h: 7 },
      s(
        `SELECT hour AS time, status AS metric, sum(turns) AS value FROM ops_turns_hourly WHERE $__timeFilter(hour) GROUP BY 1, 2 ORDER BY 1`,
      ),
    ),
    ts(
      'Ожидание клиента p50 и p95',
      {
        unit: 's',
        desc: 'От сообщения клиента до запуска хода, который на него отвечает: очередь, песочница (тёплая или новая), снимок сессии.',
      },
      s(
        `SELECT hour AS time, 'p50' AS metric, max(wait_p50_s) AS value FROM ops_turns_hourly WHERE $__timeFilter(hour) GROUP BY 1 UNION ALL SELECT hour, 'p95', max(wait_p95_s) FROM ops_turns_hourly WHERE $__timeFilter(hour) GROUP BY 1 ORDER BY 1`,
      ),
    ),
    ts(
      'Длительность хода p50, p95, максимум',
      { unit: 's' },
      s(
        `SELECT hour AS time, 'p50' AS metric, max(run_p50_s) AS value FROM ops_turns_hourly WHERE $__timeFilter(hour) GROUP BY 1 UNION ALL SELECT hour, 'p95', max(run_p95_s) FROM ops_turns_hourly WHERE $__timeFilter(hour) GROUP BY 1 UNION ALL SELECT hour, 'максимум', max(run_max_s) FROM ops_turns_hourly WHERE $__timeFilter(hour) GROUP BY 1 ORDER BY 1`,
      ),
    ),
    ts(
      'Длительность p95 по виду задачи',
      { unit: 's' },
      s(
        `SELECT hour AS time, kind AS metric, max(run_p95_s) AS value FROM ops_turns_hourly WHERE $__timeFilter(hour) GROUP BY 1, 2 ORDER BY 1`,
      ),
    ),
    table(
      'Причины неудачных ходов',
      { h: 8 },
      s(
        `SELECT reason, status, kind, sum(turns)::int AS turns FROM ops_turn_failures_daily WHERE $__timeFilter(day) GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 20`,
        'table',
      ),
    ),
    ts(
      'Неудачные ходы по причине',
      { bars: true, stack: true },
      s(
        `SELECT day AS time, reason AS metric, sum(turns) AS value FROM ops_turn_failures_daily WHERE $__timeFilter(day) GROUP BY 1, 2 ORDER BY 1`,
      ),
    ),
    ts(
      'Назначения раннеру: исход',
      {
        bars: true,
        stack: true,
        desc: 'recovered — назначение, которое пришлось восстанавливать.',
      },
      s(
        `SELECT day AS time, outcome AS metric, sum(assignments) AS value FROM ops_turn_assignments_daily WHERE $__timeFilter(day) GROUP BY 1, 2 UNION ALL SELECT day, 'recovered', sum(recovered) FROM ops_turn_assignments_daily WHERE $__timeFilter(day) GROUP BY 1 ORDER BY 1`,
      ),
    ),
    ts(
      'Раннер забирает ход: p95',
      { unit: 's' },
      s(
        `SELECT day AS time, executor AS metric, max(claim_p95_s) AS value FROM ops_turn_assignments_daily WHERE $__timeFilter(day) GROUP BY 1, 2 ORDER BY 1`,
      ),
    ),
    row('Аудит законченных ходов (core)'),
    ts(
      'Вызовов модели за ход: p50 и p95',
      {},
      ...[0.5, 0.95].map((p) =>
        q(
          `histogram_quantile(${p}, sum by (le) (rate(raditi_turn_model_steps_bucket[1h])))`,
          `p${p * 100}`,
        ),
      ),
    ),
    ts(
      'Максимальный контекст хода: p95',
      { unit: 'short' },
      q(
        'histogram_quantile(0.95, sum by (le, outcome) (rate(raditi_turn_max_context_tokens_bucket[1h])))',
        '{{outcome}}',
      ),
    ),
    ts(
      'Неудачных вызовов инструментов подряд: p95',
      {},
      q('histogram_quantile(0.95, sum by (le) (rate(raditi_turn_bad_tool_run_bucket[1h])))', 'p95'),
    ),
    ts(
      'Неудачные исследования: доля, p50',
      { unit: 'percentunit' },
      q(
        'histogram_quantile(0.5, sum by (le) (rate(raditi_turn_research_failed_ratio_bucket[1h])))',
        'p50',
      ),
    ),
    ts(
      'Аудит утверждений',
      { stack: true },
      q('sum by (outcome) (increase(raditi_claims_audit_total[1h]))', '{{outcome}}'),
    ),
    ts(
      'Сырые логи хода',
      {},
      q(
        'sum by (outcome) (increase(raditi_turn_raw_log_segments_total[1h]))',
        'сегменты {{outcome}}',
      ),
      q('increase(raditi_turn_raw_log_batch_skipped_lines_total[1h])', 'отброшено строк'),
    ),
    row('Ходы по метрикам core'),
    ts(
      'Задачи по статусам',
      { stack: true, desc: 'Незавершённые статусы spec §7.' },
      q(
        'sum by (status) (raditi_tasks{status!~"done|failed|cancelled|rolled_back"})',
        '{{status}}',
      ),
    ),
    ts(
      'Самая старая задача в очереди',
      { unit: 's', thresholds: [[600, 'red']] },
      q('max(raditi_task_oldest_queued_age_seconds)', 'возраст'),
    ),
    ts(
      'Ожидание хода в очереди: p50 и p95',
      { unit: 's', desc: 'От постановки хода в очередь до его старта.' },
      q(
        'histogram_quantile(0.5, sum by (le) (rate(raditi_turn_queue_wait_seconds_bucket[30m])))',
        'p50',
      ),
      q(
        'histogram_quantile(0.95, sum by (le) (rate(raditi_turn_queue_wait_seconds_bucket[30m])))',
        'p95',
      ),
    ),
    ts(
      'Длительность хода p95 по исходу',
      { unit: 's' },
      q(
        'histogram_quantile(0.95, sum by (le, outcome) (rate(raditi_turn_duration_seconds_bucket[1h])))',
        '{{outcome}} p95',
      ),
    ),
    ts(
      'Ходы по исходу в час',
      { bars: true, stack: true },
      q('sum by (outcome) (increase(raditi_turn_duration_seconds_count[1h]))', '{{outcome}}'),
    ),
    ts(
      'Вызовы инструментов агента в час',
      { stack: true, desc: 'Имя инструмента — из закрытого списка, остальное — other.' },
      q('topk(15, sum by (tool) (increase(raditi_tool_calls_total[1h])))', '{{tool}}'),
    ),
    ts(
      'Неудачные вызовы инструментов в час',
      { stack: true },
      q('topk(15, sum by (tool) (increase(raditi_tool_calls_total{ok="false"}[1h])))', '{{tool}}'),
    ),
    ts(
      'Быстрые правки артефактов',
      { desc: 'План 98: число по исходу в час и p95 длительности, с.' },
      q('sum by (result) (increase(raditi_artifact_edits_total[1h]))', '{{result}}'),
      q(
        'histogram_quantile(0.95, sum by (le) (rate(raditi_artifact_edit_seconds_bucket[1h])))',
        'p95, с',
      ),
    ),
  ],
  { from: 'now-7d', refresh: '5m' },
)

const sandbox = board(
  'raditi-tech-sandbox',
  'Песочница',
  'Контейнеры ходов под gVisor: сколько их, память и CPU по видам, OOM, сеть; раннер и сторож как сервисы; место под Docker (план 112, §3.7). Раннер, старт, подготовка по фазам, тёплый пул, снимки и выход в сеть — по метрикам core и отчётам раннера (этап 2).',
  [
    stat('Песочниц сейчас', {}, qi('sum(raditi:kind_containers{kind="sandbox"}) or vector(0)')),
    stat(
      'Шлюзов песочниц',
      {},
      qi('sum(raditi:kind_containers{kind="sandbox-gateway"}) or vector(0)'),
    ),
    stat(
      'Раннер',
      {
        thresholds: [
          [0, 'red'],
          [1, GREEN],
        ],
        desc: 'Контейнер раннера жив (cAdvisor видел его за минуту).',
      },
      qi(
        'count(time() - container_last_seen{container_label_com_docker_compose_service="runner"} < 60) or vector(0)',
      ),
    ),
    stat(
      'Сторож',
      {
        thresholds: [
          [0, 'red'],
          [1, GREEN],
        ],
      },
      qi(
        'count(time() - container_last_seen{container_label_com_docker_compose_service="watchdog"} < 60) or vector(0)',
      ),
    ),
    stat(
      'OOM песочниц за час',
      { thresholds: [[1, 'orange']] },
      qi('sum(raditi:kind_oom_events:increase1h{kind="sandbox"}) or vector(0)'),
    ),
    stat(
      'Docker: свободно',
      {
        unit: 'percentunit',
        thresholds: [
          [0, 'red'],
          [0.1, 'orange'],
          [0.2, GREEN],
        ],
      },
      qi(
        'min(node_filesystem_avail_bytes{mountpoint="/"} / node_filesystem_size_bytes{mountpoint="/"})',
      ),
    ),
    ts(
      'Песочницы и аренды',
      {},
      q('raditi:kind_containers{kind=~"sandbox|sandbox-gateway|turn-lease"}', '{{kind}}'),
    ),
    ts(
      'Память песочниц',
      { unit: 'bytes' },
      q('raditi:kind_memory_bytes{kind="sandbox"}', 'всего'),
      q('raditi:kind_memory_max_bytes{kind="sandbox"}', 'самая большая'),
    ),
    ts(
      'CPU песочниц',
      { desc: 'Ядер.' },
      q('raditi:kind_cpu_cores:rate5m{kind=~"sandbox|sandbox-gateway"}', '{{kind}}'),
    ),
    ts(
      'Сеть песочниц (отдача)',
      { unit: 'Bps' },
      q('raditi:kind_network_transmit_bytes:rate5m{kind=~"sandbox|sandbox-gateway"}', '{{kind}}'),
    ),
    ts(
      'Раннер и сторож',
      { unit: 'bytes' },
      q('raditi:service_memory_bytes{service=~"runner|watchdog"}', 'память {{service}}'),
      q('raditi:service_memory_limit_bytes{service=~"runner|watchdog"}', 'предел {{service}}'),
    ),
    ts(
      'Ожидание клиента p95 (очередь, песочница, снимок)',
      { unit: 's' },
      s(
        `SELECT hour AS time, driver AS metric, max(wait_p95_s) AS value FROM ops_turns_hourly WHERE $__timeFilter(hour) GROUP BY 1, 2 ORDER BY 1`,
      ),
    ),
    row('Раннер и песочницы по метрикам core'),
    stat(
      'Раннеров на связи',
      {
        thresholds: [
          [0, 'red'],
          [1, GREEN],
        ],
      },
      qi('sum(raditi_runners_connected) or vector(0)'),
    ),
    stat(
      'Раннер был',
      {
        unit: 's',
        thresholds: [
          [60, 'orange'],
          [120, 'red'],
        ],
      },
      qi('time() - max(raditi_runner_last_seen_timestamp_seconds)'),
    ),
    stat(
      'Тёплый пул: попадания за сутки',
      { unit: 'percentunit', decimals: 0 },
      qi(
        'sum(increase(raditi_sandbox_warm_total{result="hit"}[1d])) / sum(increase(raditi_sandbox_warm_total[1d]))',
      ),
    ),
    ts(
      'Старт песочницы: p50 и p95',
      { unit: 's' },
      q(
        'histogram_quantile(0.5, sum by (le) (rate(raditi_sandbox_start_seconds_bucket[30m])))',
        'p50',
      ),
      q(
        'histogram_quantile(0.95, sum by (le) (rate(raditi_sandbox_start_seconds_bucket[30m])))',
        'p95',
      ),
    ),
    ts(
      'Подготовка хода p95 по фазе',
      { unit: 's' },
      q(
        'histogram_quantile(0.95, sum by (le, phase) (rate(raditi_turn_prepare_seconds_bucket[30m])))',
        '{{phase}} p95',
      ),
    ),
    ts(
      'Снимки сессий: p95 по операции',
      { unit: 's' },
      q(
        'histogram_quantile(0.95, sum by (le, op) (rate(raditi_snapshot_seconds_bucket[1h])))',
        '{{op}} p95',
      ),
    ),
    ts(
      'Снимки сессий: размер p95',
      { unit: 'bytes' },
      q(
        'histogram_quantile(0.95, sum by (le, op) (rate(raditi_snapshot_bytes_bucket[1h])))',
        '{{op}} p95',
      ),
    ),
    stat(
      'Тёплых песочниц ждут',
      {
        desc: 'Контейнеры законченных ходов, которые ждут следующего хода той же задачи, из предела.',
      },
      qi('sum(raditi_sandbox_warm_pool{state="idle"}) or vector(0)'),
    ),
    stat('Предел тёплых', {}, qi('sum(raditi_sandbox_warm_pool{state="limit"}) or vector(0)')),
    ts(
      'Выход песочниц в сеть по исходу',
      {
        stack: true,
        desc: 'Соединения прокси выхода клиента (client-egress) в час: ok — пропущено, forbidden_* — запрещено правилами; хостов в метриках нет.',
      },
      q('sum by (result) (increase(raditi_sandbox_egress_total[1h])) > 0', '{{result}}'),
    ),
    ts(
      'Ошибки снимков и exec',
      { bars: true, stack: true },
      q(
        'sum by (op, reason) (increase(raditi_snapshot_errors_total[1h]))',
        'снимок {{op}} {{reason}}',
      ),
      q('sum by (reason) (increase(raditi_sandbox_exec_errors_total[1h]))', 'exec {{reason}}'),
    ),
  ],
  { from: 'now-24h' },
)

const browser = board(
  'raditi-tech-browser',
  'Облачный браузер',
  'Сессии Chromium, трансляция клиенту, действия агента, просьбы о помощи, поиск и чтение страниц (план 112, §3.8).',
  [
    stat('Сессий сейчас', {}, qi('sum(raditi_browser_sessions) or vector(0)')),
    stat('Зрителей', {}, qi('sum(raditi_browser_viewers) or vector(0)')),
    stat(
      'Ошибок действий за час',
      {
        thresholds: [
          [1, 'orange'],
          [10, 'red'],
        ],
      },
      qi('sum(increase(raditi_browser_actions_total{result!="ok"}[1h])) or vector(0)'),
    ),
    stat(
      'Сброшено кадров за час',
      { thresholds: [[100, 'orange']] },
      qi('sum(increase(raditi_browser_frames_dropped_total[1h])) or vector(0)'),
    ),
    stat(
      'Память сессий',
      { unit: 'bytes' },
      qi('sum(raditi:kind_memory_bytes{kind=~"browser-.+"}) or vector(0)'),
    ),
    stat(
      'Запуск сессии p95, сутки',
      {
        unit: 's',
        thresholds: [
          [15, 'orange'],
          [30, 'red'],
        ],
      },
      s(
        `SELECT COALESCE(max(launch_p95_s), 0) AS value FROM ops_browser_sessions_hourly WHERE hour >= now() - interval '24 hours'`,
        'table',
      ),
    ),
    ts(
      'Сессии и зрители',
      {},
      q('sum(raditi_browser_sessions)', 'сессии'),
      q('sum(raditi_browser_viewers)', 'зрители'),
    ),
    ts(
      'Действия агента',
      { unit: 'short', stack: true, desc: 'По инструменту и результату, за 5 минут.' },
      q(
        'sum by (tool, result) (increase(raditi_browser_actions_total[5m])) > 0',
        '{{tool}} {{result}}',
      ),
    ),
    ts(
      'Трансляция: кадры',
      {},
      q('sum(rate(raditi_browser_frames_sent_total[5m]))', 'отправлено в секунду'),
      q('sum by (reason) (rate(raditi_browser_frames_dropped_total[5m]))', 'сброшено {{reason}}'),
    ),
    ts(
      'Трансляция: время p95',
      {
        unit: 's',
        desc: 'ack — кадр дошёл до зрителя, rtt — ping/pong, draw — отрисовка в кабинете.',
      },
      ...['ack', 'rtt', 'draw'].map((kind) =>
        q(
          `histogram_quantile(0.95, sum by (le) (rate(raditi_browser_stream_${kind}_seconds_bucket[5m])))`,
          kind,
        ),
      ),
    ),
    ts(
      'Сессии по исходу',
      { bars: true, stack: true },
      s(
        `SELECT hour AS time, status || ' ' || close_reason AS metric, sum(sessions) AS value FROM ops_browser_sessions_hourly WHERE $__timeFilter(hour) GROUP BY 1, 2 ORDER BY 1`,
      ),
    ),
    ts(
      'Запуск и жизнь сессии p95',
      { unit: 's' },
      s(
        `SELECT hour AS time, 'запуск' AS metric, max(launch_p95_s) AS value FROM ops_browser_sessions_hourly WHERE $__timeFilter(hour) GROUP BY 1 UNION ALL SELECT hour, 'жизнь', max(life_p95_s) FROM ops_browser_sessions_hourly WHERE $__timeFilter(hour) GROUP BY 1 ORDER BY 1`,
      ),
    ),
    table(
      'Ошибки и просьбы о помощи',
      {
        desc: 'help_reason — агент попросил клиента (капча, вход); handed_over — клиент брал управление.',
      },
      s(
        `SELECT status, close_reason, error_code, help_reason, sum(sessions)::int AS sessions, sum(handed_over)::int AS handed_over FROM ops_browser_sessions_hourly WHERE $__timeFilter(hour) GROUP BY 1, 2, 3, 4 ORDER BY 5 DESC LIMIT 20`,
        'table',
      ),
    ),
    ts(
      'Память Chromium по ролям',
      { unit: 'bytes', stack: true },
      q('raditi:kind_memory_bytes{kind=~"browser-.+"}', '{{kind}}'),
    ),
    row('Поиск и чтение страниц'),
    ts(
      'Поиск: вызовы по статусу',
      { bars: true, stack: true },
      s(
        `SELECT hour AS time, status AS metric, sum(calls) AS value FROM ops_web_search_hourly WHERE $__timeFilter(hour) GROUP BY 1, 2 ORDER BY 1`,
      ),
    ),
    ts(
      'Поиск: задержка p95',
      { unit: 's' },
      s(
        `SELECT hour AS time, 'p95' AS metric, max(latency_p95_s) AS value FROM ops_web_search_hourly WHERE $__timeFilter(hour) GROUP BY 1 ORDER BY 1`,
      ),
    ),
    ts(
      'Чтение страниц по ответу',
      { bars: true, stack: true },
      s(
        `SELECT hour AS time, status_class || ' ' || code AS metric, sum(reads) AS value FROM ops_web_reads_hourly WHERE $__timeFilter(hour) GROUP BY 1, 2 ORDER BY 1`,
      ),
    ),
    ts(
      'Чтение страниц: время p95 и сайтов',
      { unit: 's' },
      s(
        `SELECT hour AS time, 'время p95' AS metric, max(time_p95_s) AS value FROM ops_web_reads_hourly WHERE $__timeFilter(hour) GROUP BY 1 ORDER BY 1`,
      ),
    ),
    row('Запуск и действия по метрикам воркера'),
    ts(
      'Запуск сессии: p50 и p95',
      { unit: 's', thresholds: [[30, 'orange']] },
      q(
        'histogram_quantile(0.5, sum by (le) (rate(raditi_browser_session_start_seconds_bucket[30m])))',
        'p50',
      ),
      q(
        'histogram_quantile(0.95, sum by (le) (rate(raditi_browser_session_start_seconds_bucket[30m])))',
        'p95',
      ),
    ),
    ts(
      'Действие агента p95 по инструменту',
      { unit: 's' },
      q(
        'histogram_quantile(0.95, sum by (le, tool) (rate(raditi_browser_action_seconds_bucket[1h])))',
        '{{tool}} p95',
      ),
    ),
    ts(
      'Закрытые сессии по причине',
      { bars: true, stack: true },
      q('sum by (reason) (increase(raditi_browser_sessions_closed_total[1h]))', '{{reason}}'),
    ),
  ],
  { from: 'now-24h' },
)

const model = board(
  'raditi-tech-model',
  'Модель и шлюз llm',
  'Шлюз модели: запросы и отказы, окна пула, параметры запросов (размеры, токены), ответы провайдера и длительность вызовов (план 112, §3.9).',
  [
    stat('Активных запросов', {}, qi('sum(raditi_llm_active_requests) or vector(0)')),
    stat(
      'Окно 5 ч: свободно',
      {
        unit: 'percentunit',
        thresholds: [
          [0, 'red'],
          [0.2, 'orange'],
          [0.4, GREEN],
        ],
      },
      qi('min(raditi_llm_pool_window_remaining_ratio{window="5h"})'),
    ),
    stat(
      'Неделя: свободно',
      {
        unit: 'percentunit',
        thresholds: [
          [0, 'red'],
          [0.15, 'orange'],
          [0.3, GREEN],
        ],
      },
      qi('min(raditi_llm_pool_window_remaining_ratio{window="week"})'),
    ),
    stat(
      'Расход не записан',
      { thresholds: [[1, 'red']] },
      qi('sum(increase(raditi_llm_persistence_failed_total[1d])) or vector(0)'),
    ),
    stat(
      'Вызовов за сутки',
      {},
      s(
        `SELECT COALESCE(sum(calls), 0) AS value FROM ops_llm_calls_hourly WHERE hour >= now() - interval '24 hours'`,
        'table',
      ),
    ),
    stat(
      'Вызов p95, сутки',
      { unit: 's' },
      s(
        `SELECT COALESCE(max(time_p95_s), 0) AS value FROM ops_llm_calls_hourly WHERE hour >= now() - interval '24 hours'`,
        'table',
      ),
    ),
    ts(
      'Шлюз: запросы, завершённые, отказы',
      { unit: 'reqps' },
      q('sum(rate(raditi_llm_requests_total[5m]))', 'запросы'),
      q('sum(rate(raditi_llm_completed_total[5m]))', 'завершены'),
      q('sum(rate(raditi_llm_refusals_total[5m]))', 'отказы'),
    ),
    ts(
      'Учёт расхода',
      {},
      q('sum(increase(raditi_llm_estimated_total[1h]))', 'оценён без usage'),
      q('sum(increase(raditi_llm_usage_late_total[1h]))', 'usage опоздал'),
      q('sum(increase(raditi_llm_persistence_retries_total[1h]))', 'повторы записи'),
      q('sum(increase(raditi_llm_persistence_failed_total[1h]))', 'не записан'),
    ),
    ts(
      'Окна пула: свободно',
      { unit: 'percentunit', max: 1 },
      q('raditi_llm_pool_window_remaining_ratio', '{{backend}} {{window}}'),
    ),
    ts(
      'Отказы окон пространств',
      { stack: true },
      q(
        'sum by (tier, window, point) (increase(raditi_workspace_window_refusals_total[1h])) > 0',
        '{{tier}} {{window}} {{point}}',
      ),
      q('sum(increase(raditi_pass_limits_out_total[1h])) > 0', 'лимиты пула кончились'),
    ),
    ts(
      'Вызовы по исходу',
      { bars: true, stack: true },
      s(
        `SELECT hour AS time, state || ' ' || upstream_status AS metric, sum(calls) AS value FROM ops_llm_calls_hourly WHERE $__timeFilter(hour) GROUP BY 1, 2 ORDER BY 1`,
      ),
    ),
    ts(
      'Длительность вызова p50 и p95',
      { unit: 's' },
      s(
        `SELECT hour AS time, model || ' p50' AS metric, max(time_p50_s) AS value FROM ops_llm_calls_hourly WHERE $__timeFilter(hour) GROUP BY 1, 2 UNION ALL SELECT hour, model || ' p95', max(time_p95_s) FROM ops_llm_calls_hourly WHERE $__timeFilter(hour) GROUP BY 1, 2 ORDER BY 1`,
      ),
    ),
    ts(
      'Размер запроса: p50, p95, максимум',
      { unit: 'bytes', desc: 'Тело запроса песочницы к модели: растёт с контекстом хода.' },
      s(
        `SELECT hour AS time, 'p50' AS metric, max(request_bytes_p50) AS value FROM ops_llm_calls_hourly WHERE $__timeFilter(hour) GROUP BY 1 UNION ALL SELECT hour, 'p95', max(request_bytes_p95) FROM ops_llm_calls_hourly WHERE $__timeFilter(hour) GROUP BY 1 UNION ALL SELECT hour, 'максимум', max(request_bytes_max) FROM ops_llm_calls_hourly WHERE $__timeFilter(hour) GROUP BY 1 ORDER BY 1`,
      ),
    ),
    ts(
      'Входные токены (оценка) и ответ: p95',
      {},
      s(
        `SELECT hour AS time, 'вход, токенов' AS metric, max(input_tokens_est_p95) AS value FROM ops_llm_calls_hourly WHERE $__timeFilter(hour) GROUP BY 1 UNION ALL SELECT hour, 'ответ, байт', max(response_bytes_p95) FROM ops_llm_calls_hourly WHERE $__timeFilter(hour) GROUP BY 1 ORDER BY 1`,
      ),
    ),
    ts(
      'Токены по видам',
      { bars: true, stack: true },
      s(
        `SELECT hour AS time, k.metric, sum(k.value) AS value FROM ops_tokens_hourly t CROSS JOIN LATERAL (VALUES ('вход без кэша', t.input_uncached), ('чтение кэша', t.cache_read), ('запись кэша', t.cache_write), ('выход', t.output), ('рассуждение', t.reasoning)) AS k(metric, value) WHERE $__timeFilter(hour) GROUP BY 1, 2 ORDER BY 1`,
      ),
    ),
    table(
      'Ответы провайдера и сигналы',
      {},
      s(
        `SELECT model, route, state, upstream_status, signal, sum(calls)::int AS calls FROM ops_llm_calls_hourly WHERE $__timeFilter(hour) GROUP BY 1, 2, 3, 4, 5 ORDER BY 6 DESC LIMIT 25`,
        'table',
      ),
    ),
    row('Задержки и ответы провайдера (шлюз)'),
    ts(
      'До первого токена: p50 и p95',
      { unit: 's', thresholds: [[30, 'orange']] },
      q('histogram_quantile(0.5, sum by (le) (rate(raditi_llm_ttft_seconds_bucket[15m])))', 'p50'),
      q('histogram_quantile(0.95, sum by (le) (rate(raditi_llm_ttft_seconds_bucket[15m])))', 'p95'),
    ),
    ts(
      'Длительность вызова p95 по модели',
      { unit: 's' },
      q(
        'histogram_quantile(0.95, sum by (le, model) (rate(raditi_llm_request_seconds_bucket[15m])))',
        '{{model}} p95',
      ),
    ),
    ts(
      'Вызовы по исходу',
      { stack: true },
      q('sum by (outcome) (rate(raditi_llm_request_seconds_count[5m]))', '{{outcome}}'),
    ),
    ts(
      'Ответы провайдера по статусу',
      { stack: true, unit: 'reqps' },
      q('sum by (status, signal) (rate(raditi_llm_upstream_total[5m]))', '{{status}} {{signal}}'),
    ),
    ts(
      'Токены в секунду',
      { stack: true },
      q('sum by (kind) (rate(raditi_llm_tokens_total[5m]))', '{{kind}}'),
    ),
    ts(
      'Токены в час по модели',
      { stack: true },
      q('sum by (model) (increase(raditi_llm_tokens_total[1h]))', '{{model}}'),
    ),
  ],
  { from: 'now-24h' },
)

const apps = board(
  'raditi-tech-apps',
  'Приложения',
  'Процессы Node: event loop, куча, GC, дескрипторы, перезапуски; внутренние счётчики core (план 112, §3.10).',
  [
    ts(
      'Event loop p99',
      { unit: 's', thresholds: [[0.5, 'red']] },
      q('nodejs_eventloop_lag_p99_seconds', '{{app}}'),
    ),
    ts('Куча', { unit: 'bytes' }, q('nodejs_heap_size_used_bytes', '{{app}}')),
    ts(
      'Память процесса (RSS)',
      { unit: 'bytes' },
      q('process_resident_memory_bytes{app!=""}', '{{app}}'),
    ),
    ts(
      'CPU процесса',
      { desc: 'Ядер.' },
      q('rate(process_cpu_seconds_total{app!=""}[5m])', '{{app}}'),
    ),
    ts(
      'GC: время в секунду',
      { unit: 's' },
      q('sum by (app) (rate(nodejs_gc_duration_seconds_sum[5m]))', '{{app}}'),
    ),
    ts('Активные дескрипторы', {}, q('sum by (app) (nodejs_active_handles_total)', '{{app}}')),
    table(
      'Время работы процессов',
      { unit: 'dtdurations' },
      q('time() - process_start_time_seconds{app!=""}', '', { instant: true, format: 'table' }),
    ),
    ts(
      'core: очистка и продление',
      { stack: true },
      q('sum by (kind) (increase(raditi_retention_swept_total[1h])) > 0', 'очистка {{kind}}'),
      q(
        'sum by (job, outcome) (increase(raditi_billing_renewal_rows_total[1h])) > 0',
        'продление {{job}} {{outcome}}',
      ),
    ),
    ts(
      'Прокси Telegram',
      {},
      q('raditi_telegram_proxy_pool_size', 'прокси в пуле'),
      q('increase(raditi_telegram_proxy_tunnels_total[1h])', 'туннелей за час'),
      q('increase(raditi_telegram_proxy_failed_total[1h])', 'отказов за час'),
    ),
    ts('Страницы', {}, q('sum by (state) (raditi_pages_trees)', 'сайтов {{state}}')),
    row('web: процедуры tRPC, маршруты API, SSE, вебхуки'),
    ts(
      'tRPC: вызовы в секунду, топ 10',
      { unit: 'reqps' },
      q('topk(10, sum by (procedure) (rate(raditi_trpc_calls_total[5m])))', '{{procedure}}'),
    ),
    ts(
      'tRPC: ошибки по коду',
      { stack: true, unit: 'reqps' },
      q(
        'sum by (procedure, code) (rate(raditi_trpc_calls_total{code!="OK"}[5m])) > 0',
        '{{procedure}} {{code}}',
      ),
    ),
    ts(
      'tRPC: p95 самых медленных процедур',
      { unit: 's' },
      q(
        'topk(10, histogram_quantile(0.95, sum by (le, procedure) (rate(raditi_trpc_duration_seconds_bucket[15m]))))',
        '{{procedure}}',
      ),
    ),
    ts(
      'Маршруты API: p95',
      { unit: 's', desc: 'Шаблон маршрута App Router, не настоящий путь.' },
      q(
        'topk(10, histogram_quantile(0.95, sum by (le, route) (rate(raditi_http_request_duration_seconds_bucket[15m]))))',
        '{{route}}',
      ),
    ),
    ts(
      'Маршруты API: 5xx',
      { stack: true, unit: 'reqps' },
      q('sum by (route) (rate(raditi_http_requests_total{status="5xx"}[5m])) > 0', '{{route}}'),
    ),
    ts('Открытые потоки SSE', {}, q('sum(raditi_sse_streams)', 'потоков')),
    ts(
      'Вебхуки по источнику и исходу',
      { stack: true },
      q('sum by (source, result) (increase(raditi_webhooks_total[1h]))', '{{source}} {{result}}'),
    ),
  ],
)

const storage = board(
  'raditi-tech-storage',
  'Хранилища и Vault',
  'SeaweedFS (S3 платформы) и OpenBao (план 112, §3.11).',
  [
    stat(
      'S3 отвечает',
      {
        thresholds: [
          [0, 'red'],
          [1, GREEN],
        ],
      },
      qi('up{job="seaweedfs"}'),
    ),
    stat(
      'Vault открыт',
      {
        thresholds: [
          [0, 'red'],
          [1, GREEN],
        ],
        desc: 'sys/health = 200: распечатан и активен.',
      },
      qi('probe_success{probe="vault"}'),
    ),
    stat('Vault: ответ', { unit: 's' }, qi('probe_duration_seconds{probe="vault"}')),
    stat(
      'Тома S3: свободно',
      { unit: 'percentunit' },
      qi(
        'min(node_filesystem_avail_bytes{mountpoint="/"} / node_filesystem_size_bytes{mountpoint="/"})',
      ),
    ),
    ts(
      'S3: запросы по типу',
      { unit: 'reqps', stack: true },
      q('sum by (type) (rate(SeaweedFS_s3_request_total[5m]))', '{{type}}'),
    ),
    ts(
      'S3: ошибки',
      { unit: 'reqps' },
      q(
        'sum by (type, code) (rate(SeaweedFS_s3_request_total{code!~"2..|3..|"}[5m])) > 0',
        '{{type}} {{code}}',
      ),
    ),
    ts(
      'S3: задержка p95',
      { unit: 's' },
      q(
        'histogram_quantile(0.95, sum by (le, type) (rate(SeaweedFS_s3_request_seconds_bucket[5m])))',
        '{{type}}',
      ),
    ),
    ts(
      'S3: объём томов',
      { unit: 'bytes' },
      q('sum by (type) (SeaweedFS_volumeServer_total_disk_size)', '{{type}}'),
    ),
    ts(
      'Vault: время ответа health',
      { unit: 's' },
      q('probe_duration_seconds{probe="vault"}', 'health'),
    ),
    ts(
      'S3 и Vault: память',
      { unit: 'bytes' },
      q('raditi:service_memory_bytes{service="s3"}', 's3'),
    ),
  ],
)

const outside = board(
  'raditi-tech-outside',
  'Внешние зависимости',
  'Пробы blackbox: платформа через свой край и сервисы, без которых она не работает — Z.ai, ЮKassa, Sendsay, Telegram через прокси (план 112, §3.12).',
  [
    table(
      'Доступность сейчас',
      { w: 12, h: 9 },
      q('probe_success', '', { instant: true, format: 'table' }),
    ),
    table(
      'Сертификаты проверок: до конца срока',
      { unit: 'dtdurations', w: 12, h: 9 },
      q('probe_ssl_earliest_cert_expiry - time()', '', { instant: true, format: 'table' }),
    ),
    ts('Доступность', { min: 0, max: 1 }, q('probe_success', '{{probe}}')),
    ts('Время ответа', { unit: 's' }, q('probe_duration_seconds', '{{probe}}')),
    ts(
      'Фазы ответа: DNS, соединение, TLS, первый байт',
      { unit: 's', stack: true },
      q(
        'sum by (probe, phase) (probe_http_duration_seconds{phase=~"resolve|connect|tls|processing"})',
        '{{probe}} {{phase}}',
      ),
    ),
    ts('HTTP-статус', {}, q('probe_http_status_code', '{{probe}}')),
  ],
)

// ---- the logs (stage 3: Loki) -------------------------------------------------------------------

const ACCESS = '{service="traefik", status_class=~".+"}'

const access = board(
  'raditi-tech-access',
  'Журнал доступа',
  'Что у нас запрашивают: пути с подстановками вместо id, токенов и почты (:id, :token, :email, :n), ответы, время и роутеры; без адресов людей и user-agent. Строки — Loki, 14 дней (план 112, §4, этап 3).',
  [
    ts(
      'Запросы по классу ответа',
      { bars: true, stack: true, w: 24 },
      l(`sum by (status_class) (count_over_time(${ACCESS} [$__auto]))`, '{{status_class}}'),
    ),
    table(
      'Самые частые пути',
      { h: 10 },
      li(`topk(20, sum by (method, path) (count_over_time(${ACCESS} | logfmt [$__range])))`),
    ),
    table(
      'Самые медленные пути, p95, мс',
      { h: 10 },
      li(`topk(20, quantile_over_time(0.95, ${ACCESS} | logfmt | unwrap ms [$__range]) by (path))`),
    ),
    table(
      'Пути с 4xx',
      { h: 10 },
      li(
        `topk(20, sum by (status, path) (count_over_time({service="traefik", status_class="4xx"} | logfmt [$__range])))`,
      ),
    ),
    table(
      'Пути с 5xx',
      { h: 10 },
      li(
        `topk(20, sum by (status, path) (count_over_time({service="traefik", status_class="5xx"} | logfmt [$__range])))`,
      ),
    ),
    table(
      '429 — отказы по частоте',
      { h: 8, desc: 'Пути, на которых край или приложение отказали из-за частоты запросов.' },
      li(
        `topk(20, sum by (path) (count_over_time({service="traefik", status_class="4xx"} | logfmt | status="429" [$__range])))`,
      ),
    ),
    table(
      'Роутеры: запросы и байты',
      { h: 10 },
      li(`sum by (router) (sum_over_time(${ACCESS} | logfmt | unwrap size [$__range]))`),
    ),
    logs('Последние ответы 5xx', {}, l('{service="traefik", status_class="5xx"}')),
  ],
  { from: 'now-24h', refresh: '5m' },
)

const ERRORS = 'detected_level=~"error|fatal|critical"'

const logsBoard = board(
  'raditi-tech-logs',
  'Журналы',
  'Логи сервисов compose и хоста из journald: адреса людей, почта и телефоны заменены, имён контейнеров нет — только сервис или служба хоста. Песочницы, шлюзы и сессии браузера пишут в свой журнал Docker, а не в journald, — их здесь нет. 14 дней. Сюда ведёт ссылка «Журналы» с любого дашборда «Техники» с тем же временем (план 112, этап 3).',
  [
    ts(
      'Ошибки по сервису',
      { bars: true, stack: true, desc: 'Строки, которые Loki по тексту признал ошибками.' },
      l(`sum by (service) (count_over_time({service=~".+"} | ${ERRORS} [$__auto]))`, '{{service}}'),
    ),
    ts(
      'Строк в секунду по сервису',
      { stack: true },
      l('sum by (service) (rate({service=~".+"} [$__auto]))', '{{service}}'),
    ),
    ts(
      'Хост: строки служб, Docker и ядра',
      { stack: true },
      l('sum by (unit) (count_over_time({unit=~".+"} [$__auto]))', '{{unit}}'),
    ),
    logs(
      'Журнал сервиса',
      { h: 16, desc: 'Сервис и текст для поиска — в переменных вверху.' },
      l('{service=~"$service"} |~ "(?i)$search"'),
    ),
    logs('Только ошибки', {}, l(`{service=~"$service"} | ${ERRORS}`)),
    logs('Ядро и Docker: OOM, перезапуски', {}, l('{unit=~"kernel|docker|containerd"}')),
    logs('Службы хоста Радити', {}, l('{unit=~"raditi-.+"}')),
  ],
  {
    from: 'now-1h',
    refresh: '1m',
    vars: [
      {
        name: 'service',
        label: 'Сервис',
        type: 'query',
        datasource: LOKI,
        query: 'label_values(service)',
        definition: 'label_values(service)',
        refresh: 2,
        multi: true,
        includeAll: true,
        allValue: '.+',
        current: { selected: true, text: ['All'], value: ['$__all'] },
        sort: 1,
      },
      {
        name: 'search',
        label: 'Текст',
        type: 'textbox',
        query: '',
        current: { text: '', value: '' },
      },
    ],
  },
)

export const DASHBOARDS = [
  overview,
  edge,
  server,
  containers,
  postgres,
  queues,
  turns,
  sandbox,
  browser,
  model,
  apps,
  storage,
  outside,
  access,
  logsBoard,
]

/** File name → contents of grafana/tech. */
export function files() {
  return Object.fromEntries(
    DASHBOARDS.map((board) => [`${board.uid}.json`, `${JSON.stringify(board, null, 2)}\n`]),
  )
}

if (import.meta.main) {
  const dir = new URL('./tech/', import.meta.url)
  mkdirSync(dir, { recursive: true })
  for (const name of readdirSync(dir)) rmSync(new URL(name, dir))
  for (const [name, contents] of Object.entries(files()))
    writeFileSync(new URL(name, dir), contents)
  process.stdout.write(`tech-dashboards: ${DASHBOARDS.length} dashboards written\n`)
}
