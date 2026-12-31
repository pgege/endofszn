STACKS=(bedrock dns registry ci-identity identity network packages database storage edge commerce-service messaging-service skills-service workspace-service agent-gateway agentcore api-service sandboxes)
# The environment's stacks in two groups, for the deploy workflow: infra needs no images, so it deploys while they build.
INFRA_STACKS=(identity network packages database storage edge)
SERVICE_STACKS=(commerce-service messaging-service skills-service workspace-service agent-gateway agentcore api-service)
REGION="${AWS_REGION:-us-east-1}"
INFRA_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# An IMAGE_TAG set by the caller pins every service's image (see service_tag).
IMAGE_TAG_OVERRIDE="${IMAGE_TAG_OVERRIDE:-${IMAGE_TAG:-}}"
export IMAGE_TAG_OVERRIDE
ROOT="$(cd "$INFRA_DIR/../.." && pwd)"

init_env() {
  ENV="$1"
  case "$ENV" in
    dev | staging | prod) ;;
    *)
      echo "environment must be dev, staging or prod (got '$ENV')" >&2
      exit 1
      ;;
  esac
  # staging is production-grade (it runs real stores); dev stays small. Variables set by the caller win.
  if [ "$ENV" = dev ]; then
    : "${DB_INSTANCE_CLASS:=db.t4g.micro}" "${CACHE_NODES:=1}" "${SERVICE_COUNT:=1}"
  else
    : "${DB_INSTANCE_CLASS:=db.t4g.medium}" "${CACHE_NODES:=2}" "${SERVICE_COUNT:=2}"
  fi
}

# The environment's platform domain: <domain> for staging and prod, dev.<domain> for dev, where <domain>
# is the dns stack's (endofszn.com). PLATFORM_DOMAIN overrides it.
env_domain() {
  if [ -n "${PLATFORM_DOMAIN:-}" ]; then
    echo "$PLATFORM_DOMAIN"
    return 0
  fi
  local base
  base="$(aws cloudformation describe-stacks --region "$REGION" --stack-name endofszn-dns \
    --query "Stacks[0].Outputs[?OutputKey=='PlatformDomain'].OutputValue | [0]" --output text 2>/dev/null || true)"
  [ -z "$base" ] || [ "$base" = None ] && return 0
  if [ "$ENV" = dev ]; then echo "dev.$base"; else echo "$base"; fi
}

# The dns stack's certificate for this environment's domain and its subdomains.
env_certificate() {
  local key=StagingCertificateArn
  [ "$ENV" = dev ] && key=DevCertificateArn
  local arn
  arn="$(aws cloudformation describe-stacks --region "$REGION" --stack-name endofszn-dns \
    --query "Stacks[0].Outputs[?OutputKey=='$key'].OutputValue | [0]" --output text 2>/dev/null || true)"
  [ "$arn" = None ] || echo "$arn"
}

# Foundation stacks are shared by every environment and never torn down.
is_foundation() {
  case "$1" in
    bedrock | dns | registry | ci-identity) return 0 ;;
    *) return 1 ;;
  esac
}

# Optional environment stacks deploy only when named, never with the rest of an environment (sandboxes: the E2B
# sandbox host, while it is being tried out).
is_optional() {
  case "$1" in
    sandboxes) return 0 ;;
    *) return 1 ;;
  esac
}

stack_name() {
  if is_foundation "$1"; then
    echo "endofszn-$1"
  else
    echo "endofszn-$1-$ENV"
  fi
}

# A stack that is there and usable: a first create that rolled back (ROLLBACK_COMPLETE) owns nothing.
stack_ready() {
  local status
  status="$(aws cloudformation describe-stacks --region "$REGION" --stack-name "$(stack_name "$1")" \
    --query 'Stacks[0].StackStatus' --output text 2>/dev/null || true)"
  [ -n "$status" ] && [ "$status" != ROLLBACK_COMPLETE ] && [ "$status" != DELETE_COMPLETE ]
}

# A CloudFormation export's value, or nothing. The CLI pages list-exports (100 a page) and applies the
# query to each page, printing None for pages without the name, so only a real value is kept.
export_value() {
  aws cloudformation list-exports --region "$REGION" --query "Exports[?Name=='$1'].Value" --output text 2>/dev/null |
    tr '\t' '\n' | grep -v -x -e None -e '' | head -1
}

