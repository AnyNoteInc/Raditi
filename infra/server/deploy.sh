#!/bin/sh
# A release on the single server (README.md, «Выкладка»): the steps of «Обычная выкладка» of
# infra/app/README.md for one machine. GitHub Actions (.github/workflows/deploy.yml) copies the
# tag's infra/app and infra/server with its images.env to /opt/raditi/incoming/<tag>/ and runs
#   /opt/raditi/incoming/<tag>/server/deploy.sh <tag> <registry user>
# as root, with a registry token on stdin (read first into a tmpfs file, removed after the pull).
set -eu

tag=${1:?tag}
registry_user=${2:?registry user}
case $tag in v[0-9]*.[0-9]*.[0-9]*) ;; *) echo "deploy: $tag is not a release tag" >&2; exit 2 ;; esac
src=/opt/raditi/incoming/$tag
app=/opt/raditi/app
log=/opt/raditi/releases.log
images="$src/images.env"
[ -s "$images" ] || { echo "deploy: $images is missing" >&2; exit 1; }
# The technical dashboards are written by deploy.yml, not kept in the repository: without them
# Docker would mount an empty folder, and Grafana would keep «Техника» as it was (the provider
# does not delete) or show none on a new volume, without a word
ls "$src"/server/grafana/tech/raditi-tech-*.json >/dev/null 2>&1 ||
  { echo "deploy: $src/server/grafana/tech has no dashboards (node tech-dashboards.mjs)" >&2; exit 1; }

exec 9>/run/raditi-deploy.lock
flock -n 9 || { echo "deploy: another deploy is running" >&2; exit 1; }
# The registry token first, before any command can read stdin (docker compose exec does), into a
# tmpfs file the pull reads; the rest of the script gets no stdin
token=$(mktemp -p /run)
chmod 0600 "$token"
cat >"$token"
exec </dev/null
say() { echo "deploy $tag: $*"; }
# From the app directory: COMPOSE_FILE in .env names its files relative to the working directory
compose() { (cd "$app" && docker compose "$@"); }
# read_migrations, stop_services and way_out of this release; its list of contract migrations
. "$src/server/migrations.sh"
contracts="$src/app/contract-migrations.txt"
contract=""
stopped=""
unread=0
prev_migrate=$(sed -n 's/^MIGRATE_IMAGE=//p' "$app/.env" 2>/dev/null | tail -n 1 || true)
next_migrate=$(sed -n 's/^MIGRATE_IMAGE=//p' "$images" | tail -n 1 || true)
migrate_changed=1
if [ -n "$prev_migrate" ] && [ "$prev_migrate" = "$next_migrate" ]; then
  migrate_changed=0
fi

# 0. The record for rollback: what runs now, before any file or digest changes
[ -f "$log" ] || install -m 0640 -g docker /dev/null "$log"
if [ -f "$app/.env" ]; then
  {
    date -Is
    echo "TAG=$(cat "$app/.tag" 2>/dev/null || echo none)"
    grep -E '^(APP_REVISION|[A-Z_]+_IMAGE)=' "$app/.env"
  } >>"$log"
fi

# 0b. The dump before anything changes: dump-db.sh names it by the running APP_REVISION
# The dump is the only way back for the database (Prisma has no down migrations), so it is left
# out only when there is nothing to dump: postgres is not running yet, or its database has no
# migrations table (a first deploy), and the log says which. A postgres that runs and does not
# answer — it restarts, the exec fails — stops the deploy: nothing has changed yet, and it can be
# run again.
if compose ps --status running --services 2>/dev/null | grep -qx postgres; then
  migrated=$(compose exec -T postgres psql -U postgres -d raditi -tAc \
    "SELECT to_regclass('public._prisma_migrations') IS NOT NULL" 2>&1 || true)
  case $migrated in
    t)
      # A migration that stopped earlier blocks every deploy (P3009) until the operator decides
      # (infra/app/README.md, «Выход из остановленной миграции»): refused before anything changes.
      # A contract migration this release brings moves the dump after the stop of the services
      # (step 5a): what they write until then would be lost by a rollback from the dump.
      if ! read_migrations "$contracts"; then
        rm -f "$token"
        echo "deploy: the migrations of the database or $contracts could not be read" >&2
        exit 1
      fi
      if [ -n "$failed" ]; then
        rm -f "$token"
        echo "deploy: migration $failed stopped and waits for the operator: infra/app/README.md, «Выход из остановленной миграции»" >&2
        exit 1
      fi
      if [ -n "$contract" ]; then
        migrate_changed=1
        say "contract migration $contract: the services stop before the dump and the migrations"
      elif [ "$migrate_changed" = 1 ]; then
        (cd "$app" && ./dump-db.sh)
      else
        say "MIGRATE_IMAGE unchanged: skipping pre-migration db dump"
      fi
      ;;
    f) say "no dump before the migrations: the database has no migrations table yet" ;;
    *)
      # No trap yet: the registry token is removed here
      rm -f "$token"
      echo "deploy: postgres runs, but its migrations table could not be read, so no dump can be made: $migrated" >&2
      exit 1
      ;;
  esac
