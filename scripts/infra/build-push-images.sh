#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"

init_env "${1:-dev}"
[ $# -gt 0 ] && shift
if [ $# -gt 0 ]; then
  SERVICES=("$@")
else
  SERVICES=(api commerce skills studio agent)
fi
for service in "${SERVICES[@]}"; do
  case "$service" in
    api | commerce | skills | studio | agent) ;;
    *)
      echo "unknown service '$service'; expected api, commerce, skills, studio or agent" >&2
      exit 1
      ;;
  esac
done
TAG="$(image_tag)"
REGISTRY="$(aws sts get-caller-identity --query Account --output text).dkr.ecr.$REGION.amazonaws.com"

build() {
  local service="$1" stack="$2" platform="$3" dockerfile="$4" context="$5"
  local repo="endofszn-$ENV-$service"
  if ! repo_exists "$repo"; then
    echo "ECR repository $repo not found; deploy its stack first (scripts/infra/deploy.sh $ENV $stack)" >&2
    exit 1
  fi
  if [ ! -f "$ROOT/$dockerfile" ]; then
    echo "missing $dockerfile" >&2
    exit 1
  fi
  echo "==> building $repo:$TAG for $platform" >&2
  docker buildx build --platform "$platform" --provenance=false \
    -f "$ROOT/$dockerfile" \
    -t "$REGISTRY/$repo:$TAG" -t "$REGISTRY/$repo:latest" \
    --push "$ROOT/$context"
}

aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "$REGISTRY"

for service in "${SERVICES[@]}"; do
  case "$service" in
    api) build api api-service linux/amd64 apps/api/Dockerfile . ;;
    commerce) build commerce commerce-service linux/amd64 apps/commerce/Dockerfile . ;;
    skills) build skills skills-service linux/amd64 apps/skills/Dockerfile . ;;
    studio) build studio studio-service linux/amd64 apps/studio/Dockerfile . ;;
    agent) build agent agentcore linux/arm64 apps/agent/Dockerfile apps/agent ;;
  esac
done
