#!/bin/sh
# The model in production on the single server: the steps of «Модель в production» of
# infra/app/README.md, run as root from /opt/raditi/app (README.md, «Модель»).
#   model-setup.sh key <backend> <plan> [paid until]  the key of Z.ai on stdin: zai-api payg (the API
#                                                     paid per token) or zai-coding lite|pro|max
#   model-setup.sh search-key <folder id>             the key of Yandex Search API on stdin and the folder
#                                                     of Yandex Cloud (subs/search/yandex)
#   model-setup.sh enable <backend>                   that provider, its profiles, rates and accounts
#   model-setup.sh quick-key                          the key of the Z.ai API on stdin, as the account of
#                                                     the quick edits (driver quick, docs/plan/98-quick-edits.md)
#   model-setup.sh quick                              the quick edits: their rate, driver, profile and accounts
#   model-setup.sh glm-5.4                            the switch of the flagship from GLM-5.3 to GLM-5.4
#                                                     (docs/plan/114-glm-5-4.md): rates, plan rates, profiles
#   model-setup.sh glm-5.4-retire                     then the profiles of GLM-5.3 off, once their keys are spent
#   model-setup.sh subscription-rates                 switch zai-coding to subscription-based rates (Lite 20 USD +20%,
#                                                     docs/plan/118-zai-subscription-rates.md) and enable GLM-5.3-Flash on plan
#   model-setup.sh clearance <backend> <countries> <notice22 ref> <notice22 date> <notice12 ref>
#                            <notice12 date> <transfer allowed from> <documents>
# The key reaches only `subscriptions:login` on stdin, with a writer token for 15 minutes in a
# tmpfs file; nothing is printed. The clearance (rule 1, spec §18) records the owner's notices to
# Roskomnadzor as given: no value is made up here.
set -eu
cd /opt/raditi/app
addr=http://127.0.0.1:8200
# The root token reaches curl as a header file on tmpfs, never in an argument
vault_post() { # <path> <json>
  header=$(mktemp -p /run)
  chmod 0600 "$header"
  printf 'X-Vault-Token: %s\n' "$(cat /etc/raditi/openbao/root-token)" >"$header"
  printf '%s' "$2" | curl -sf -X POST -H "@$header" --data-binary @- "$addr/v1/$1"
  rm -f "$header"
}
psql_c() { docker compose exec -T postgres psql -U postgres -d raditi -v ON_ERROR_STOP=1 -tA "$@"; }

case "${1:-}" in
key | search-key | quick-key)
  driver=
  if [ "$1" = quick-key ]; then
    # The platform's own calls are allowed on the API only (БПр1): the account of the API key
    set -- key zai-api payg
    driver=quick
  fi
  if [ "$1" = search-key ]; then
    folder=${2:?folder: the id of the Yandex Cloud folder of the search (b1g…)}
  fi
  if [ "$1" = key ]; then
    backend=${2:?backend: zai-api or zai-coding}
    plan=${3:?plan: payg for zai-api, lite, pro or max for zai-coding}
    paid=${4:-}
  fi
  dir=$(mktemp -d -p /run)
  trap 'rm -rf "$dir"' EXIT
  vault_post auth/token/create \
    '{"policies":["subscriptions-writer"],"ttl":"15m","no_default_policy":true,"renewable":false}' |
    jq -r .auth.client_token >"$dir/token"
  chown 10008:10008 "$dir" "$dir/token"
  chmod 0400 "$dir/token"
  if [ "$1" = search-key ]; then
    set -- scripts/subscription-search-key.mjs --vault-token-file /run/writer-token --folder-id "$folder"
  else
    set -- scripts/subscription-login.mjs --backend "$backend" --label "$backend${driver:+-$driver}-1" \
      --plan "$plan" ${paid:+--paid-until "$paid"} ${driver:+--driver "$driver"} \
      --vault-token-file /run/writer-token
  fi
  docker compose run --rm --no-deps -T -v "$dir/token:/run/writer-token:ro" \
    -e APP_ENV=production -e VAULT_ADDR=https://vault.raditi.internal:8200 \
    --entrypoint node llm --env-file=/run/raditi/app.env "$@"
  ;;
