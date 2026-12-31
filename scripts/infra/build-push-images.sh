#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"

init_env "${1:-dev}"
[ $# -gt 0 ] && shift
if [ $# -gt 0 ]; then
  SERVICES=("$@")
else
  SERVICES=(api commerce messaging auth-email skills workspace agent)
fi
for service in "${SERVICES[@]}"; do
  case "$service" in
    api | commerce | messaging | auth-email | skills | workspace | agent) ;;
    *)
      echo "unknown service '$service'; expected api, commerce, messaging, auth-email, skills, workspace or agent" >&2
      exit 1
      ;;
  esac
done
REGISTRY="$(aws sts get-caller-identity --query Account --output text).dkr.ecr.$REGION.amazonaws.com"

build() {
  local service="$1" stack="$2" platform="$3" dockerfile="$4" context="$5"
  local repo="endofszn-$service" TAG
  TAG="$(service_tag "$service")" || exit 1
  if ! repo_exists "$repo"; then
    echo "ECR repository $repo not found; deploy the registry first (scripts/infra/deploy.sh $ENV registry)" >&2
    exit 1
  fi
  if aws ecr describe-images --region "$REGION" --repository-name "$repo" --image-ids "imageTag=$TAG" >/dev/null 2>&1; then
    echo "==> $repo:$TAG already exists (tags never change)" >&2
    return 0
  fi
  if [ ! -f "$ROOT/$dockerfile" ]; then
    echo "missing $dockerfile" >&2
    exit 1
  fi
  echo "==> building $repo:$TAG for $platform" >&2
  # In GitHub Actions, layers are cached per service between runs (ECR tags are immutable, so the cache can't
  # live there): a commit that changes only source code reuses the dependency install.
  local cache=()
  if [ -n "${ACTIONS_RUNTIME_TOKEN:-}" ] && [ -n "${ACTIONS_CACHE_URL:-${ACTIONS_RESULTS_URL:-}}" ]; then
    cache=(--cache-from "type=gha,scope=$service" --cache-to "type=gha,scope=$service,mode=max")
  fi
  docker buildx build --platform "$platform" --provenance=false ${cache[@]+"${cache[@]}"} \
    -f "$ROOT/$dockerfile" \
    -t "$REGISTRY/$repo:$TAG" \
    --push "$ROOT/$context"
}

aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "$REGISTRY"

for service in "${SERVICES[@]}"; do
  case "$service" in
    api) build api api-service linux/amd64 apps/api/Dockerfile . ;;
    commerce) build commerce commerce-service linux/amd64 apps/commerce/Dockerfile . ;;
    messaging) build messaging messaging-service linux/amd64 apps/messaging/Dockerfile . ;;
    auth-email) build auth-email messaging-service linux/amd64 apps/auth-email/Dockerfile . ;;
    skills) build skills skills-service linux/amd64 apps/skills/Dockerfile . ;;
    workspace) build workspace workspace-service linux/amd64 apps/workspace/Dockerfile . ;;
    agent) build agent agentcore linux/arm64 apps/agent/Dockerfile apps/agent ;;
  esac
done