stack_exists() {
  aws cloudformation describe-stacks --region "$REGION" --stack-name "$(stack_name "$1")" >/dev/null 2>&1
}

out() {
  local value
  value="$(aws cloudformation describe-stacks --region "$REGION" --stack-name "$(stack_name "$1")" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue | [0]" --output text 2>/dev/null || true)"
  if [ "$value" != None ]; then
    echo "$value"
  fi
}

# What each image is built from. The Dockerfiles also copy every other workspace's package.json (yarn needs the whole
# workspace list), but only this service's own folders and the lockfile change what goes into its image: another
# app's version bump or scripts don't rebuild it, and a dependency change shows in yarn.lock.
service_inputs() {
  local node=(package.json yarn.lock .yarnrc.yml .yarn tsconfig.base.json)
  case "$1" in
    api) echo "${node[*]} apps/api libs/service-kit libs/messaging-contract" ;;
    commerce) echo "${node[*]} apps/commerce libs/service-kit libs/store-brand libs/messaging-contract" ;;
    messaging) echo "${node[*]} apps/messaging libs/service-kit libs/store-brand libs/messaging-contract libs/email" ;;
    auth-email) echo "${node[*]} apps/auth-email" ;;
    skills) echo "${node[*]} apps/skills libs/service-kit" ;;
    workspace) echo "${node[*]} apps/workspace libs/service-kit apps/commerce/graphql-overlay.yaml templates/storefront" ;;
    agent) echo "apps/agent" ;;
    # Not an image: the web app in the web bucket (deploy-web.sh skips an upload when this tag is already there).
    web) echo "${node[*]} apps/web libs/store-brand" ;;
    *) echo "service_inputs: unknown service $1" >&2; return 1 ;;
  esac
}

# An image's tag: the last commit that changed what it is built from, so a commit that touches only
# infrastructure (or another service) reuses the images already in ECR. IMAGE_TAG overrides every service.
service_tag() {
  if [ -n "${IMAGE_TAG_OVERRIDE:-}" ]; then
    echo "$IMAGE_TAG_OVERRIDE"
    return 0
  fi
  local inputs
  inputs="$(service_inputs "$1")" || return 1
  # shellcheck disable=SC2086
  if [ -n "$(git -C "$ROOT" status --porcelain -- $inputs)" ]; then
    echo "service_tag: $1 has uncommitted changes in its build inputs; commit them first (or set IMAGE_TAG)" >&2
    return 1
  fi
  # shellcheck disable=SC2086
  git -C "$ROOT" log -1 --format=%H -- $inputs | cut -c1-12
}

image_tag() {
  echo "${IMAGE_TAG:-$(git -C "$ROOT" rev-parse --short=12 HEAD)}"
}

repo_exists() {
  aws ecr describe-repositories --region "$REGION" --repository-names "$1" >/dev/null 2>&1
}

select_stacks() {
  local stack wanted
  SELECTED=()
  if [ $# -eq 0 ]; then
    # No names: every environment stack; foundation and optional stacks only deploy when named.
    for stack in "${STACKS[@]}"; do
      is_foundation "$stack" || is_optional "$stack" || SELECTED+=("$stack")
    done
    return 0
  fi
  # The group names stand for their stacks.
  local names=()
  for wanted in "$@"; do
    case "$wanted" in
      infra) names+=("${INFRA_STACKS[@]}") ;;
      services) names+=("${SERVICE_STACKS[@]}") ;;
      *) names+=("$wanted") ;;
    esac
  done
  set -- "${names[@]}"
  for wanted in "$@"; do
    case " ${STACKS[*]} " in
      *" $wanted "*) ;;
      *)
        echo "unknown stack '$wanted'; expected one of: ${STACKS[*]}" >&2
        exit 1
        ;;
    esac
  done
  for stack in "${STACKS[@]}"; do
    for wanted in "$@"; do
      if [ "$stack" = "$wanted" ]; then
        SELECTED+=("$stack")
        break
      fi
    done
  done
}