enable)
  backend=${2:?backend: zai-api or zai-coding}
  case $backend in
  zai-api) rates=2026-12-05-zai-api-glm-5-4.json ;;
  zai-coding) rates=2026-12-16-zai-coding-subscription.json ;;
  *)
    echo "model-setup: $backend is not a backend" >&2
    exit 2
    ;;
  esac
  psql_c -v backend="$backend" <<'EOF'
UPDATE llm_providers SET enabled = true, updated_at = clock_timestamp()
 WHERE slug = :'backend' AND kind = 'subscription';
UPDATE llm_models SET enabled = true, updated_at = clock_timestamp()
 WHERE provider_id = (SELECT id FROM llm_providers WHERE slug = :'backend')
   AND slug IN ('glm-5.4-light', 'glm-5.4-standard', 'glm-5.4-heavy');
EOF
  # Rates and the credit rate: tariffs cost more than half their price at 6.00 (plan 63), and
  # zai-coding (subscription rates) differs from zai-api (API rates) by design (plan 118).
  # In the running core: a second one would take its fixed address on core-egress
  docker compose cp "/opt/raditi/app/server/rates/$rates" "core:/work/tmp/$rates"
  docker compose exec -T core node --env-file=/run/raditi/app.env scripts/billing-rates.mjs \
    --file "/work/tmp/$rates" --reason "single server, owner 16.12.2026" \
    --operator owner --confirm-exposure --confirm-mixed-models
  # The plan's own rates of GLM-5.4 and GLM-5.3-Flash, by which its windows are counted (plan 71, 114, 118)
  if [ "$backend" = zai-coding ]; then
    plan=2026-12-16-zai-coding-subscription.json
    docker compose cp "/opt/raditi/app/server/plan-rates/$plan" "core:/work/tmp/$plan"
    docker compose exec -T core node --env-file=/run/raditi/app.env scripts/llm-plan-rates.mjs \
      --file "/work/tmp/$plan" --provider zai-coding
    psql_c <<'EOF'
UPDATE llm_models SET enabled = true, updated_at = clock_timestamp()
 WHERE provider_id = (SELECT id FROM llm_providers WHERE slug = 'zai-coding')
   AND slug IN ('glm-5.3-flash-light', 'glm-5.3-flash-standard', 'glm-5.3-flash-heavy');
EOF
  fi
  psql_c -v backend="$backend" <<'EOF'
UPDATE subscription_accounts SET enabled = true, updated_at = clock_timestamp()
 WHERE provider_id = (SELECT id FROM llm_providers WHERE slug = :'backend') AND status <> 'retired'
RETURNING id;
EOF
  ;;
quick)
  # The quick edits run on the API only: its provider and clearance are the agent's, not turned on
  # here (the operator decides whether the agent's tasks may use the API, П88)
  [ "$(psql_c -c "SELECT enabled FROM llm_providers WHERE slug = 'zai-api'")" = t ] ||
    { echo "model-setup: the provider zai-api is off; turn it on first (model-setup.sh enable zai-api)" >&2; exit 1; }
  # The rate the owner approved on 28.11.2026; the credit rate stays 6.00, so the same exposure
  # confirmation as for the agent's rates (plan 63)
  # glm-5.4-quick since plan 114: the same numbers as the approved glm-5.3-quick (the file holds the
  # turn profiles of zai-api too, at the same numbers)
  rates=2026-12-05-zai-api-glm-5-4.json
  docker compose cp "/opt/raditi/app/server/rates/$rates" "core:/work/tmp/$rates"
  docker compose exec -T core node --env-file=/run/raditi/app.env scripts/billing-rates.mjs \
    --file "/work/tmp/$rates" --reason "quick edits, plan 114 (the numbers of 28.11.2026)" \
    --operator owner --confirm-exposure --confirm-mixed-models
  psql_c <<'EOF'
-- One key, two accounts: their requests together stay within the 16 of the key (БПр16), 12 for
-- the agent's turns and 4 for the quick edits
UPDATE subscription_accounts SET max_concurrent_requests = LEAST(max_concurrent_requests, 12),
       updated_at = clock_timestamp()
 WHERE driver_id = 'opencode' AND status <> 'retired'
   AND provider_id = (SELECT id FROM llm_providers WHERE slug = 'zai-api');