else
  say "no dump before the migrations: postgres is not running"
  unread=1
fi

# Until the migrations the running release stays whole: a failure puts its files and .env back,
# so a later `docker compose up` by anyone never starts an unchecked release.
prev=/opt/raditi/app.prev
rm -rf "$prev"
[ -d "$app" ] && cp -a "$app" "$prev"
restore() {
  status=$?
  if [ "$status" -ne 0 ] && [ -d "$prev" ]; then
    rsync -a --delete "$prev/" "$app/"
    echo "deploy $tag: failed before the migrations, files and .env of the running release restored" >&2
    # shellcheck disable=SC2086 # the names are words
    if [ -n "$stopped" ] && ! compose up -d --wait --no-deps $stopped; then
      echo "deploy $tag: $stopped of the running release did not start again" >&2
    fi
  fi
  rm -rf "${config:-}" "$token"
}
trap restore EXIT

# 1. Files of the tag: infra/app at the root, infra/server under server/; .env stays
install -d -m 0755 "$app"
rsync -a --delete --exclude /.env --exclude /.tag --exclude /server "$src/app/" "$app/"
rsync -a --delete "$src/server/" "$app/server/"
# The routes of the single server next to raditi.yml in the directory Traefik watches
install -m 0644 "$app/server/traefik/server.yml" "$app/traefik/dynamic/server.yml"
[ -f "$app/.env" ] || { echo "deploy: $app/.env is missing: first deploy is manual (README.md)" >&2; exit 1; }
# The host's helpers of this release (the secret renderer reads what the compose files need);
# the units stay as install.sh put them
for helper in platform-secrets.mjs telegram-proxy.mjs; do
  if ! cmp -s "$app/server/host/$helper" "/usr/local/lib/raditi/$helper"; then
    install -m 0755 "$app/server/host/$helper" "/usr/local/lib/raditi/$helper"
    say "host helper $helper updated"
    [ "$helper" != telegram-proxy.mjs ] || systemctl restart raditi-telegram-proxy.service
  fi
done
# The collector of the ports of the facts of the ORI (plan 88, 88.16а-2): its helper, unit and
# timer come with the release that brought them, and the timer runs from then on
ori_units=0
for unit in raditi-ori-ports.service raditi-ori-ports.timer; do
  if ! cmp -s "$app/server/host/$unit" "/etc/systemd/system/$unit"; then
    install -m 0644 "$app/server/host/$unit" /etc/systemd/system/
    ori_units=1
  fi
done
if ! cmp -s "$app/server/host/ori-ports.sh" /usr/local/lib/raditi/ori-ports.sh; then
  install -m 0755 "$app/server/host/ori-ports.sh" /usr/local/lib/raditi/ori-ports.sh
  say "host helper ori-ports.sh updated"
fi
if [ "$ori_units" = 1 ]; then
  systemctl daemon-reload
  systemctl enable -q --now raditi-ori-ports.timer
  say "the collector of the ports of the ORI is on"
fi
# Monitoring (docs/plan/112-tech-dashboards.md): the textfile directory of node-exporter, and the
# host firewall of the release (rd-metrics reaches no public address) — checked before it is loaded
install -d -m 0755 /var/lib/raditi /var/lib/raditi/metrics
if ! cmp -s "$app/server/host/raditi-host.nft" /etc/raditi/raditi-host.nft; then
  nft -c -f "$app/server/host/raditi-host.nft"
  install -m 0644 "$app/server/host/raditi-host.nft" /etc/raditi/raditi-host.nft
  systemctl reload raditi-host-firewall.service
  say "host firewall updated"
fi

# A variable the release added to env.example joins .env with its default (step 1 of «Обычная
# выкладка»); a value already there is never changed
grep -E '^[A-Z][A-Z0-9_]*=' "$app/server/env.example" | while IFS= read -r line; do
  grep -q "^${line%%=*}=" "$app/.env" || { echo "$line" >>"$app/.env"; say "new setting ${line%%=*}"; }
done

