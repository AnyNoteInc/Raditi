-- The lead of the landing asks for the name instead of the site (owner, 29.11.2026, docs/plan/103).
-- The name goes to the column it had before 13.11.2026; the site stays with the rows written since
-- then and is NULL from now on.
BEGIN;

ALTER TABLE "leads" ALTER COLUMN "site" DROP NOT NULL;

COMMIT;