UPDATE agent_drivers SET enabled = true, updated_at = clock_timestamp() WHERE id = 'quick';
-- The profile of the flagship alone: a retired glm-5.3-quick would win by slug (plan 114)
UPDATE llm_models SET enabled = true, updated_at = clock_timestamp()
 WHERE quick AND slug = 'glm-5.4-quick'
   AND provider_id = (SELECT id FROM llm_providers WHERE slug = 'zai-api');
UPDATE subscription_accounts SET enabled = true, updated_at = clock_timestamp()
 WHERE driver_id = 'quick' AND status <> 'retired'
RETURNING id;
EOF
  ;;
glm-5.4)
  # The flagship moves from GLM-5.3 to GLM-5.4 (docs/plan/114-glm-5-4.md), step 1: run right after
  # the release whose seeds made the glm-5.4 profiles — until then a chat of the default model finds
  # no profile. Each provider whose GLM-5.3 profiles are on gets the rates of GLM-5.4 (the same
  # numbers) unless they are written already, the plan its plan rates (adding them again is nothing);
  # then glm-5.4-<x> goes on wherever glm-5.3-<x> is on, and the quick edit leaves glm-5.3-quick.
  # The turn profiles of GLM-5.3 stay on for the turns running on their keys: `glm-5.4-retire`.
  switched=0
  for backend in zai-coding zai-api; do
    on=$(psql_c -v backend="$backend" <<'SQL'
SELECT count(*) FROM llm_models m JOIN llm_providers p ON p.id = m.provider_id
 WHERE p.slug = :'backend' AND m.enabled
   AND m.slug IN ('glm-5.3-light', 'glm-5.3-standard', 'glm-5.3-heavy', 'glm-5.3-quick');
SQL
)
    [ "$on" -gt 0 ] || continue
    switched=1
    priced=$(psql_c -v backend="$backend" <<'SQL'
SELECT count(DISTINCT m.id) FROM llm_models m JOIN llm_providers p ON p.id = m.provider_id
  JOIN llm_model_prices r ON r.model_id = m.id
 WHERE p.slug = :'backend' AND m.slug IN ('glm-5.4-light', 'glm-5.4-standard', 'glm-5.4-heavy');
SQL
)
    if [ "$priced" -lt 3 ]; then
      rates=2026-12-05-$backend-glm-5-4.json
      docker compose cp "/opt/raditi/app/server/rates/$rates" "core:/work/tmp/$rates"
      docker compose exec -T core node --env-file=/run/raditi/app.env scripts/billing-rates.mjs \
        --file "/work/tmp/$rates" --reason "GLM-5.4, plan 114 (the numbers of GLM-5.3)" \
        --operator owner --confirm-exposure
    fi
    if [ "$backend" = zai-coding ]; then
      plan=2026-12-05-zai-coding-glm-5-4.json
      docker compose cp "/opt/raditi/app/server/plan-rates/$plan" "core:/work/tmp/$plan"
      docker compose exec -T core node --env-file=/run/raditi/app.env scripts/llm-plan-rates.mjs \
        --file "/work/tmp/$plan" --provider zai-coding
    fi
  done
  [ "$switched" = 1 ] || { echo "model-setup: no profile of GLM-5.3 is on; nothing to switch"; exit 0; }
  psql_c <<'EOF'
BEGIN;
-- Every glm-5.3-<x> that is on has its glm-5.4-<x>, or nothing changes
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM llm_models old
     WHERE old.enabled
       AND old.slug IN ('glm-5.3-light', 'glm-5.3-standard', 'glm-5.3-heavy', 'glm-5.3-quick')
       AND NOT EXISTS (SELECT 1 FROM llm_models new
                        WHERE new.provider_id = old.provider_id
                          AND new.slug = replace(old.slug, 'glm-5.3-', 'glm-5.4-'))
  ) THEN
    RAISE EXCEPTION 'a profile of GLM-5.4 is missing: deploy the release of plan 114 first';
  END IF;
END $$;
UPDATE llm_models new SET enabled = true, updated_at = clock_timestamp()
  FROM llm_models old
 WHERE old.provider_id = new.provider_id AND old.enabled
   AND old.slug IN ('glm-5.3-light', 'glm-5.3-standard', 'glm-5.3-heavy', 'glm-5.3-quick')
   AND new.slug = replace(old.slug, 'glm-5.3-', 'glm-5.4-')
