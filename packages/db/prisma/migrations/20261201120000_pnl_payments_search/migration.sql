-- Profit and loss counts every payment (owner's answer of 01.12.2026, docs/plan/110, ЭК9): the
-- money of a workspace marked internal went through ЮKassa as well, its fee and tax were paid.
-- workspaces.internal now leaves such workspaces out of the client analytics alone (Клиенты,
-- Воронка, Кредиты). Only the revenue of the view changes: the same columns, so CREATE OR REPLACE
-- keeps the grant of raditi_analytics.
--
-- The calls of search_web cost 0,50 ₽ each (owner's answer of 01.12.2026, ЭК17): a call whose
-- request reached the search provider — `ok`, `failed`, `timeout`. Not a call the provider turned
-- away (`rate_limited`, `quota_exhausted`), a refusal of the platform (`refused_*`) or a call
-- still out (status NULL). analytics_search_daily counts them by day and
-- workspace; profit and loss takes their cost as its last column, search_rub.
BEGIN;

CREATE VIEW "analytics_search_daily" AS
SELECT (c.created_at AT TIME ZONE 'Europe/Moscow')::date AS day, c.workspace_id, w.internal,
  count(*) FILTER (WHERE c.status IN ('ok', 'failed', 'timeout'))::int AS calls,
  count(*) FILTER (WHERE c.status = 'ok')::int AS ok_calls,
  count(*) FILTER (WHERE c.status IN ('failed', 'timeout'))::int AS failed_calls,
  count(*) FILTER (WHERE c.status IN ('rate_limited', 'quota_exhausted')
    OR c.status LIKE 'refused%')::int AS refused_calls,
  count(*) FILTER (WHERE c.status IN ('ok', 'failed', 'timeout')) * 0.50 AS search_rub
FROM web_search_calls c
JOIN analytics_workspaces w ON w.workspace_id = c.workspace_id
GROUP BY 1, c.workspace_id, w.internal;

CREATE OR REPLACE VIEW "analytics_pnl_monthly" AS
WITH revenue AS (
  SELECT date_trunc('month', day)::date AS month, SUM(paid_rub) AS paid_rub,
    SUM(refunded_rub) AS refunded_rub, SUM(payments)::int AS payments
  FROM analytics_revenue_daily GROUP BY 1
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
), search AS (
  SELECT date_trunc('month', day)::date AS month, SUM(search_rub) AS search_rub
  FROM analytics_search_daily GROUP BY 1
), months AS (
  SELECT month FROM revenue UNION SELECT month FROM usage UNION SELECT month FROM costs
  UNION SELECT month FROM search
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
  COALESCE(u.accounting_rub, 0) AS accounting_rub,
  COALESCE(s.search_rub, 0) AS search_rub
FROM months m
LEFT JOIN revenue r ON r.month = m.month
LEFT JOIN usage u ON u.month = m.month
LEFT JOIN costs c ON c.month = m.month
LEFT JOIN search s ON s.month = m.month;


DO $grant$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'raditi_analytics') THEN
    GRANT SELECT ON analytics_search_daily TO raditi_analytics;
  END IF;
END
$grant$;

COMMIT;
