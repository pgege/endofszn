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

# The last commit that changed the web app: when that's what the bucket already has, there is nothing to upload
# (WEB_FORCE=1 uploads anyway).
TAG="$(service_tag web)"
PARAM="/endofszn/$ENV/web-tag"
if [ "${WEB_FORCE:-}" != 1 ] && [ "$(aws ssm get-parameter --region "$REGION" --name "$PARAM" --query Parameter.Value --output text 2>/dev/null || true)" = "$TAG" ]; then
  echo "web app $TAG is already deployed to $ENV; nothing to upload"
  exit 0
fi

(cd "$ROOT" && npx nx run web:build)

DIST="$ROOT/apps/web/dist"
aws s3 sync "$DIST/" "s3://$BUCKET/" --region "$REGION" --delete --only-show-errors \
  --exclude index.html --exclude '*.json' --exclude 'd/*' --exclude 'p/*' \
  --cache-control 'public,max-age=31536000,immutable'
aws s3 sync "$DIST/" "s3://$BUCKET/" --region "$REGION" --delete --only-show-errors \
  --exclude '*' --include index.html --include '*.json' \
  --cache-control 'no-cache'

INVALIDATION_ID="$(aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION_ID" \
  --paths '/*' --query Invalidation.Id --output text)"
aws ssm put-parameter --region "$REGION" --name "$PARAM" --type String --overwrite --value "$TAG" >/dev/null
echo "deployed to $(out edge SiteUrl) (invalidation $INVALIDATION_ID)"
