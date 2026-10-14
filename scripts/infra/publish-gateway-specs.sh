#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"

init_env "${1:-dev}"

SPEC="$ROOT/apps/commerce/openapi/commerce.agent.json"
if [ ! -f "$SPEC" ]; then
  echo "missing $SPEC; emit it from the commerce app first" >&2
  exit 1
fi

BUCKET="$(out agent-gateway SpecsBucketName)"
if [ -z "$BUCKET" ]; then
  echo "no specs bucket; deploy the agent-gateway stack first (scripts/infra/deploy.sh $ENV agent-gateway)" >&2
  exit 1
fi

SERVER_URL="${COMMERCE_GATEWAY_URL:-$(out edge SiteUrl)}"
case "$SERVER_URL" in
  https://*) ;;
  *)
    echo "the gateway's commerce URL must be https (got '$SERVER_URL'); deploy the edge stack or set COMMERCE_GATEWAY_URL" >&2
    exit 1
    ;;
esac

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
OUT="$WORK/commerce.agent.json"

SPEC_SRC="$SPEC" SPEC_OUT="$OUT" SERVER_URL="${SERVER_URL%/}" python3 - <<'PY'
import json
import os

SCHEMA_KEYS = {"type", "properties", "items", "enum", "anyOf", "oneOf", "allOf", "$ref", "format"}


def single_example(node):
    if isinstance(node, dict):
        examples = node.get("examples")
        if isinstance(examples, list) and SCHEMA_KEYS & node.keys():
            node.pop("examples")
            if examples and "example" not in node:
                node["example"] = examples[0]
        for key, value in node.items():
            if key not in ("example", "examples"):
                single_example(value)
    elif isinstance(node, list):
        for value in node:
            single_example(value)


with open(os.environ["SPEC_SRC"]) as handle:
    spec = json.load(handle)

single_example(spec)
spec["servers"] = [{"url": os.environ["SERVER_URL"]}]

with open(os.environ["SPEC_OUT"], "w") as handle:
    json.dump(spec, handle, indent=2)
    handle.write("\n")
PY

PREFIX="gateway-specs/$(shasum -a 256 "$OUT" | cut -c1-12)"
aws s3 cp "$OUT" "s3://$BUCKET/$PREFIX/commerce.agent.json" \
  --region "$REGION" --content-type application/json --only-show-errors
echo "published s3://$BUCKET/$PREFIX/commerce.agent.json (servers[0].url = ${SERVER_URL%/})" >&2
echo "$PREFIX"
