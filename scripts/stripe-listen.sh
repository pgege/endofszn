#!/bin/bash

set -euo pipefail

BASE="${COMMERCE_URL:-http://localhost:3101}/api/commerce/payments/stripe"
STORE_EVENTS=payment_intent.amount_capturable_updated,payment_intent.succeeded,payment_intent.processing,payment_intent.payment_failed,payment_intent.canceled,refund.updated,refund.failed,charge.dispute.created,charge.dispute.closed,account.updated

if ! command -v stripe &> /dev/null; then
  echo "Error: the Stripe CLI is not installed (brew install stripe/stripe-cli/stripe)" >&2
  exit 1
fi

trap 'kill 0' EXIT
stripe listen --events "$STORE_EVENTS" --forward-to "$BASE/connect-webhook" &
stripe listen --all-thin --forward-to "$BASE/events" &
wait
