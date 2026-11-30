-- The business dashboards (docs/plan/110-business-dashboards.md): the operator's monthly costs,
-- the flag of the platform's own workspaces and the analytics_* views Grafana reads through the
-- read-only role raditi_analytics. The views live in the schema of the migration under one
-- prefix (a separate schema would be shared by every test schema of @repo/db), run with the
-- rights of their owner, and show no email, phone or text: the reader is granted them alone.
-- Days and months are of Europe/Moscow (ЭК11); money stays numeric (rule 8).
BEGIN;

CREATE TYPE "OperatingCostCategory" AS ENUM ('model_plan', 'model_api', 'infra', 'payment_fee', 'tax', 'marketing', 'team', 'other');

ALTER TABLE "workspaces" ADD COLUMN "internal" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "operating_costs" (
  "id" UUID NOT NULL,
  "month" DATE NOT NULL,
  "category" "OperatingCostCategory" NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL,
  "subscription_account_id" UUID,
  "note" VARCHAR(500),
  "created_by" VARCHAR(128),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "operating_costs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "operating_costs_month_check" CHECK ("month" = date_trunc('month', "month")::date),
  -- Zero is a fact too: «the API costs nothing apart from the plan» stops its estimate (ЭК15)
  CONSTRAINT "operating_costs_amount_check" CHECK ("amount" >= 0)
);

CREATE INDEX "operating_costs_month_idx" ON "operating_costs"("month");

CREATE INDEX "operating_costs_subscription_account_id_idx" ON "operating_costs"("subscription_account_id");

ALTER TABLE "operating_costs" ADD CONSTRAINT "operating_costs_subscription_account_id_fkey" FOREIGN KEY ("subscription_account_id") REFERENCES "subscription_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The workspaces of clients: synthetic ones never count (ЭК9). Every other view joins this one.
CREATE VIEW "analytics_workspaces" AS
SELECT
  w.id AS workspace_id,
  w.name AS workspace_name,
  (SELECT u.name FROM members m JOIN users u ON u.id = m.user_id
    WHERE m.workspace_id = w.id AND m.role = 'owner'
    ORDER BY m.created_at, m.id LIMIT 1) AS owner_name,
  w.internal,
  w.created_at,
  (SELECT p.name FROM subscriptions s JOIN plans p ON p.id = s.plan_id
    WHERE s.workspace_id = w.id AND s.status IN ('trial', 'active', 'past_due')
    LIMIT 1) AS tariff
FROM workspaces w
WHERE w.data_class = 'client';

-- Cash basis (ЭК4): a payment on the day it was paid, a refund on the day it was refunded.
CREATE VIEW "analytics_revenue_daily" AS
SELECT r.day, r.workspace_id, w.internal, r.kind::text AS kind,
  SUM(r.paid) AS paid_rub, SUM(r.refunded) AS refunded_rub, SUM(r.payments)::int AS payments
FROM (
  SELECT (o.paid_at AT TIME ZONE 'Europe/Moscow')::date AS day, o.workspace_id, o.kind,
    o.amount AS paid, 0::numeric AS refunded, 1 AS payments
  FROM orders o WHERE o.paid_at IS NOT NULL
  UNION ALL
  SELECT (o.refunded_at AT TIME ZONE 'Europe/Moscow')::date, o.workspace_id, o.kind,
    0::numeric, COALESCE(o.refunded_amount, o.amount), 0
  FROM orders o WHERE o.refunded_at IS NOT NULL
) r
JOIN analytics_workspaces w ON w.workspace_id = r.workspace_id
GROUP BY r.day, r.workspace_id, w.internal, r.kind;

-- The calls of the model. accounting_rub is the accounting cost (the API price × 1.30, spec §17);
-- api_estimate_rub is what an API call cost the platform until the statement is entered (ЭК7):
-- the accounting cost without the margin, cautious for models with k > 1 (plan 108).
CREATE VIEW "analytics_model_usage_daily" AS
SELECT
  (u.occurred_at AT TIME ZONE 'Europe/Moscow')::date AS day,
  t.workspace_id,
  w.internal,
  a.label AS account,
  CASE p.kind WHEN 'subscription' THEN 'plan' ELSE 'api' END AS account_kind,
  count(*)::int AS calls,
  count(*) FILTER (WHERE u.billable)::int AS billable_calls,
  SUM(u.input_uncached_tokens)::bigint AS input_uncached_tokens,
  SUM(u.cache_read_tokens)::bigint AS cache_read_tokens,
  SUM(u.output_tokens)::bigint AS output_tokens,
  SUM(u.cost_rub) AS accounting_rub,
  SUM(u.cost_rub / r.rub_per_credit) AS customer_credits,
  COALESCE(SUM(u.plan_credits), 0) AS plan_credits,
  COALESCE(SUM(u.cost_rub / 1.30) FILTER (WHERE p.kind = 'api'), 0) AS api_estimate_rub
