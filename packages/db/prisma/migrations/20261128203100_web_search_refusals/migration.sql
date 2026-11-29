-- Refusals of the agent's web search are rows too (plan 101, С5; spec §20, ВП4): a call refused by
-- the limit of a turn, by the ceiling of the service or for want of credits is written with its
-- status, never left for the service, and counts toward no limit. Still no query and no results.
BEGIN;

ALTER TABLE "web_search_calls" DROP CONSTRAINT "web_search_calls_finished_check";

-- What a finished call says of itself: a status with its latency, or neither while it is out; a
-- refusal is finished when it is written, with no time of its own.
ALTER TABLE "web_search_calls" ADD CONSTRAINT "web_search_calls_finished_check" CHECK (
  ("status" IS NULL AND "latency_ms" IS NULL AND "finished_at" IS NULL)
  OR ("status" IN ('ok', 'timeout', 'rate_limited', 'quota_exhausted', 'failed')
    AND "latency_ms" >= 0 AND "finished_at" IS NOT NULL)
  OR ("status" IN ('refused_turn', 'refused_credits', 'refused_service')
    AND "latency_ms" = 0 AND "finished_at" IS NOT NULL)
);

COMMIT;