# 2. Digests of the release and its revision into .env (only these lines change)
revision=$(sed -n 's/^# Raditi v[0-9.]* (\([0-9a-f]\{40\}\))$/\1/p' "$images")
[ -n "$revision" ] || { echo "deploy: $images names no revision" >&2; exit 1; }
put() { # <name> <value>
  if grep -q "^$1=" "$app/.env"; then
    sed -i "s|^$1=.*|$1=$2|" "$app/.env"
  else
    echo "$1=$2" >>"$app/.env"
  fi
}
grep -E '^[A-Z_]+_IMAGE=' "$images" | while IFS='=' read -r name value; do put "$name" "$value"; done
put APP_REVISION "$revision"
say "revision $revision"

# 3. Pull with a throwaway registry login: the token never lands in /root/.docker
config=$(mktemp -d -p /run)
DOCKER_CONFIG=$config docker login ghcr.io --username "$registry_user" --password-stdin <"$token" >/dev/null
rm -f "$token"
# --profile would replace COMPOSE_PROFILES of .env (llm): the ops jobs join it instead
profiles="$(sed -n 's/^COMPOSE_PROFILES=//p' "$app/.env" | tail -n 1),ops"
COMPOSE_PROFILES=$profiles DOCKER_CONFIG=$config compose pull --quiet
# The images the processes start themselves, never compose: skip digests already present locally
# and pull any missing ones in parallel.
missing_images=$(mktemp -p /run)
for name in SANDBOX_IMAGE SANDBOX_GATEWAY_IMAGE SANDBOX_NETWORK_GUARD_IMAGE BROWSER_IMAGE \
  BROWSER_FORWARDER_IMAGE BROWSER_EGRESS_IMAGE; do
  sed -n "s/^$name=//p" "$app/.env" | tail -n 1 | tr ',' '\n' | sed 's/^[0-9.]*=//' | grep . |
    while read -r image; do
      docker image inspect "$image" >/dev/null 2>&1 || printf '%s\n' "$image" >>"$missing_images"
    done
done
if [ -s "$missing_images" ]; then
  sort -u "$missing_images" |
    DOCKER_CONFIG=$config xargs -r -P 4 -I {} docker pull --quiet {} >/dev/null
fi
rm -f "$missing_images"
rm -rf "$config"

# OpenBao must answer before the secrets are seeded: a sealed one is named here, not as a login error
[ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8200/v1/sys/health)" = 200 ] ||
  { echo "deploy: OpenBao is not unsealed and active" >&2; exit 1; }
# A generated secret this release added to platform-secrets.mjs (PAGES_COOKIE_SECRET, 13.11.2026):
# seed only adds what is missing and never rewrites a value. preview gets no SecretID, so its
# files are rendered again with nothing revoked; up -d recreates it when its compose changed.
/usr/local/lib/raditi/platform-secrets.mjs seed >/dev/null
/usr/local/lib/raditi/platform-secrets.mjs render preview >/dev/null

"$app/server/preflight.sh"

# 5. Data services, buckets, migrations, seeds; from the migrations on there is no way back by files
# The S3 identities are this release's renderer's: rendered again (s3 has no AppRole, so no SecretID
# changes), and SeaweedFS, which reads them at its start, restarted when they changed
s3_before=$(sha256sum /run/raditi/s3/s3.json 2>/dev/null || true)
/usr/local/lib/raditi/platform-secrets.mjs render s3 >/dev/null
# The Redis user of redis_exporter (plan 112): added once, when users.acl has none yet. Redis reads
# its ACL file at start only, and the render swaps the directory it has mounted (its health check
# reads the password there), so it is restarted at once; BullMQ waits for the reconnect.
redis_acl=0
if ! grep -q '^user exporter ' /run/raditi/redis/users.acl 2>/dev/null; then
  /usr/local/lib/raditi/platform-secrets.mjs render redis >/dev/null
  redis_acl=1
fi
compose up -d --wait postgres redis s3
s3_updated=0
if [ "$s3_before" != "$(sha256sum /run/raditi/s3/s3.json)" ]; then
  compose restart s3 >/dev/null
  compose up -d --wait s3
  s3_updated=1
  say "S3 identities updated"
fi
if [ "$redis_acl" = 1 ]; then
  compose restart redis >/dev/null
  compose up -d --wait redis
  say "Redis user of the exporter added"
fi
if [ "$s3_updated" = 1 ] || [ ! -f /var/lib/raditi/s3-buckets.done ]; then
  COMPOSE_PROFILES=$profiles compose run --rm s3-buckets >/dev/null
  touch /var/lib/raditi/s3-buckets.done
