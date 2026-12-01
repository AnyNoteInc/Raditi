#!/bin/sh
# One application login, raditi, owns the database and schema (spec §15).
# Run again after changing postgres/password or upgrading an older role layout.
# superuser-password serves the first initdb only; postgres keeps socket access
# for maintenance and has no password for network connections.
set -eu
[ -r /run/raditi/password ] && [ -s /run/raditi/password ] || {
  echo 'PostgreSQL bootstrap: /run/raditi/password is missing, unreadable or empty' >&2
  exit 1
}
psql -v ON_ERROR_STOP=1 --username postgres --dbname raditi <<'SQL'
\set app_pw `cat /run/raditi/password`
BEGIN;
SELECT 'CREATE ROLE raditi LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS'
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'raditi') \gexec
ALTER ROLE raditi LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'app_pw';
ALTER ROLE postgres PASSWORD NULL;
ALTER DATABASE raditi OWNER TO raditi;
ALTER SCHEMA public OWNER TO raditi;
REVOKE ALL ON DATABASE raditi FROM PUBLIC;
GRANT CONNECT ON DATABASE raditi TO raditi;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Previous releases granted table, column and default privileges to these roles.
-- Remove only that known layout, atomically. Unexpected ownership or dependencies
-- in another database require manual review; never delete or reassign their data.
-- Historical migrations remain unchanged and skip grants when legacy roles are absent.
DO $legacy_roles$
DECLARE
  legacy_name TEXT;
  legacy_oid OID;
  database_oid OID := (SELECT oid FROM pg_database WHERE datname = current_database());
BEGIN
  FOREACH legacy_name IN ARRAY ARRAY['raditi_web', 'raditi_core', 'raditi_llm', 'raditi_app', 'postgres_exporter']
  LOOP
    SELECT oid INTO legacy_oid FROM pg_roles WHERE rolname = legacy_name;
    IF legacy_oid IS NULL THEN
      CONTINUE;
    END IF;
    IF EXISTS (
      SELECT FROM pg_shdepend
      WHERE refclassid = 'pg_authid'::regclass AND refobjid = legacy_oid AND deptype = 'o'
        AND classid <> 'pg_default_acl'::regclass
    ) THEN
      RAISE EXCEPTION 'Legacy role % owns objects; review ownership before rerunning bootstrap', legacy_name;
    END IF;
    IF EXISTS (
      SELECT FROM pg_shdepend
      WHERE refclassid = 'pg_authid'::regclass AND refobjid = legacy_oid
        AND (
          (dbid <> 0 AND dbid <> database_oid)
          OR (dbid = 0 AND classid = 'pg_database'::regclass AND objid <> database_oid)
        )
    ) THEN
      RAISE EXCEPTION 'Legacy role % has dependencies in another database; review them before rerunning bootstrap', legacy_name;
    END IF;
    -- Only grants and default ACL settings remain after the ownership guard.
    EXECUTE format('DROP OWNED BY %I RESTRICT', legacy_name);
    EXECUTE format('DROP ROLE %I', legacy_name);
  END LOOP;
END;
$legacy_roles$;
COMMIT;
SQL

# The reader of the business dashboards (docs/plan/110-business-dashboards.md, 110.3): Grafana
# reads the analytics_* views and the ops_* views of the technical dashboards (plan 112) alone,
# read-only, with a statement timeout and few connections. The role is made only where its
# password was rendered (a server with Grafana); elsewhere nothing changes. The views run with
# the rights of their owner raditi, so the reader holds no right on a table. Views that later
# migrations add are granted by those migrations when the role exists.
# ANALYTICS_PASSWORD_FILE names another file: a deploy hands the password over that way, since a
# render swaps the secret directory a running container has mounted (infra/server/deploy.sh).
reader_file=${ANALYTICS_PASSWORD_FILE:-/run/raditi/analytics-password}
if [ -r "$reader_file" ] && [ -s "$reader_file" ]; then
psql -v ON_ERROR_STOP=1 -v reader_file="$reader_file" --username postgres --dbname raditi <<'SQL'
\set reader_pw `cat :'reader_file'`
BEGIN;
SELECT 'CREATE ROLE raditi_analytics LOGIN'
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'raditi_analytics') \gexec
ALTER ROLE raditi_analytics LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  NOINHERIT CONNECTION LIMIT 5 PASSWORD :'reader_pw';
ALTER ROLE raditi_analytics SET default_transaction_read_only = on;
ALTER ROLE raditi_analytics SET statement_timeout = '30s';
ALTER ROLE raditi_analytics SET idle_in_transaction_session_timeout = '60s';
GRANT CONNECT ON DATABASE raditi TO raditi_analytics;
GRANT USAGE ON SCHEMA public TO raditi_analytics;
DO $grant$
DECLARE
  view_name TEXT;
BEGIN
  FOR view_name IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'v'
      AND (c.relname LIKE 'analytics\_%' OR c.relname LIKE 'ops\_%')
  LOOP
    EXECUTE format('GRANT SELECT ON public.%I TO raditi_analytics', view_name);
  END LOOP;
END;
$grant$;
COMMIT;
SQL
fi

# The reader of the PostgreSQL exporter (docs/plan/112-tech-dashboards.md): pg_monitor — the
# statistics views, sizes and settings, never a row of a table — read-only, few connections, a
# short timeout. pg_stat_statements lives in its own schema `monitoring`, out of the way of Prisma
# (public); it counts only where postgres preloads it (docker-compose.server.yml). Like the reader
# of Grafana, the role is made only where its password was rendered; MONITOR_PASSWORD_FILE names
# another file on a deploy. Not `postgres_exporter`: the bootstrap above drops that legacy role.
monitor_file=${MONITOR_PASSWORD_FILE:-/run/raditi/monitor-password}
if [ -r "$monitor_file" ] && [ -s "$monitor_file" ]; then
psql -v ON_ERROR_STOP=1 -v monitor_file="$monitor_file" --username postgres --dbname raditi <<'SQL'
\set monitor_pw `cat :'monitor_file'`
BEGIN;
SELECT 'CREATE ROLE raditi_monitor LOGIN'
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'raditi_monitor') \gexec
ALTER ROLE raditi_monitor LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  INHERIT CONNECTION LIMIT 3 PASSWORD :'monitor_pw';
ALTER ROLE raditi_monitor SET default_transaction_read_only = on;
ALTER ROLE raditi_monitor SET statement_timeout = '10s';
ALTER ROLE raditi_monitor SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE raditi_monitor SET search_path = monitoring, pg_catalog;
GRANT pg_monitor TO raditi_monitor;
GRANT CONNECT ON DATABASE raditi TO raditi_monitor;
CREATE SCHEMA IF NOT EXISTS monitoring AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA monitoring FROM PUBLIC;
GRANT USAGE ON SCHEMA monitoring TO raditi_monitor;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements SCHEMA monitoring;
COMMIT;
SQL
fi
