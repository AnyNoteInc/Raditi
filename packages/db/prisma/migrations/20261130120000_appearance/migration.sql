-- The look of the cabinet of an account (docs/plan/109-appearance.md, §E.1; Оф31): the spec of a
-- user, the saved looks, the uploaded background pictures and the changes the agent reserved in a
-- turn. One migration for all four tables. The bounds (24 looks, 12 pictures, 5 requests a turn)
-- are kept by advisory locks in @repo/db; the shapes and sizes by the CHECKs below.
BEGIN;

CREATE TABLE "appearance_themes" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "name" VARCHAR(40) NOT NULL,
  "spec" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "appearance_themes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "appearance_themes_name_check" CHECK (char_length(btrim("name")) BETWEEN 1 AND 40),
  CONSTRAINT "appearance_themes_spec_check"
    CHECK (jsonb_typeof("spec") = 'object' AND octet_length("spec"::text) <= 8192)
);
CREATE UNIQUE INDEX "appearance_themes_user_id_name_key" ON "appearance_themes"("user_id", "name");
ALTER TABLE "appearance_themes" ADD CONSTRAINT "appearance_themes_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One row per user; none — the look of «Радити» at version 0. No columns on `users`: better-auth
-- reads that table on every session.
CREATE TABLE "user_appearance" (
  "user_id" UUID NOT NULL,
  "spec" JSONB NOT NULL DEFAULT '{"v":1}',
  "version" INTEGER NOT NULL DEFAULT 1,
  "agent_may_change" BOOLEAN NOT NULL DEFAULT true,
  "theme_id" UUID,
  "updated_by" VARCHAR(8) NOT NULL DEFAULT 'user',
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "user_appearance_pkey" PRIMARY KEY ("user_id"),
  CONSTRAINT "user_appearance_spec_check"
    CHECK (jsonb_typeof("spec") = 'object' AND octet_length("spec"::text) <= 8192),
  CONSTRAINT "user_appearance_version_check" CHECK ("version" >= 1),
  CONSTRAINT "user_appearance_updated_by_check" CHECK ("updated_by" IN ('user', 'agent'))
);
CREATE INDEX "user_appearance_theme_id_idx" ON "user_appearance"("theme_id");
ALTER TABLE "user_appearance" ADD CONSTRAINT "user_appearance_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_appearance" ADD CONSTRAINT "user_appearance_theme_id_fkey"
  FOREIGN KEY ("theme_id") REFERENCES "appearance_themes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A background picture: re-encoded WebP in `raditi-artifacts` under appearance/<user>/<id>.webp,
-- its main colours and its range of lightness.
CREATE TABLE "appearance_images" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "storage_key" VARCHAR(200) NOT NULL,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "bytes" INTEGER NOT NULL,
  "swatches" JSONB NOT NULL DEFAULT '[]',
  "average" CHAR(7) NOT NULL,
  "luminance_low" REAL NOT NULL,
  "luminance_high" REAL NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "appearance_images_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "appearance_images_storage_key_check"
    CHECK ("storage_key" ~ '^appearance/[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$'),
  CONSTRAINT "appearance_images_size_check"
    CHECK ("width" BETWEEN 1 AND 2560 AND "height" BETWEEN 1 AND 2560
      AND "bytes" BETWEEN 1 AND 1572864),
  CONSTRAINT "appearance_images_swatches_check"
    CHECK (jsonb_typeof("swatches") = 'array' AND jsonb_array_length("swatches") <= 6),
  CONSTRAINT "appearance_images_average_check" CHECK ("average" ~ '^#[0-9a-f]{6}$'),
  CONSTRAINT "appearance_images_luminance_check"
    CHECK ("luminance_low" BETWEEN 0 AND 1 AND "luminance_high" BETWEEN "luminance_low" AND 1)
);
CREATE UNIQUE INDEX "appearance_images_storage_key_key" ON "appearance_images"("storage_key");
CREATE INDEX "appearance_images_user_id_created_at_idx"
  ON "appearance_images"("user_id", "created_at" DESC);
ALTER TABLE "appearance_images" ADD CONSTRAINT "appearance_images_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- What the agent asked of the look in one turn (1–5 requests) and what the end of the pass, then
-- the client, did with it.
CREATE TABLE "appearance_changes" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "task_id" UUID NOT NULL,
  "turn_no" INTEGER NOT NULL,
  "requests" JSONB NOT NULL,
  "status" VARCHAR(10) NOT NULL DEFAULT 'reserved',
  "reason" VARCHAR(16),
  "before_spec" JSONB,
  "after_spec" JSONB,
  "before_version" INTEGER,
  "after_version" INTEGER,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "settled_at" TIMESTAMPTZ(6),
  "decided_at" TIMESTAMPTZ(6),
  CONSTRAINT "appearance_changes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "appearance_changes_turn_no_check" CHECK ("turn_no" >= 1),
  CONSTRAINT "appearance_changes_requests_check"
    CHECK (jsonb_typeof("requests") = 'array' AND jsonb_array_length("requests") BETWEEN 1 AND 5
      AND octet_length("requests"::text) <= 32768),
  CONSTRAINT "appearance_changes_status_check" CHECK ("status" IN
    ('reserved', 'applied', 'proposed', 'accepted', 'declined', 'reverted', 'left')),
  CONSTRAINT "appearance_changes_reason_check" CHECK ("reason" IS NULL OR "reason" IN
    ('not_asked', 'other_person', 'failed', 'invalid', 'image_gone', 'off')),
  CONSTRAINT "appearance_changes_before_spec_check"
    CHECK ("before_spec" IS NULL OR octet_length("before_spec"::text) <= 8192),
  CONSTRAINT "appearance_changes_after_spec_check"
    CHECK ("after_spec" IS NULL OR octet_length("after_spec"::text) <= 8192),
  CONSTRAINT "appearance_changes_settled_check" CHECK (("status" = 'reserved') = ("settled_at" IS NULL))
);
CREATE UNIQUE INDEX "appearance_changes_task_id_turn_no_key"
  ON "appearance_changes"("task_id", "turn_no");
CREATE INDEX "appearance_changes_reserved_idx" ON "appearance_changes"("created_at")
  WHERE "status" = 'reserved';
CREATE INDEX "appearance_changes_user_id_created_at_idx"
  ON "appearance_changes"("user_id", "created_at" DESC);
ALTER TABLE "appearance_changes" ADD CONSTRAINT "appearance_changes_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "appearance_changes" ADD CONSTRAINT "appearance_changes_task_id_fkey"
  FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