fi
# PostgreSQL was not running at step 0: its migrations are read now that it runs, so a contract
# migration still stops the services (5a) and an unfinished one still refuses the deploy
if [ "$unread" = 1 ] &&
  [ "$(sql "SELECT to_regclass('public._prisma_migrations') IS NOT NULL" || true)" = t ]; then
  migrate_changed=1
  read_migrations "$contracts" ||
    { echo "deploy: the migrations of the database or $contracts could not be read" >&2; exit 1; }
  [ -z "$failed" ] ||
    { echo "deploy: migration $failed stopped and waits for the operator: infra/app/README.md, «Выход из остановленной миграции»" >&2; exit 1; }
fi
# 5a. A contract migration (server/migrations.sh): the services of the running release stop, then
# the dump — by that release's dump-db.sh in its copy, so the dump is named by its revision (the
# copy's compose files name the same project) — and nothing they write is lost to a rollback.
# A failure up to here starts them again with their files (restore).
if [ -n "$contract" ]; then
  migrate_changed=1
  stop_services || { echo "deploy: the services could not be stopped for $contract" >&2; exit 1; }
  say "stopped for $contract: $stopped"
  (cd "$prev" && ./dump-db.sh)
fi
trap 'rm -rf "${config:-}" "$token"' EXIT
if [ "$migrate_changed" = 1 ]; then
  if ! COMPOSE_PROFILES=$profiles compose run --rm migrate; then
    if [ -n "$contract" ]; then
      way=0
      way_out "$contracts" || way=$?
      readme='infra/app/README.md, «Выход из остановленной миграции»'
      case $way in
        0)
          if [ -n "$failed" ]; then
            echo "deploy $tag: $failed stopped with nothing changed and is marked rolled back; the previous release runs again: fix the cause and deploy again" >&2
          else
            echo "deploy $tag: migrate failed before any migration ran; the previous release runs again" >&2
          fi
          ;;
        2) echo "deploy $tag: $failed marked rolled back, but the files of the previous release did not come back; $stopped stay stopped: $readme, step (2)" >&2 ;;
        3) echo "deploy $tag: the files and .env of the previous release are back, but its preflight or $stopped failed: $readme, step (2)" >&2 ;;
        *) echo "deploy $tag: the migrations failed; $stopped stay stopped with the files of this release: $readme, from step (1)" >&2 ;;
      esac
    fi
    exit 1
  fi
fi
rm -rf "$prev"
# From here the schema is this release's: a failure before step 6 starts what 5a stopped with the
# files and images of this release, instead of leaving the platform down
if [ -n "$stopped" ]; then
  # shellcheck disable=SC2016 # expanded when the trap runs
  trap 'status=$?; rm -rf "${config:-}" "$token"
    if [ "$status" -ne 0 ] && ! compose up -d --wait --no-deps $stopped; then
      echo "deploy $tag: $stopped did not start: docker compose up -d --wait --no-deps $stopped" >&2
    fi' EXIT
fi
if [ "$migrate_changed" = 1 ]; then
  COMPOSE_PROFILES=$profiles compose run --rm seed || say "seed failed: web and core keep running (infra/app/README.md, step 7)"
else
  say "MIGRATE_IMAGE unchanged: skipping migrate and seed"
fi
# Monitoring configs/dashboards/secrets: only re-render and recreate the 8 monitoring containers
# when their configs, dashboards, monitoring images, DB schema, or secret dirs changed.
monitoring_hash=$(
  {
    find "$app/server/grafana" "$app/server/prometheus" "$app/server/alertmanager" \
      "$app/server/loki" "$app/server/alloy" -type f 2>/dev/null | LC_ALL=C sort | xargs -r sha256sum
    sha256sum "$app/server/docker-compose.server.yml" 2>/dev/null || true
    grep -E '^(GRAFANA|PROMETHEUS|ALERTMANAGER|POSTGRES_EXPORTER|REDIS_EXPORTER|BLACKBOX|LOKI|ALLOY)_IMAGE=' "$app/.env" | LC_ALL=C sort
  } | sha256sum | cut -d' ' -f1
)
monitoring_prev=$(cat /var/lib/raditi/monitoring.sha256 2>/dev/null || true)
monitoring_changed=0
if [ "$migrate_changed" = 1 ] || [ "$monitoring_hash" != "$monitoring_prev" ] ||
  [ ! -d /run/raditi/grafana ] || [ ! -d /run/raditi/prometheus ] ||
  [ ! -d /run/raditi/alertmanager ] || [ ! -d /run/raditi/postgres-exporter ] ||
  [ ! -d /run/raditi/redis-exporter ]; then
  monitoring_changed=1
