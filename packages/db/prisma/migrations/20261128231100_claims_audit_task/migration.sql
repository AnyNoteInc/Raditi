-- The service task of the audit of claims (docs/plan/101-harness-reliability.md, К3, ОН20): never
-- billed (no reserve, no charge, not in the windows of the workspace, Л7), no chat session, no
-- creator, no project, no browser, reverts nothing; one live per workspace.
BEGIN;

ALTER TABLE "tasks" DROP CONSTRAINT "tasks_kind_check";
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_kind_check" CHECK (
    "kind" = 'chat'
    OR ("kind" = 'quick_edits' AND "billable" AND "chat_session_id" IS NULL
        AND "project_id" IS NULL AND NOT "needs_browser" AND "reverts_task_id" IS NULL)
    OR ("kind" = 'claims_audit' AND NOT "billable" AND "chat_session_id" IS NULL
        AND "created_by_id" IS NULL AND "project_id" IS NULL AND NOT "needs_browser"
        AND "reverts_task_id" IS NULL)
);

CREATE UNIQUE INDEX "tasks_claims_audit_key" ON "tasks" ("workspace_id")
    WHERE "kind" = 'claims_audit' AND "deleted_at" IS NULL;

COMMIT;