RETURNING new.slug;
-- A quick edit takes the first profile by slug: glm-5.3-quick would win over glm-5.4-quick
UPDATE llm_models SET enabled = false, updated_at = clock_timestamp()
 WHERE enabled AND slug = 'glm-5.3-quick'
RETURNING slug;
COMMIT;
EOF
  ;;
glm-5.4-retire)
  # Step 2 (docs/plan/114-glm-5-4.md): the turn profiles of GLM-5.3 go off once no turn key on them
  # is alive — the gateway refuses the next call of a key whose profile is off. No new key is issued
  # on them since step 1: a chat of the default model asks for GLM-5.4.
  alive=$(psql_c <<'SQL'
SELECT count(*) FROM llm_keys k JOIN llm_models m ON m.id = k.model_id
 WHERE m.slug IN ('glm-5.3-light', 'glm-5.3-standard', 'glm-5.3-heavy')
   AND k.revoked_at IS NULL AND k.expires_at > clock_timestamp();
SQL
)
  if [ "$alive" -gt 0 ]; then
    echo "model-setup: $alive turn keys of GLM-5.3 are still alive; run again later" >&2
    exit 1
  fi
  psql_c <<'EOF'
UPDATE llm_models SET enabled = false, updated_at = clock_timestamp()
 WHERE enabled AND slug IN ('glm-5.3-light', 'glm-5.3-standard', 'glm-5.3-heavy')
RETURNING slug;
EOF
  ;;
subscription-rates)
  # Switch zai-coding from API-based rates to subscription-based rates (Lite 20 USD/mo + 20% margin,
  # docs/plan/118-zai-subscription-rates.md): approves new rates for GLM-5.4 and GLM-5.3-Flash,
  # records plan-rates for GLM-5.3-Flash (and idempotently checks GLM-5.4), and enables the
  # GLM-5.3-Flash chat profiles on zai-coding. zai-api keeps its API rates for overflow/fallback.
  rates=2026-12-16-zai-coding-subscription.json
  docker compose cp "/opt/raditi/app/server/rates/$rates" "core:/work/tmp/$rates"
  docker compose exec -T core node --env-file=/run/raditi/app.env scripts/billing-rates.mjs \
    --file "/work/tmp/$rates" --reason "subscription rates Lite 20 USD +20%, plan 118 (owner 16.12.2026)" \
    --operator owner --confirm-exposure --confirm-mixed-models
  plan=2026-12-16-zai-coding-subscription.json
  docker compose cp "/opt/raditi/app/server/plan-rates/$plan" "core:/work/tmp/$plan"
  docker compose exec -T core node --env-file=/run/raditi/app.env scripts/llm-plan-rates.mjs \
    --file "/work/tmp/$plan" --provider zai-coding
  psql_c <<'EOF'
UPDATE llm_models SET enabled = true, updated_at = clock_timestamp()
 WHERE provider_id = (SELECT id FROM llm_providers WHERE slug = 'zai-coding')
   AND slug IN ('glm-5.3-flash-light', 'glm-5.3-flash-standard', 'glm-5.3-flash-heavy')
RETURNING slug;
EOF
  ;;
clearance)
  [ $# -eq 9 ] || { echo "usage: clearance <backend> <countries> <notice22 ref> <notice22 date> <notice12 ref> <notice12 date> <transfer allowed from> <documents>" >&2; exit 2; }
  psql_c -v backend="$2" -v countries="$3" -v n22="$4" -v d22="$5" -v n12="$6" -v d12="$7" -v from="$8" -v docs="$9" <<'EOF'
INSERT INTO cross_border_clearances (id, provider_id, countries, notice22_ref, notice22_date,
  recipients_assessed_on, notice12_ref, notice12_received_on, transfer_allowed_from, documents, recorded_by)
SELECT gen_random_uuid(), id, :'countries', :'n22', :'d22', :'d12', :'n12', :'d12', :'from', :'docs', 'owner'
  FROM llm_providers WHERE slug = :'backend'
RETURNING id;
EOF
  ;;
*)
  echo "usage: model-setup.sh key <backend> <plan> [paid until] | search-key <folder> | enable <backend> | quick-key | quick | glm-5.4 | glm-5.4-retire | subscription-rates | clearance …" >&2
  exit 2
  ;;
esac
