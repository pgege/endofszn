#!/usr/bin/env bash
# Checks a running environment from the outside: the platform hosts answer over HTTPS, the api, commerce and
# messaging are healthy behind CloudFront, and the WAF is attached. Exits non-zero on the first failure.
#   scripts/infra/smoke.sh <env> [store-address]
set -euo pipefail
. "$(dirname "$0")/lib.sh"

init_env "${1:-dev}"
STORE="${2:-}"
DOMAIN="$(env_domain)"
if [ -z "$DOMAIN" ]; then
  echo "smoke.sh: no platform domain for $ENV (deploy the dns stack, or set PLATFORM_DOMAIN)" >&2
  exit 1
fi

failures=0
check() {
  local label="$1" url="$2" expect="$3" code
  shift 3
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$@" "$url" || true)"
  if [[ "$code" =~ ^($expect)$ ]]; then
    echo "  ok    $label ($code)"
  else
    echo "  FAIL  $label: $url answered $code, expected $expect" >&2
    failures=$((failures + 1))
  fi
}

echo "==> smoke testing $ENV on $DOMAIN" >&2
check "accounts host" "https://accounts.$DOMAIN/" '200'
check "dashboard" "https://admin.$DOMAIN/dashboard/" '200|301|302'
check "checkout host" "https://checkout.$DOMAIN/" '200|302|404'
check "preview host" "https://preview.$DOMAIN/" '200|404'
check "api health" "https://accounts.$DOMAIN/api/health" '200'
check "messaging health" "https://admin.$DOMAIN/api/messaging/health" '200'
# Mailgun's webhook refuses anything unsigned (406 tells Mailgun not to retry).
check "messaging webhooks refuse unsigned" "https://admin.$DOMAIN/api/messaging/providers/mailgun/events" '406' -X POST -H 'content-type: application/json' --data '{}'
# A real GraphQL POST: a bare GET is refused as possible CSRF, as it should be.
check "shop api" "https://accounts.$DOMAIN/shop-api" '200' -X POST -H 'content-type: application/json' --data '{"query":"{ __typename }"}'
[ -z "$STORE" ] || check "store $STORE" "https://$STORE.$DOMAIN/" '200'

DISTRIBUTION_ID="$(out edge DistributionId)"
if [ -n "$DISTRIBUTION_ID" ]; then
  WAF="$(aws cloudfront get-distribution-config --id "$DISTRIBUTION_ID" --query 'DistributionConfig.WebACLId' --output text 2>/dev/null || true)"
  if [ -n "$WAF" ] && [ "$WAF" != None ]; then echo "  ok    WAF attached"; else
    echo "  FAIL  no WAF on distribution $DISTRIBUTION_ID" >&2
    failures=$((failures + 1))
  fi
fi

if [ "$failures" -gt 0 ]; then
  echo "smoke.sh: $failures check(s) failed" >&2
  exit 1
fi
echo "==> $ENV is up" >&2
