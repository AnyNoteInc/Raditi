-- Contract migration of columns no code reads or writes any more (docs/plan/115-codebase-reduction.md,
-- 1.5). A dropped column takes every index and constraint that names it, so the checks that also
-- guard live columns are put back without it. Narrows the schema: applied with web, core and llm
-- stopped, like 20261031110000_task_mode_dropped (infra/app/README.md, «Выкладка», steps 4–5).
BEGIN;

-- Money is not dropped unseen: a charge in roubles or a receipt that was ever issued stops the
-- migration, and the operator archives the rows first.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "tasks" WHERE "billed_rub" IS NOT NULL) THEN
    RAISE EXCEPTION 'tasks.billed_rub holds charges: archive them before dropping the column';
  END IF;
  IF EXISTS (SELECT 1 FROM "orders" WHERE "receipt_status" <> 'pending') THEN
    RAISE EXCEPTION 'orders.receipt_status holds receipts: archive them before dropping the column';
  END IF;
END
$$;

-- 54-FZ receipts were never issued (M5): the column and its type.
ALTER TABLE "orders" DROP COLUMN "receipt_status";
DROP TYPE "ReceiptStatus";

-- The per-turn LiteLLM key hash of before the llm gateway (P4); its unique index goes with it.
ALTER TABLE "task_turns" DROP COLUMN "litellm_key_hash";

-- Every driver runs the shared SANDBOX_IMAGE pinned by digest (spec §8, B16).
ALTER TABLE "agent_drivers" DROP COLUMN "image";

-- The daily limit is in credits since 17.10.2026 (M5.18).
ALTER TABLE "plans" DROP CONSTRAINT "plans_limits_check";
ALTER TABLE "plans" DROP COLUMN "tasks_per_day";
ALTER TABLE "plans" ADD CONSTRAINT "plans_limits_check"
  CHECK ((("credits_per_month" IS NULL) OR ("credits_per_month" > 0))
     AND (("pack_credits" IS NULL) OR ("pack_credits" > 0)));

-- The legacy limits of a subscription account (P4) and its OAuth refresh, removed before plan 83.
ALTER TABLE "subscription_accounts"
  DROP CONSTRAINT "subscription_accounts_json_check",
  DROP CONSTRAINT "subscription_accounts_numbers_check",
  DROP COLUMN "limits",
  DROP COLUMN "credits_seen",
  DROP COLUMN "refresh_started_at",
  DROP COLUMN "refresh_finished_at",
  DROP COLUMN "refresh_failures",
  DROP COLUMN "client_identity",
  ADD CONSTRAINT "subscription_accounts_json_check" CHECK (jsonb_typeof("limit_windows") = 'array'),
  ADD CONSTRAINT "subscription_accounts_numbers_check"
    CHECK ("credential_version" >= 0 AND "usage_missing_streak" >= 0);

-- The rouble wallet of a task: credits are charged through credit_ledger and credit_holds.
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_billed_check";
ALTER TABLE "tasks" DROP COLUMN "billed_rub";

-- A chat names neither a driver nor its last turn: the tasks of a chat say both.
ALTER TABLE "chat_sessions"
  DROP COLUMN "agent_driver_id",
  DROP COLUMN "last_turn_id";

-- Never written by the llm gateway.
ALTER TABLE "llm_calls" DROP COLUMN "upstream_response_id";

-- Never written: a push of a branch lives in the mirror of the repository (plan 84).
ALTER TABLE "git_connection_repositories" DROP COLUMN "pushed_at";

COMMIT;
