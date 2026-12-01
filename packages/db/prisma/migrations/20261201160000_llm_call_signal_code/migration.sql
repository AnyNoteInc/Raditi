-- The adapter's code of what the provider answered on a call that did not end well
-- (`zai_1305`, `zai_http_429`), next to its kind: a throttle told from an overload afterwards
-- (docs/plan/111-free-model.md). Nullable, no backfill: older calls kept only the kind.
BEGIN;

ALTER TABLE "llm_calls" ADD COLUMN "signal_code" VARCHAR(64);

COMMIT;
