-- The built-in MCP server «Почта» (docs/plan/107-agent-mail.md, Пч1–Пч8): the letters the agent
-- reserves in a turn by `mail_send`; core sends them to the verified email of the chat's author at
-- the end of a completed pass. A new table and a wider CHECK: no data is changed.
BEGIN;

CREATE TABLE "mail_reservations" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "turn_no" INTEGER NOT NULL,
    "user_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "outcome" VARCHAR(8),
    "reason" VARCHAR(24),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(6),

    CONSTRAINT "mail_reservations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "mail_reservations_open_idx" ON "mail_reservations"("task_id", "turn_no") WHERE ("outcome" IS NULL);
CREATE INDEX "mail_reservations_user_id_created_at_idx" ON "mail_reservations"("user_id", "created_at");
CREATE INDEX "mail_reservations_workspace_id_created_at_idx" ON "mail_reservations"("workspace_id", "created_at");
CREATE INDEX "mail_reservations_task_id_idx" ON "mail_reservations"("task_id");

ALTER TABLE "mail_reservations" ADD CONSTRAINT "mail_reservations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mail_reservations" ADD CONSTRAINT "mail_reservations_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "mail_reservations" ADD CONSTRAINT "mail_reservations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written constraints (Prisma does not see CHECKs).
ALTER TABLE "mail_reservations"
  ADD CONSTRAINT "mail_reservations_outcome_check"
    CHECK ("outcome" IS NULL OR "outcome" IN ('done', 'refused', 'failed')),
  ADD CONSTRAINT "mail_reservations_closed_check" CHECK (("outcome" IS NULL) = ("closed_at" IS NULL)),
  ADD CONSTRAINT "mail_reservations_reason_check"
    CHECK ("reason" IS NULL OR "reason" ~ '^[a-z][a-z_]{0,23}$');

ALTER TABLE "workspace_builtin_mcp" DROP CONSTRAINT "workspace_builtin_mcp_server_check";
ALTER TABLE "workspace_builtin_mcp"
  ADD CONSTRAINT "workspace_builtin_mcp_server_check" CHECK ("server" IN ('vk', 'mail'));

COMMIT;
