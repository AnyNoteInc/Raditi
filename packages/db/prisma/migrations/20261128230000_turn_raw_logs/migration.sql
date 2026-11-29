-- The raw output of a turn's CLI in raditi-logs (plan 101, К2, ОН19; spec §14, P12): one row a
-- segment core sealed with a data key of Transit `ws-<workspace_id>`. Only where the objects lie
-- and how big they are: no text. No foreign keys, so the row outlives its task and the sweep of
-- core removes the objects after the retention of the bucket (180 days), then the row.
BEGIN;

CREATE TABLE "turn_raw_logs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "turn_no" INTEGER NOT NULL,
    "epoch" INTEGER NOT NULL,
    "seq" INTEGER NOT NULL,
    "prefix" VARCHAR(200) NOT NULL,
    "size_bytes" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "written_at" TIMESTAMPTZ(6),

    CONSTRAINT "turn_raw_logs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "turn_raw_logs_written_check" CHECK (
      ("written_at" IS NULL AND "size_bytes" IS NULL)
      OR ("written_at" IS NOT NULL AND "size_bytes" >= 0)
    ),
    CONSTRAINT "turn_raw_logs_position_check" CHECK (
      "turn_no" > 0 AND "epoch" >= 0 AND "seq" >= 0
    )
);

CREATE INDEX "turn_raw_logs_task_id_turn_no_idx" ON "turn_raw_logs"("task_id", "turn_no");
CREATE INDEX "turn_raw_logs_created_at_idx" ON "turn_raw_logs"("created_at");

COMMIT;
