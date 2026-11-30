-- The model a client picks for a chat (docs/plan/108-chat-models.md). NULL is the default model,
-- so every chat before this migration keeps running on glm-5.3 without a backfill.
ALTER TABLE "tasks" ADD COLUMN "chat_model" VARCHAR(64);
