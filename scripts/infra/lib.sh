STACKS=(bedrock dns registry ci-identity identity network packages database storage edge commerce-service skills-service studio-service agent-gateway agentcore api-service)
REGION="${AWS_REGION:-us-east-1}"
INFRA_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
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
    # No names: every environment stack; foundation stacks only deploy when named.
    for stack in "${STACKS[@]}"; do
      is_foundation "$stack" || SELECTED+=("$stack")
    done
    return 0
  fi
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