fi
if [ "$monitoring_changed" = 1 ]; then
  /usr/local/lib/raditi/platform-secrets.mjs render grafana >/dev/null
  /usr/local/lib/raditi/platform-secrets.mjs render prometheus alertmanager postgres-exporter \
    redis-exporter >/dev/null
  # One exec: the files are removed whatever the script answers
  {
    cat /run/raditi/grafana/db-password
    echo
    cat /run/raditi/postgres-exporter/password
    echo
  } | compose exec -T postgres sh -c 'umask 077; a=/tmp/analytics-password; m=/tmp/monitor-password;
    { IFS= read -r line; printf %s "$line" >"$a"; IFS= read -r line; printf %s "$line" >"$m"; };
    ANALYTICS_PASSWORD_FILE=$a MONITOR_PASSWORD_FILE=$m sh /docker-entrypoint-initdb.d/10-roles.sh >/dev/null;
    rc=$?; rm -f "$a" "$m"; exit $rc'
fi

# 6. Everything else; the runner reads its labels only at start. web, core and llm are rendered
# again first, so a key the owner set (SpeechKit, Web Push) or a token a release added reaches
# their app.env; the render replaces their SecretIDs, so all three are recreated at once.
/usr/local/lib/raditi/platform-secrets.mjs render web core llm >/dev/null
compose up -d --wait --no-deps --force-recreate web core llm
if [ "$monitoring_changed" = 1 ]; then
  compose up -d --wait --no-deps --force-recreate grafana prometheus alertmanager \
    postgres-exporter redis-exporter blackbox loki alloy
  printf '%s\n' "$monitoring_hash" >/var/lib/raditi/monitoring.sha256
else
  say "monitoring unchanged: skipping recreate of grafana/prometheus/loki/alloy/exporters"
fi
# --remove-orphans: a service this release no longer has (gitea, gitea-runner since plan 83) is
# stopped and removed with its container
compose up -d --wait --remove-orphans
echo "$tag" >"$app/.tag"
say "running"

# 7. Containers, networks and volumes nothing uses any more (owner's request of 15.11.2026, plan 83,
# БП10). Only what is the platform's by name or label: the sandboxes, warm sandboxes and browser
# sessions the processes run are never touched here.
#   - stopped containers of this compose project (a one-off `compose run` left behind);
#   - containers of previews of chats (label io.raditi.preview.owner=raditi): previews are gone;
#   - networks of this compose project no container uses (preview-data, preview-out);
#   - volumes of the removed services: Gitea and its deploy runner, the CA of the deploy jobs;
#     and the first volume of Alloy (plan 112), which root without DAC_OVERRIDE could not write.
project=$(sed -n 's/^name: *//p' "$app/docker-compose.yml" | head -n 1)
project=${project:-raditi-app}
removed=0
for id in $(docker ps -aq --filter "label=com.docker.compose.project=$project" --filter status=exited) \
  $(docker ps -aq --filter "label=io.raditi.preview.owner=raditi"); do
  docker rm -f "$id" >/dev/null 2>&1 && removed=$((removed + 1)) || true
done
docker network prune -f --filter "label=com.docker.compose.project=$project" >/dev/null 2>&1 || true
docker network ls -q --filter "label=io.raditi.preview.owner=raditi" | xargs -r docker network rm >/dev/null 2>&1 || true
prefix=$(sed -n 's/^VOLUME_PREFIX=//p' "$app/.env" | tail -n 1)
for volume in "${prefix:-raditi-app}-gitea" "${prefix:-raditi-app}-gitea-config" \
  "${prefix:-raditi-app}-gitea-runner" raditi-ci-ca "${prefix:-raditi-app}-alloy"; do
  docker volume inspect "$volume" >/dev/null 2>&1 || continue
  docker volume rm "$volume" >/dev/null 2>&1 && say "volume $volume removed" || say "volume $volume is in use, kept"
done
[ "$removed" -eq 0 ] || say "$removed unused containers removed"

# 8. Images of the platform registry no longer named by .env or by the last record of the log
# Every digest .env names and the recent records of the log do
keep=$( (grep -E '^[A-Z_]+=' "$app/.env"; tail -n 60 "$log") | grep -ohE 'sha256:[0-9a-f]{64}' | sort -u)
docker image ls --digests --format '{{.Repository}} {{.Digest}} {{.ID}}' |
  grep '^ghcr.io/' | while read -r _ digest id; do
    echo "$keep" | grep -qx "$digest" || docker image rm "$id" >/dev/null 2>&1 || true
  done
rm -rf "$src"
say "done"
