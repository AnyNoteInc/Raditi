-- The service task «Проверка ответов агента» of a workspace (docs/plan/101-harness-reliability.md,
-- К3, ОН20): the key of the audit of a turn's claims belongs to it, not to the client's chat, so
-- the platform pays. A value added to an enum cannot be used in the transaction that adds it
-- (55P04): this migration holds nothing else; the CHECK and the index that name it are in the next
-- one (the precedent of plan 84).
ALTER TYPE "TaskKind" ADD VALUE IF NOT EXISTS 'claims_audit';
