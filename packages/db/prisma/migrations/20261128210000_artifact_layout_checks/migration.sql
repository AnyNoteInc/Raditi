-- The frames `artifact_layout` drew in a turn and what it found (plan 101, С7, С2): one row a frame
-- of an artifact a turn, the latest render; a frame unchanged since (the same `thumb_key`) is not
-- drawn again in that turn. Only keys and a count of problems: no report text.
BEGIN;

CREATE TABLE "artifact_layout_checks" (
    "task_id" UUID NOT NULL,
    "turn_no" INTEGER NOT NULL,
    "artifact_id" UUID NOT NULL,
    "frame" VARCHAR(40) NOT NULL,
    "thumb_key" CHAR(26) NOT NULL,
    "outcome" VARCHAR(8) NOT NULL,
    "problems" INTEGER NOT NULL,
    "checked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "artifact_layout_checks_pkey" PRIMARY KEY ("task_id","turn_no","artifact_id","frame"),
    CONSTRAINT "artifact_layout_checks_outcome_check" CHECK (
      ("outcome" = 'ok' AND "problems" = 0) OR ("outcome" = 'problems' AND "problems" > 0)
    )
);

CREATE INDEX "artifact_layout_checks_checked_at_idx" ON "artifact_layout_checks"("checked_at");

COMMIT;