FROM token_usage u
JOIN tasks t ON t.id = u.task_id
JOIN analytics_workspaces w ON w.workspace_id = t.workspace_id
JOIN subscription_accounts a ON a.id = u.subscription_account_id
JOIN llm_providers p ON p.id = a.provider_id
LEFT JOIN LATERAL (
  SELECT c.rub_per_credit FROM credit_rates c
  WHERE c.effective_from <= u.occurred_at ORDER BY c.effective_from DESC LIMIT 1
) r ON true
GROUP BY 1, t.workspace_id, w.internal, a.label, p.kind;

CREATE VIEW "analytics_operating_costs_monthly" AS
SELECT c.month, c.category::text AS category, SUM(c.amount) AS amount_rub, count(*)::int AS entries
FROM operating_costs c
GROUP BY c.month, c.category;

-- What the model cost the platform per client and month. The plan's fee of the month is shared by
-- the plan credits the workspace used (ЭК8); the API is the statement of the month shared by the
-- estimates, or the estimate itself while no statement is entered (ЭК7).
CREATE VIEW "analytics_model_cost_monthly" AS
WITH usage AS (
  SELECT date_trunc('month', d.day)::date AS month, d.workspace_id, d.internal,
    SUM(d.accounting_rub) AS accounting_rub, SUM(d.customer_credits) AS customer_credits,
    SUM(d.plan_credits) AS plan_credits, SUM(d.api_estimate_rub) AS api_estimate_rub
  FROM analytics_model_usage_daily d
  GROUP BY 1, d.workspace_id, d.internal
), totals AS (
  SELECT month, SUM(plan_credits) AS plan_credits, SUM(api_estimate_rub) AS api_estimate_rub
  FROM usage GROUP BY month
), facts AS (
  SELECT month,
    SUM(amount) FILTER (WHERE category = 'model_plan') AS plan_rub,
    SUM(amount) FILTER (WHERE category = 'model_api') AS api_rub
  FROM operating_costs GROUP BY month
)
SELECT u.month, u.workspace_id, u.internal, u.accounting_rub, u.customer_credits, u.plan_credits,
  CASE WHEN t.plan_credits > 0 THEN COALESCE(f.plan_rub, 0) * u.plan_credits / t.plan_credits
    ELSE 0 END AS plan_share_rub,
  CASE WHEN f.api_rub IS NULL THEN u.api_estimate_rub
    WHEN t.api_estimate_rub > 0 THEN f.api_rub * u.api_estimate_rub / t.api_estimate_rub
    ELSE 0 END AS api_rub,
  f.api_rub IS NULL AS api_is_estimate,
  f.plan_rub IS NULL AS plan_missing
FROM usage u
JOIN totals t ON t.month = u.month
LEFT JOIN facts f ON f.month = u.month;

CREATE VIEW "analytics_credit_flow_daily" AS
SELECT (l.created_at AT TIME ZONE 'Europe/Moscow')::date AS day, b.workspace_id, w.internal,
  l.unit::text AS unit, l.kind::text AS kind, SUM(l.amount) AS credits, count(*)::int AS entries
FROM credit_ledger l
JOIN billing_accounts b ON b.id = l.account_id AND b.unit = l.unit
JOIN analytics_workspaces w ON w.workspace_id = b.workspace_id
GROUP BY 1, b.workspace_id, w.internal, l.unit, l.kind;

-- What the platform still owes for credits it was paid for (ЭК4): the tariff's credits at the
-- price of the paid tariff, the pack's at the price of the last paid pack, the wallet in roubles.
-- Gifts and trial credits were not paid for: they owe nothing.
CREATE VIEW "analytics_credit_balances" AS
SELECT b.workspace_id, w.internal, b.unit::text AS unit, b.balance, b.held, b.debt,
  COALESCE(CASE b.unit
    WHEN 'credit_tariff' THEN b.balance * (
      SELECT p.price / NULLIF(p.credits_per_month, 0) FROM subscriptions s
      JOIN plans p ON p.id = s.plan_id
      WHERE s.workspace_id = b.workspace_id AND s.status IN ('active', 'past_due') LIMIT 1)
    WHEN 'credit_pack' THEN b.balance * (
      SELECT p.price / NULLIF(p.pack_credits, 0) FROM orders o JOIN plans p ON p.id = o.plan_id
      WHERE o.workspace_id = b.workspace_id AND o.kind = 'pack' AND o.paid_at IS NOT NULL
      ORDER BY o.paid_at DESC LIMIT 1)
    WHEN 'rub' THEN b.balance
  END, 0) AS liability_rub
