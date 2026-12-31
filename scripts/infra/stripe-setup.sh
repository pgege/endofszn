#!/bin/bash
# Connects an AWS environment to its own Stripe sandbox (live mode for prod): registers the two event destinations
# Stripe sends commerce's webhooks to, and stores the key, publishable key and the destinations' signing secrets in
# endofszn-<env>-stripe. Asks for keys without showing them and never prints a secret. Run it again to rotate: it
# replaces this environment's destinations (a signing secret can only be read when a destination is created).
#
#   ./scripts/infra/stripe-setup.sh dev
#
# Then deploy commerce-service (with the platform owner's approval) so the containers read the new secret.

set -euo pipefail

ENV="${1:?usage: stripe-setup.sh <env>}"
REGION="${AWS_REGION:-us-east-1}"
SECRET_NAME="endofszn-$ENV-stripe"
STRIPE_VERSION="2026-09-30.endive"
STORE_EVENTS=(payment_intent.amount_capturable_updated payment_intent.succeeded payment_intent.processing payment_intent.payment_failed
  payment_intent.canceled refund.created refund.updated refund.failed charge.dispute.created charge.dispute.closed account.updated)
ACCOUNT_EVENTS=(v2.core.account.updated v2.core.account.closed "v2.core.account[requirements].updated"
  "v2.core.account[configuration.merchant].updated" "v2.core.account[configuration.merchant].capability_status_updated")

for tool in aws jq curl; do command -v "$tool" > /dev/null || { echo "Error: $tool is not installed" >&2; exit 1; }; done

SITE="$(aws cloudformation list-exports --region "$REGION" --query "Exports[?Name=='endofszn-$ENV-site-url'].Value" --output text)"
[ -n "$SITE" ] && [ "$SITE" != "None" ] || { echo "Error: no endofszn-$ENV-site-url export; deploy the environment's edge stack first" >&2; exit 1; }
BASE="$SITE/api/commerce/payments/stripe"
echo "Environment $ENV, webhooks at $BASE"

printf 'Server key commerce-<env> (a secret key with custom permissions, rk_…): '; read -rs KEY; echo
printf 'Publishable key (pk_…): '; read -r PK
case "$ENV:$KEY" in
  prod:sk_live_*|prod:rk_live_*) ;;
  prod:*) echo "Error: prod needs a live key" >&2; exit 1 ;;
  *:sk_test_*|*:rk_test_*) ;;
  *) echo "Error: $ENV needs a test key from its own sandbox" >&2; exit 1 ;;
esac

# Registering destinations needs the Event destinations permission, which the server key doesn't need.
SETUP_KEY="$KEY"
stripe_v2() { # method, path, [json body]
  local args=(-sS -X "$1" "https://api.stripe.com$2" -H "Authorization: Bearer $SETUP_KEY" -H "Stripe-Version: $STRIPE_VERSION")
  [ -n "${3:-}" ] && args+=(-H 'Content-Type: application/json' --data "$3")
  curl "${args[@]}"
}
if ! stripe_v2 GET /v2/core/event_destinations | jq -e '.data' > /dev/null; then
  printf "That key can't register event destinations. The account's full-access secret key (sk_…, used only for this setup, never stored): "; read -rs SETUP_KEY; echo
  stripe_v2 GET /v2/core/event_destinations | jq -e '.data' > /dev/null || { echo "Error: Stripe refused the key" >&2; exit 1; }
fi

# This environment's earlier destinations (same URLs) are replaced.
for id in $(stripe_v2 GET "/v2/core/event_destinations?limit=100&include=webhook_endpoint.url" \
  | jq -r --arg base "$BASE" '.data[] | select(.webhook_endpoint.url | startswith($base)) | .id'); do
  stripe_v2 DELETE "/v2/core/event_destinations/$id" > /dev/null && echo "Removed earlier destination $id"
done

create() { # name, payload, events_from, url, events...
  local name="$1" payload="$2" from="$3" url="$4"; shift 4
  local body
  body="$(jq -n --arg name "$name" --arg payload "$payload" --arg from "$from" --arg url "$url" --arg version "$STRIPE_VERSION" \
    --args '{name: $name, type: "webhook_endpoint", event_payload: $payload, events_from: [$from], enabled_events: $ARGS.positional,
      webhook_endpoint: {url: $url}, include: ["webhook_endpoint.signing_secret"]}
      + (if $payload == "snapshot" then {snapshot_api_version: $version} else {} end)' "$@")"
  local result
  result="$(stripe_v2 POST /v2/core/event_destinations "$body")"
  if ! jq -e '.webhook_endpoint.signing_secret | strings' <<< "$result" > /dev/null; then
    echo "Error: Stripe didn't create \"$name\": $(jq -r '.error.message // "no signing secret returned"' <<< "$result")" >&2
    exit 1
  fi
  echo "Registered \"$name\" ($(jq -r .id <<< "$result"))" >&2
  jq -r '.webhook_endpoint.signing_secret' <<< "$result"
}
CONNECT_SECRET="$(create "EndofSzn $ENV: stores" snapshot @accounts "$BASE/connect-webhook" "${STORE_EVENTS[@]}")"
EVENTS_SECRET="$(create "EndofSzn $ENV: store accounts" thin @self "$BASE/events" "${ACCOUNT_EVENTS[@]}")"

tmp="$(mktemp)"; chmod 600 "$tmp"; trap 'rm -f "$tmp"' EXIT
jq -n --arg sk "$KEY" --arg pk "$PK" --arg cw "$CONNECT_SECRET" --arg ew "$EVENTS_SECRET" \
  '{STRIPE_SECRET_KEY: $sk, STRIPE_PUBLISHABLE_KEY: $pk, STRIPE_CONNECT_WEBHOOK_SECRET: $cw, STRIPE_EVENTS_WEBHOOK_SECRET: $ew}' > "$tmp"
if aws secretsmanager describe-secret --region "$REGION" --secret-id "$SECRET_NAME" > /dev/null 2>&1; then
  aws secretsmanager put-secret-value --region "$REGION" --secret-id "$SECRET_NAME" --secret-string "file://$tmp" > /dev/null
  echo "Updated $SECRET_NAME"
else
  aws secretsmanager create-secret --region "$REGION" --name "$SECRET_NAME" --description "Stripe for EndofSzn $ENV (scripts/infra/stripe-setup.sh)" \
    --secret-string "file://$tmp" > /dev/null
  echo "Created $SECRET_NAME"
fi
unset KEY PK SETUP_KEY CONNECT_SECRET EVENTS_SECRET
echo "Next: fill in the sandbox's Connect site links (docs/stripe-setup.md step 6), then deploy commerce-service."
