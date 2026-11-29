-- The journal of the platform's page reader `raditi_read_page` (plan 102, И2; plan 101, К1): one
-- row a read — the host, the HTTP status, the bytes, the code and the time. Never the path, the
-- query or the text of a page. The rows go with their workspace; the sweep of core deletes them
-- after 180 days (the retention of raditi-logs, spec §14).
BEGIN;

CREATE TABLE "web_page_reads" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "turn_no" INTEGER NOT NULL,
    "host" VARCHAR(253) NOT NULL,
    "status" INTEGER NOT NULL,
    "bytes" INTEGER NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "ms" INTEGER NOT NULL,
    "busy" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "web_page_reads_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "web_page_reads_values_check" CHECK (
      "turn_no" >= 0 AND "status" >= 0 AND "status" <= 599 AND "bytes" >= 0 AND "ms" >= 0
    )
);

CREATE INDEX "web_page_reads_task_id_turn_no_idx" ON "web_page_reads"("task_id", "turn_no");
CREATE INDEX "web_page_reads_workspace_id_created_at_idx" ON "web_page_reads"("workspace_id", "created_at");
CREATE INDEX "web_page_reads_created_at_idx" ON "web_page_reads"("created_at");

ALTER TABLE "web_page_reads" ADD CONSTRAINT "web_page_reads_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