FROM billing_accounts b
JOIN analytics_workspaces w ON w.workspace_id = b.workspace_id;

-- The accounting cost of the calls no charge took (the analysis of 30.11.2026, plan 110 §1):
--   charge_gap      — calls of the attempts a charge covered that it did not count: the failed
--                     passes the rules before 22.11.2026 left out;
--   not_billable    — calls the platform cut itself (token_usage.billable = false);
--   never_charged   — attempts no charge covered of a task that ended (cancelled, failed,
--                     rolled back, deleted): its reserve went back;
--   not_yet_charged — attempts of a live task no charge covered yet.
CREATE VIEW "analytics_unbilled_work_daily" AS
WITH charges AS (
  SELECT a.target_id::uuid AS task_id, a.created_at,
    COALESCE((a.meta->>'firstAttempt')::int, 1) AS first_attempt,
    COALESCE((a.meta->>'lastAttempt')::int, (a.meta->>'firstAttempt')::int, 1) AS last_attempt,
    COALESCE((a.meta->>'costRub')::numeric, 0) AS cost_rub
  FROM audit_log a
  WHERE a.action = 'billing.task.charge'
), attempts AS (
  SELECT u.task_id, u.task_attempt,
    COALESCE(SUM(u.cost_rub) FILTER (WHERE u.billable), 0) AS billable_rub,
    COALESCE(SUM(u.cost_rub) FILTER (WHERE NOT u.billable), 0) AS unbillable_rub,
    max(u.occurred_at) AS last_at
  FROM token_usage u
  GROUP BY u.task_id, u.task_attempt
), covered AS (
  SELECT c.task_id, c.created_at, c.cost_rub, COALESCE(SUM(x.billable_rub), 0) AS usage_rub
  FROM charges c
  LEFT JOIN attempts x ON x.task_id = c.task_id
    AND x.task_attempt BETWEEN c.first_attempt AND c.last_attempt
  GROUP BY c.task_id, c.created_at, c.cost_rub, c.first_attempt, c.last_attempt
), lost AS (
  SELECT task_id, created_at AS at, 'charge_gap' AS reason, usage_rub - cost_rub AS rub
  FROM covered WHERE usage_rub > cost_rub
  UNION ALL
  SELECT task_id, last_at, 'not_billable', unbillable_rub FROM attempts WHERE unbillable_rub > 0
  UNION ALL
  SELECT x.task_id, x.last_at,
    CASE WHEN t.deleted_at IS NOT NULL OR t.status IN ('cancelled', 'failed', 'rolled_back')
      THEN 'never_charged' ELSE 'not_yet_charged' END,
    x.billable_rub
  FROM attempts x JOIN tasks t ON t.id = x.task_id
  WHERE x.billable_rub > 0 AND NOT EXISTS (
    SELECT FROM charges c WHERE c.task_id = x.task_id
      AND x.task_attempt BETWEEN c.first_attempt AND c.last_attempt)
)
SELECT (l.at AT TIME ZONE 'Europe/Moscow')::date AS day, t.workspace_id, w.internal, l.reason,
  SUM(l.rub) AS accounting_rub, count(DISTINCT l.task_id)::int AS tasks
FROM lost l
JOIN tasks t ON t.id = l.task_id
JOIN analytics_workspaces w ON w.workspace_id = t.workspace_id
GROUP BY 1, t.workspace_id, w.internal, l.reason;

-- One row per person who owns a client workspace: the steps of the funnel (dashboard 3). The
-- name only, no email (ЭК3).
CREATE VIEW "analytics_funnel" AS
WITH owned AS (
  SELECT m.user_id, w.workspace_id, w.internal
  FROM members m JOIN analytics_workspaces w ON w.workspace_id = m.workspace_id
  WHERE m.role = 'owner'
), ledger AS (
  SELECT o.user_id, l.unit, l.kind, l.balance_after, l.created_at
  FROM credit_ledger l
  JOIN billing_accounts b ON b.id = l.account_id AND b.unit = l.unit
  JOIN owned o ON o.workspace_id = b.workspace_id
), paid AS (
  SELECT o.user_id, r.paid_at, r.amount
  FROM orders r JOIN owned o ON o.workspace_id = r.workspace_id
  WHERE r.paid_at IS NOT NULL
)
SELECT u.id AS user_id, u.name, u.created_at AS registered_at,
  (SELECT bool_or(o.internal) FROM owned o WHERE o.user_id = u.id) AS internal,
  (SELECT min(t.created_at) FROM tasks t WHERE t.created_by_id = u.id) AS first_chat_at,
  (SELECT max(t.created_at) FROM tasks t WHERE t.created_by_id = u.id) AS last_chat_at,
  (SELECT count(*) FROM tasks t WHERE t.created_by_id = u.id)::int AS chats,
  (SELECT min(l.created_at) FROM ledger l WHERE l.user_id = u.id AND l.kind = 'charge')
    AS first_charge_at,
  (SELECT min(l.created_at) FROM ledger l WHERE l.user_id = u.id AND l.kind = 'charge'
    AND l.unit = 'credit_gift' AND l.balance_after <= 0) AS gift_spent_at,
  (SELECT min(p.paid_at) FROM paid p WHERE p.user_id = u.id) AS first_paid_at,
  (SELECT count(*) FROM paid p WHERE p.user_id = u.id)::int AS paid_orders,
  (SELECT COALESCE(SUM(p.amount), 0) FROM paid p WHERE p.user_id = u.id) AS paid_rub
