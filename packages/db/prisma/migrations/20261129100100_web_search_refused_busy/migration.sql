-- A search the queue of mcp refused before it left (RequestPacer: no turn within the wait) is a
-- refusal, not a call (plan 102, И6; plan 101, ВЯ3): `refused_busy`, latency 0, counted toward no
-- limit — neither the turn's nor the month's. A `rate_limited` answer of the service stays a call.
BEGIN;

ALTER TABLE "web_search_calls" DROP CONSTRAINT "web_search_calls_finished_check";

ALTER TABLE "web_search_calls" ADD CONSTRAINT "web_search_calls_finished_check" CHECK (
  ("status" IS NULL AND "latency_ms" IS NULL AND "finished_at" IS NULL)
  OR ("status" IN ('ok', 'timeout', 'rate_limited', 'quota_exhausted', 'failed')
    AND "latency_ms" >= 0 AND "finished_at" IS NOT NULL)
  OR ("status" IN ('refused_turn', 'refused_credits', 'refused_service', 'refused_busy')
    AND "latency_ms" = 0 AND "finished_at" IS NOT NULL)
);

COMMIT;
