#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"

TEMPLATES="$ROOT/infrastructure/cloudformation"
FILES=("$TEMPLATES"/*.yaml)

echo "== cfn-lint ($(uvx cfn-lint --version))"
LINT="$(uvx cfn-lint --regions "$REGION" --format parseable --non-zero-exit-code none -- "${FILES[@]}")"
ERRORS=0
WARNINGS=0
while IFS= read -r line; do
  [ -n "$line" ] || continue
  echo "  ${line#"$TEMPLATES"/}"
  case "$(cut -d: -f6 <<<"$line")" in
    E*) ERRORS=$((ERRORS + 1)) ;;
    W*) WARNINGS=$((WARNINGS + 1)) ;;
  esac
done <<<"$LINT"

echo "== aws cloudformation validate-template ($REGION)"
INVALID=0
for file in "${FILES[@]}"; do
  if result="$(aws cloudformation validate-template --region "$REGION" \
    --template-body "file://$file" 2>&1 >/dev/null)"; then
    echo "  ok       $(basename "$file")"
  else
    echo "  invalid  $(basename "$file"): $result"
    INVALID=$((INVALID + 1))
  fi
done

echo "== summary: ${#FILES[@]} templates; cfn-lint $ERRORS errors, $WARNINGS warnings; validate-template $INVALID invalid"
[ "$ERRORS" -eq 0 ] && [ "$INVALID" -eq 0 ]