FROM users u
WHERE EXISTS (SELECT FROM owned o WHERE o.user_id = u.id);

-- Profit and loss by month (dashboard 1). Revenue leaves the internal workspaces out (the owner
-- paying himself is no revenue); costs are the platform's whoever caused them. The fee and the
-- tax are NULL until entered: the dashboard estimates them by its constants (ЭК5, ЭК6). The API
-- is the statement or, without one, the estimate (ЭК7).
CREATE VIEW "analytics_pnl_monthly" AS
WITH revenue AS (
  SELECT date_trunc('month', day)::date AS month, SUM(paid_rub) AS paid_rub,
    SUM(refunded_rub) AS refunded_rub, SUM(payments)::int AS payments
  FROM analytics_revenue_daily WHERE NOT internal GROUP BY 1
), usage AS (
  SELECT date_trunc('month', day)::date AS month, SUM(accounting_rub) AS accounting_rub,
    SUM(api_estimate_rub) AS api_estimate_rub
  FROM analytics_model_usage_daily GROUP BY 1
), costs AS (
  SELECT month,
    SUM(amount) FILTER (WHERE category = 'model_plan') AS model_plan_rub,
    SUM(amount) FILTER (WHERE category = 'model_api') AS model_api_rub,
    SUM(amount) FILTER (WHERE category = 'infra') AS infra_rub,
    SUM(amount) FILTER (WHERE category = 'payment_fee') AS payment_fee_rub,
    SUM(amount) FILTER (WHERE category = 'tax') AS tax_rub,
    SUM(amount) FILTER (WHERE category = 'marketing') AS marketing_rub,
    SUM(amount) FILTER (WHERE category = 'team') AS team_rub,
    SUM(amount) FILTER (WHERE category = 'other') AS other_rub
  FROM operating_costs GROUP BY month
), months AS (
  SELECT month FROM revenue UNION SELECT month FROM usage UNION SELECT month FROM costs
)
SELECT m.month,
  COALESCE(r.paid_rub, 0) AS paid_rub,
  COALESCE(r.refunded_rub, 0) AS refunded_rub,
  COALESCE(r.paid_rub, 0) - COALESCE(r.refunded_rub, 0) AS net_revenue_rub,
  COALESCE(r.payments, 0) AS payments,
  c.payment_fee_rub,
  c.tax_rub,
  COALESCE(c.model_plan_rub, 0) AS model_plan_rub,
  COALESCE(c.model_api_rub, u.api_estimate_rub, 0) AS model_api_rub,
  c.model_api_rub IS NULL AS model_api_is_estimate,
  COALESCE(c.infra_rub, 0) AS infra_rub,
  COALESCE(c.marketing_rub, 0) AS marketing_rub,
  COALESCE(c.team_rub, 0) AS team_rub,
  COALESCE(c.other_rub, 0) AS other_rub,
  COALESCE(u.accounting_rub, 0) AS accounting_rub
FROM months m
LEFT JOIN revenue r ON r.month = m.month
LEFT JOIN usage u ON u.month = m.month
LEFT JOIN costs c ON c.month = m.month;

-- The reader of Grafana sees these views alone. Where the role is not there yet (dev, tests, a
-- server before its first bootstrap), infra/app/postgres/init-roles.sh grants them when it
-- creates the role.
DO $grant$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'raditi_analytics') THEN
    GRANT SELECT ON analytics_workspaces, analytics_revenue_daily, analytics_model_usage_daily,
      analytics_operating_costs_monthly, analytics_model_cost_monthly, analytics_credit_flow_daily,
      analytics_credit_balances, analytics_unbilled_work_daily, analytics_funnel,
      analytics_pnl_monthly
    TO raditi_analytics;
  END IF;
END
$grant$;

COMMIT;
