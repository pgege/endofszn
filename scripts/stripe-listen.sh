#!/bin/bash
# Forwards the Stripe sandbox's events to local commerce, as Stripe's event destinations do on AWS: card payments,
# refunds and disputes from stores' accounts to connect-webhook, account status (thin) events to events. Part of
# `yarn dev`; `yarn stripe:listen` runs it alone.

set -euo pipefail

if [ -z "${STRIPE_SECRET_KEY:-}" ]; then
  echo "No Stripe keys locally, so card payments are off and there are no Stripe events to forward (docs/stripe-setup.md)."
  exit 0
fi

if ! command -v stripe &> /dev/null; then
  echo "Error: the Stripe CLI is not installed (brew install stripe/stripe-cli/stripe), so Stripe's events can't reach commerce." >&2
  exit 1
fi

# The project's own key, so a Stripe CLI login (which expires) isn't needed.
export STRIPE_API_KEY="$STRIPE_SECRET_KEY"

secret="$(stripe listen --print-secret)"
if [ "$secret" != "${STRIPE_CONNECT_WEBHOOK_SECRET:-}" ] || [ "$secret" != "${STRIPE_EVENTS_WEBHOOK_SECRET:-}" ]; then
  echo "Error: commerce's webhook secrets aren't this Stripe CLI's, so commerce would refuse every forwarded event." >&2
  echo "Put the CLI's secret in .env.local and restart commerce:" >&2
  echo "  WH=\$(STRIPE_API_KEY=\$STRIPE_SECRET_KEY stripe listen --print-secret); printf 'STRIPE_CONNECT_WEBHOOK_SECRET=%s\nSTRIPE_EVENTS_WEBHOOK_SECRET=%s\n' \"\$WH\" \"\$WH\" >> .env.local" >&2
  exit 1
fi

BASE="${COMMERCE_URL:-http://localhost:3101}/api/commerce/payments/stripe"
STORE_EVENTS=payment_intent.amount_capturable_updated,payment_intent.succeeded,payment_intent.processing,payment_intent.payment_failed,payment_intent.canceled,refund.created,refund.updated,refund.failed,charge.dispute.created,charge.dispute.closed,account.updated

trap 'kill 0' EXIT
stripe listen --events "$STORE_EVENTS" --forward-to "$BASE/connect-webhook" &
stripe listen --all-thin --forward-to "$BASE/events" &
wait
