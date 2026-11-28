-- The addresses a search found, as hashes (docs/plan/102-harness-eval.md, finding B; spec ВП4 as
-- changed by default in plan 102): the sha256 of each result address in its normalised form
-- (host without `www.`, path without the final slash, query; no scheme, no fragment). No phrase,
-- no title, no excerpt and no address in the clear: core only checks whether a link of an answer
-- was among the results of its turn (С2: «known from the results» or unopened). At most 50 a call;
-- existing rows get none.
BEGIN;

ALTER TABLE "web_search_calls"
  ADD COLUMN "result_url_hashes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "web_search_calls" ADD CONSTRAINT "web_search_calls_result_url_hashes_check" CHECK (
  cardinality("result_url_hashes") <= 50
);

COMMIT;
