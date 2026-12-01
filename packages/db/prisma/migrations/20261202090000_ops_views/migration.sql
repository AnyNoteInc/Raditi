-- The technical dashboards (docs/plan/112-tech-dashboards.md, 112.3): the ops_* views of the
-- folder «Техника» of Grafana, read through the same read-only role as analytics_* (raditi_analytics).
-- Only aggregates by hour or day, or the current count of a state: no id of a task, workspace,
-- user, account or key, no text of a client, no host a page was read from. Durations are seconds.
-- They run with the rights of their owner, like analytics_*; nothing here changes a table.
BEGIN;

-- Tasks that are not finished, by status and kind, with the age of the oldest in its state:
-- `updated_at` moves with every change of a task, so for a queued task it is its time in the queue.
CREATE VIEW "ops_tasks_now" AS
SELECT t.status::text AS status, t.kind::text AS kind, count(*)::int AS tasks,
  EXTRACT(EPOCH FROM now() - min(t.updated_at))::int AS oldest_s
FROM tasks t
WHERE t.deleted_at IS NULL
  AND t.status NOT IN ('done', 'failed', 'rolled_back', 'cancelled')
GROUP BY 1, 2;

-- Turns by the hour they were created, by kind of task, agent driver and status: how long the
-- client waited — from the first message the turn answers (feed.request after the start of the
-- turn before it) to its start: queue, sandbox, snapshot — and how long the turn ran. A turn with
-- no message of its own (a retry) has no wait. The row of a turn is created as it starts, so its
-- own created_at says nothing of the wait.
CREATE VIEW "ops_turns_hourly" AS
SELECT date_trunc('hour', tt.created_at) AS hour, t.kind::text AS kind, tt.driver_id AS driver,
  tt.status::text AS status, count(*)::int AS turns,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM tt.started_at - r.asked_at)) AS wait_p50_s,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM tt.started_at - r.asked_at)) AS wait_p95_s,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM tt.finished_at - tt.started_at)) AS run_p50_s,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM tt.finished_at - tt.started_at)) AS run_p95_s,
  max(EXTRACT(EPOCH FROM tt.finished_at - tt.started_at)) AS run_max_s
FROM task_turns tt
JOIN tasks t ON t.id = tt.task_id
LEFT JOIN LATERAL (
  SELECT min(e.created_at) AS asked_at
  FROM task_events e
  WHERE e.task_id = tt.task_id AND e.type = 'feed.request' AND e.created_at <= tt.started_at
    AND e.created_at > COALESCE(
      (SELECT max(p.started_at) FROM task_turns p
        WHERE p.task_id = tt.task_id AND p.started_at < tt.started_at),
      '-infinity')
) r ON true
GROUP BY 1, 2, 3, 4;

-- Why turns ended badly, by day: failure_reason is a code (run_failed, timeout, exec_lost…);
-- cut short so a longer text never reaches the dashboard.
CREATE VIEW "ops_turn_failures_daily" AS
SELECT date_trunc('day', tt.created_at) AS day, t.kind::text AS kind, tt.status::text AS status,
  left(COALESCE(tt.failure_reason, 'unknown'), 48) AS reason, count(*)::int AS turns
FROM task_turns tt
JOIN tasks t ON t.id = tt.task_id
WHERE tt.status IN ('failed', 'timed_out', 'lost')
GROUP BY 1, 2, 3, 4;

-- The assignments of turns to an executor (the runner of the sandbox): how they ended, how many
-- needed a recovery, and how long a turn waited for a runner to claim it.
CREATE VIEW "ops_turn_assignments_daily" AS
SELECT date_trunc('day', a.created_at) AS day, a.executor::text AS executor,
  COALESCE(a.outcome::text, 'open') AS outcome, count(*)::int AS assignments,
  count(*) FILTER (WHERE a.recovery_attempts > 0)::int AS recovered,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM a.claimed_at - a.created_at)) AS claim_p50_s,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM a.claimed_at - a.created_at)) AS claim_p95_s
FROM turn_assignments a
GROUP BY 1, 2, 3;

-- Sessions of the cloud browser by the hour they started: how they ended, how long Chromium took
-- to be ready, how long they lived, and how often the agent asked the client for help.
CREATE VIEW "ops_browser_sessions_hourly" AS
SELECT date_trunc('hour', s.created_at) AS hour, s.status::text AS status,
  COALESCE(s.close_reason, '—') AS close_reason, COALESCE(s.error_code, '—') AS error_code,
  COALESCE(s.help_reason, '—') AS help_reason, count(*)::int AS sessions,
  count(*) FILTER (WHERE s.control_epoch > 0)::int AS handed_over,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM s.ready_at - s.created_at)) AS launch_p50_s,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM s.ready_at - s.created_at)) AS launch_p95_s,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM s.closed_at - s.created_at)) AS life_p50_s,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM s.closed_at - s.created_at)) AS life_p95_s
FROM browser_sessions s
GROUP BY 1, 2, 3, 4, 5;

