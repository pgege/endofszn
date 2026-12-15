#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"

init_env "${1:-dev}"
[ $# -gt 0 ] && shift
select_stacks "$@"

REVERSED=()
for stack in "${SELECTED[@]}"; do
  if is_foundation "$stack"; then
    echo "skipping $(stack_name "$stack"): foundation stacks are shared by every environment and never torn down" >&2
    continue
  fi
  REVERSED=("$stack" ${REVERSED[@]+"${REVERSED[@]}"})
done

echo "This deletes, in this order, in $REGION:"
for stack in "${REVERSED[@]}"; do
  echo "  $(stack_name "$stack")"
done
read -r -p "Type endofszn-$ENV to confirm: " answer
if [ "$answer" != "endofszn-$ENV" ]; then
  echo "aborted" >&2
  exit 1
fi

empty_bucket() {
  local bucket="$1" batch result
  if [ -z "$bucket" ] || ! aws s3api head-bucket --region "$REGION" --bucket "$bucket" >/dev/null 2>&1; then
    return 0
  fi
  echo "==> emptying s3://$bucket" >&2
  while :; do
    batch="$(aws s3api list-object-versions --region "$REGION" --bucket "$bucket" --no-paginate --output json |
      jq -c '{Objects: [(.Versions // [])[], (.DeleteMarkers // [])[] | {Key, VersionId}], Quiet: true}')"
    if [ "$(jq '.Objects | length' <<<"$batch")" -eq 0 ]; then
      return 0
    fi
    result="$(aws s3api delete-objects --region "$REGION" --bucket "$bucket" --delete "$batch" --output json)"
    [ -n "$result" ] || result='{}'
    if [ "$(jq '(.Errors // []) | length' <<<"$result")" -gt 0 ]; then
      echo "could not empty s3://$bucket: $result" >&2
      return 1
    fi
  done
}

empty_repo() {
  local repo="$1" ids result
  if ! repo_exists "$repo"; then
    return 0
  fi
  echo "==> emptying ECR $repo" >&2
  while :; do
    ids="$(aws ecr list-images --region "$REGION" --repository-name "$repo" --max-items 100 \
      --query imageIds --output json)"
    if [ "$(jq 'length' <<<"$ids")" -eq 0 ]; then
      return 0
    fi
    result="$(aws ecr batch-delete-image --region "$REGION" --repository-name "$repo" \
      --image-ids "$ids" --output json)"
    if [ "$(jq '(.failures // []) | length' <<<"$result")" -gt 0 ]; then
      echo "could not empty ECR $repo: $result" >&2
      return 1
    fi
  done
}

allow_db_deletion() {
  local id="endofszn-db-$ENV"
  if [ "$(aws rds describe-db-instances --region "$REGION" --db-instance-identifier "$id" \
    --query 'DBInstances[0].DeletionProtection' --output text 2>/dev/null || true)" = True ]; then
    echo "==> lifting deletion protection on $id; a final snapshot is still taken" >&2
    aws rds modify-db-instance --region "$REGION" --db-instance-identifier "$id" \
      --no-deletion-protection --apply-immediately >/dev/null
    aws rds wait db-instance-available --region "$REGION" --db-instance-identifier "$id"
  fi
}

for stack in "${REVERSED[@]}"; do
  name="$(stack_name "$stack")"
  if ! stack_exists "$stack"; then
    echo "==> $name not found, skipping" >&2
    continue
  fi
  case "$stack" in
    edge) empty_bucket "$(out edge WebBucketName)" ;;
    database) allow_db_deletion ;;
    commerce-service)
      empty_bucket "$(out commerce-service AssetBucketName)"
      empty_repo "endofszn-$ENV-commerce"
      ;;
    agent-gateway) empty_bucket "$(out agent-gateway SpecsBucketName)" ;;
    agentcore) empty_repo "endofszn-$ENV-agent" ;;
    api-service) empty_repo "endofszn-$ENV-api" ;;
  esac
  echo "==> deleting $name" >&2
  aws cloudformation delete-stack --region "$REGION" --stack-name "$name"
  aws cloudformation wait stack-delete-complete --region "$REGION" --stack-name "$name"
done

echo "done"
