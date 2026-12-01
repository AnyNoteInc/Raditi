-- Fixes of the business dashboards after the check on production data of 01.12.2026
-- (docs/plan/110, §9). Same columns in every view, so CREATE OR REPLACE keeps the grants of
-- raditi_analytics.
--   - analytics_model_usage_daily: the pay-per-token API is the provider zai-api (or a provider
--     of kind api). Both Z.ai providers are of kind subscription — the kind says the account goes
--     through the subscription gateway, not how it is paid — so every API call counted as plan.
--   - analytics_model_cost_monthly: the plan's fee of the month that is not over yet is shared in
--     the part of the month gone by: on its first day the first user would carry all of it.
--   - analytics_funnel: the gift is spent when the charges of the gift account reach the credits
--     granted there; manual adjustments keep its balance above zero.
BEGIN;

CREATE OR REPLACE VIEW "analytics_model_usage_daily" AS
SELECT
  (u.occurred_at AT TIME ZONE 'Europe/Moscow')::date AS day,
  t.workspace_id,
  w.internal,
  a.label AS account,
  CASE WHEN (p.kind = 'api' OR p.slug = 'zai-api') THEN 'api' ELSE 'plan' END AS account_kind,
  count(*)::int AS calls,
  count(*) FILTER (WHERE u.billable)::int AS billable_calls,
  SUM(u.input_uncached_tokens)::bigint AS input_uncached_tokens,
  SUM(u.cache_read_tokens)::bigint AS cache_read_tokens,
  SUM(u.output_tokens)::bigint AS output_tokens,
  SUM(u.cost_rub) AS accounting_rub,
  SUM(u.cost_rub / r.rub_per_credit) AS customer_credits,
  COALESCE(SUM(u.plan_credits), 0) AS plan_credits,
  COALESCE(SUM(u.cost_rub / 1.30) FILTER (WHERE (p.kind = 'api' OR p.slug = 'zai-api')), 0) AS api_estimate_rub
FROM token_usage u
JOIN tasks t ON t.id = u.task_id
JOIN analytics_workspaces w ON w.workspace_id = t.workspace_id
JOIN subscription_accounts a ON a.id = u.subscription_account_id
JOIN llm_providers p ON p.id = a.provider_id
LEFT JOIN LATERAL (
  SELECT c.rub_per_credit FROM credit_rates c
  WHERE c.effective_from <= u.occurred_at ORDER BY c.effective_from DESC LIMIT 1
) r ON true
GROUP BY 1, t.workspace_id, w.internal, a.label, p.kind, p.slug;

CREATE OR REPLACE VIEW "analytics_model_cost_monthly" AS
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
    * LEAST(1, EXTRACT(EPOCH FROM (now() AT TIME ZONE 'Europe/Moscow') - u.month::timestamp)
      / EXTRACT(EPOCH FROM (u.month + interval '1 month')::timestamp - u.month::timestamp))
    ELSE 0 END AS plan_share_rub,
  CASE WHEN f.api_rub IS NULL THEN u.api_estimate_rub
    WHEN t.api_estimate_rub > 0 THEN f.api_rub * u.api_estimate_rub / t.api_estimate_rub
    ELSE 0 END AS api_rub,
  f.api_rub IS NULL AS api_is_estimate,
  f.plan_rub IS NULL AS plan_missing
FROM usage u
JOIN totals t ON t.month = u.month
LEFT JOIN facts f ON f.month = u.month;

CREATE OR REPLACE VIEW "analytics_funnel" AS
WITH owned AS (
  SELECT m.user_id, w.workspace_id, w.internal
  FROM members m JOIN analytics_workspaces w ON w.workspace_id = m.workspace_id
  WHERE m.role = 'owner'
), ledger AS (
  SELECT o.user_id, l.id, l.unit, l.kind, l.amount, l.balance_after, l.created_at
  FROM credit_ledger l
  JOIN billing_accounts b ON b.id = l.account_id AND b.unit = l.unit
  JOIN owned o ON o.workspace_id = b.workspace_id
), gift AS (
  -- The gift of sign-up is spent when the charges of the gift account reach what was granted
  -- there (ledger kind grant): manual adjustments add credits, so the balance need not reach 0.
  SELECT l.user_id, l.created_at,
    SUM(-l.amount) FILTER (WHERE l.kind = 'charge')
      OVER (PARTITION BY l.user_id ORDER BY l.created_at, l.id) AS spent,
    SUM(l.amount) FILTER (WHERE l.kind = 'grant') OVER (PARTITION BY l.user_id) AS granted
  FROM ledger l WHERE l.unit = 'credit_gift'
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
  (SELECT min(g.created_at) FROM gift g WHERE g.user_id = u.id AND g.granted > 0
    AND g.spent >= g.granted) AS gift_spent_at,
  (SELECT min(p.paid_at) FROM paid p WHERE p.user_id = u.id) AS first_paid_at,
  (SELECT count(*) FROM paid p WHERE p.user_id = u.id)::int AS paid_orders,
  (SELECT COALESCE(SUM(p.amount), 0) FROM paid p WHERE p.user_id = u.id) AS paid_rub
FROM users u
WHERE EXISTS (SELECT FROM owned o WHERE o.user_id = u.id);

COMMIT;