-- Web search of the agent by hour: status and latency.
CREATE VIEW "ops_web_search_hourly" AS
SELECT date_trunc('hour', c.created_at) AS hour, COALESCE(c.status, 'open') AS status,
  count(*)::int AS calls,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY c.latency_ms) / 1000.0 AS latency_p50_s,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY c.latency_ms) / 1000.0 AS latency_p95_s
FROM web_search_calls c
GROUP BY 1, 2;

-- Pages the agent read by hour: the class of the answer, the code of the reader, busy sites; the
-- number of distinct hosts, never the hosts themselves.
CREATE VIEW "ops_web_reads_hourly" AS
SELECT date_trunc('hour', r.created_at) AS hour,
  CASE WHEN r.status BETWEEN 100 AND 599 THEN (r.status / 100)::text || 'xx' ELSE 'none' END AS status_class,
  r.code, r.busy, count(*)::int AS reads, count(DISTINCT r.host)::int AS hosts,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY r.ms) / 1000.0 AS time_p50_s,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY r.ms) / 1000.0 AS time_p95_s,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY r.bytes) AS bytes_p95
FROM web_page_reads r
GROUP BY 1, 2, 3, 4;

-- The outbox now: what is not published yet, by topic and type, and the age of its oldest event.
CREATE VIEW "ops_outbox_now" AS
SELECT o.topic, o.type, o.status::text AS status, count(*)::int AS events,
  EXTRACT(EPOCH FROM now() - min(o.created_at))::int AS oldest_s, max(o.attempts) AS max_attempts
FROM outbox_events o
WHERE o.status <> 'published'
GROUP BY 1, 2, 3;

-- Published events by hour and how long they waited.
CREATE VIEW "ops_outbox_hourly" AS
SELECT date_trunc('hour', o.published_at) AS hour, o.topic, count(*)::int AS events,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM o.published_at - o.created_at)) AS lag_p50_s,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM o.published_at - o.created_at)) AS lag_p95_s
FROM outbox_events o
WHERE o.published_at IS NOT NULL
GROUP BY 1, 2;

-- Runs of scheduled tasks by the day they were due: how they ended and how late they started.
CREATE VIEW "ops_scheduled_runs_daily" AS
SELECT date_trunc('day', r.due_at) AS day, r.trigger, r.status, COALESCE(r.reason, '—') AS reason,
  count(*)::int AS runs, COALESCE(sum(r.missed_count), 0)::int AS missed,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM r.started_at - r.due_at)) AS late_p50_s,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM r.started_at - r.due_at)) AS late_p95_s
FROM scheduled_runs r
GROUP BY 1, 2, 3, 4;

-- Calls of the model through the llm gateway by hour: the parameters of the requests (sizes, the
-- estimate of input tokens), what the provider answered, and how long the calls took. By model
-- and route, never by account or key.
CREATE VIEW "ops_llm_calls_hourly" AS
SELECT date_trunc('hour', c.started_at) AS hour, m.slug AS model, c.route, c.state::text AS state,
  COALESCE(c.upstream_status::text, '—') AS upstream_status, COALESCE(c.signal, '—') AS signal,
  count(*)::int AS calls,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY c.request_bytes) AS request_bytes_p50,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY c.request_bytes) AS request_bytes_p95,
  max(c.request_bytes) AS request_bytes_max,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY c.response_bytes) AS response_bytes_p95,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY c.estimated_input_tokens) AS input_tokens_est_p95,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM c.finished_at - c.started_at)) AS time_p50_s,
  percentile_cont(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM c.finished_at - c.started_at)) AS time_p95_s
FROM llm_calls c
JOIN llm_models m ON m.id = c.model_id
GROUP BY 1, 2, 3, 4, 5, 6;

-- Tokens by hour, model and agent driver: what the turns sent and got back.
CREATE VIEW "ops_tokens_hourly" AS
SELECT date_trunc('hour', u.occurred_at) AS hour, m.slug AS model, u.driver_id AS driver,
  u.estimated, count(*)::int AS calls,
  sum(u.input_uncached_tokens)::bigint AS input_uncached, sum(u.cache_read_tokens)::bigint AS cache_read,
  sum(u.cache_write_tokens)::bigint AS cache_write, sum(u.output_tokens)::bigint AS output,
  sum(u.reasoning_tokens)::bigint AS reasoning
FROM token_usage u
JOIN llm_models m ON m.id = u.model_id
GROUP BY 1, 2, 3, 4;

-- The reader of Grafana sees these views too. Where the role is not there yet, init-roles.sh
-- grants every analytics_* and ops_* view when it creates the role.
DO $grant$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'raditi_analytics') THEN
    GRANT SELECT ON ops_tasks_now, ops_turns_hourly, ops_turn_failures_daily,
      ops_turn_assignments_daily, ops_browser_sessions_hourly, ops_web_search_hourly,
      ops_web_reads_hourly, ops_outbox_now, ops_outbox_hourly, ops_scheduled_runs_daily,
      ops_llm_calls_hourly, ops_tokens_hourly
    TO raditi_analytics;
  END IF;
END
$grant$;

COMMIT;
