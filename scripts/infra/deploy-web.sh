#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"

init_env "${1:-dev}"

BUCKET="$(out storage WebBucketName)"
DISTRIBUTION_ID="$(out edge DistributionId)"
if [ -z "$BUCKET" ] || [ -z "$DISTRIBUTION_ID" ]; then
  echo "edge stack outputs not found; deploy it first (scripts/infra/deploy.sh $ENV edge)" >&2
  exit 1
fi

(cd "$ROOT" && npx nx run web:build && npx nx run preview:build)

DIST="$ROOT/apps/web/dist"
aws s3 sync "$DIST/" "s3://$BUCKET/" --region "$REGION" --delete --only-show-errors \
  --exclude index.html --exclude '*.json' --exclude 'd/*' --exclude '_preview/*' \
  --cache-control 'public,max-age=31536000,immutable'
aws s3 sync "$DIST/" "s3://$BUCKET/" --region "$REGION" --delete --only-show-errors \
  --exclude '*' --include index.html --include '*.json' \
  --cache-control 'no-cache'

PREVIEW="$ROOT/apps/preview/dist"
aws s3 sync "$PREVIEW/" "s3://$BUCKET/_preview/" --region "$REGION" --delete --only-show-errors \
  --exclude index.html --cache-control 'public,max-age=31536000,immutable'
aws s3 cp "$PREVIEW/index.html" "s3://$BUCKET/_preview/index.html" --region "$REGION" --only-show-errors \
  --cache-control 'no-cache'

INVALIDATION_ID="$(aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION_ID" \
  --paths '/*' --query Invalidation.Id --output text)"
echo "deployed to $(out edge SiteUrl) (invalidation $INVALIDATION_ID)"
