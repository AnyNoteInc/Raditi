# The migrations of a release, sourced by deploy.sh (README.md, «Выкладка»). deploy.sh defines
# compose and its $app, $prev and $profiles; migrations.test.mjs runs these functions against a
# fake docker. No function exits: each returns non-zero, and deploy.sh says what failed.
#
# A contract migration narrows the schema (infra/app/contract-migrations.txt): the Prisma Client
# of the running release selects what it drops, so web, core and llm of that release cannot run
# on the database after it. deploy.sh stops them before the dump and the migrations, and
# `pnpm check-migrations` holds every migration of the list to the shape way_out relies on.

# psql as the superuser over the socket: the rows, one a line
sql() { compose exec -T postgres psql -U postgres -d raditi -tAc "$1"; }

# From the database as it is, sets
#   failed   — migrations Prisma started and did not finish: it applies nothing until the operator
#              marks them (P3009);
#   contract — the migrations of the list <list> that are not applied yet, by the list's order.
read_migrations() { # <list>
  [ -f "$1" ] || return 1
  failed=$(sql "SELECT migration_name FROM _prisma_migrations
    WHERE finished_at IS NULL AND rolled_back_at IS NULL ORDER BY migration_name") || return 1
  applied=$(sql "SELECT migration_name FROM _prisma_migrations
    WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL") || return 1
  contract=""
  for name in $(grep -E '^[0-9]{14}_[a-z0-9_]+$' "$1"); do
    printf '%s\n' "$applied" | grep -qxF "$name" || contract="$contract $name"
  done
  contract=${contract# }
}

# Stops what reads the database, the entry points first: no new words of clients, payments,
# pages or MCP calls, then the work in progress, each within its stop_grace_period. Only what
# runs (llm runs with its profile alone); sets stopped to what it stopped, so it can be started
# again by the same names.
stop_services() {
  running=$(compose ps --status running --services) || return 1
  stopped=""
  for group in "web preview mcp" "core llm browser"; do
    names=""
    for name in $group; do
      if printf '%s\n' "$running" | grep -qxF "$name"; then names="$names $name"; fi
    done
    [ -n "$names" ] || continue
    stopped="${stopped}${names}"
    # shellcheck disable=SC2086 # the names are words
    compose stop $names >/dev/null || return 1
  done
  stopped=${stopped# }
}

# After `migrate` failed with the services stopped for $contract. A migration of the list changes
# nothing when it fails: its checks stand before BEGIN and the rest is one transaction. So when no
# migration of the list was applied and every unfinished one is of the list, they are marked
# rolled back — by this release's migrate image, which has them — and the files and .env of the
# previous release come back, its preflight passes and its services start: it runs on the schema
# it knows. Returns
#   0 — the previous release runs again;
#   1 — nothing was marked or restored: the services stay stopped with the files of this release
#       (a migration of the list was applied, one outside it stopped, or a resolve failed);
#   2 — marked rolled back, but the files of the previous release did not come back;
#   3 — the files and .env of the previous release are back, its preflight or start failed.
# Each leaves the rest to the operator (infra/app/README.md, «Выход из остановленной миграции»).
way_out() { # <list>
  pending=$contract
  read_migrations "$1" || return 1
  [ "$contract" = "$pending" ] || return 1
  for name in $failed; do
    printf '%s\n' $pending | grep -qxF "$name" || return 1
  done
  for name in $failed; do
    COMPOSE_PROFILES=$profiles compose run --rm migrate --env-file=/run/raditi/app.env \
      node_modules/prisma/build/index.js migrate resolve --rolled-back "$name" || return 1
  done
  rsync -a --delete "$prev/" "$app/" || return 2
  "$app/server/preflight.sh" || return 3
  # shellcheck disable=SC2086 # the names are words
  compose up -d --wait --no-deps $stopped || return 3
}
