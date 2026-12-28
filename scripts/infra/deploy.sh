#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"

init_env "${1:-dev}"
[ $# -gt 0 ] && shift
select_stacks "$@"
TEMPLATES="$ROOT/infrastructure/cloudformation"
# Stacks carry no commit tag: CloudFormation copies stack tags onto every resource, so a tag that changes each
# deploy turned every stack into an update and rolled every ECS service, changed or not. The deployed commit is
# recorded once, in SSM (below), and each service's image tag names the commit it was built from.

deploy() {
  local stack="$1"
  shift
  local args=(
    --region "$REGION"
    --stack-name "$(stack_name "$stack")"
    --template-file "$TEMPLATES/$stack.yaml"
    --capabilities CAPABILITY_NAMED_IAM
    --no-fail-on-empty-changeset
  )
  if is_foundation "$stack"; then
    args+=(--tags Project=endofszn)
    [ $# -gt 0 ] && args+=(--parameter-overrides "$@")
  else
    args+=(--tags Project=endofszn "Environment=$ENV" --parameter-overrides "Environment=$ENV" "$@")
  fi
  # A first create that rolled back leaves a stack that owns nothing and can't be updated; clear it.
  if [ "$(aws cloudformation describe-stacks --region "$REGION" --stack-name "$(stack_name "$stack")" \
    --query 'Stacks[0].StackStatus' --output text 2>/dev/null || true)" = ROLLBACK_COMPLETE ]; then
    echo "==> $(stack_name "$stack") failed to create earlier; deleting it before trying again" >&2
    aws cloudformation delete-stack --region "$REGION" --stack-name "$(stack_name "$stack")"
    aws cloudformation wait stack-delete-complete --region "$REGION" --stack-name "$(stack_name "$stack")"
  fi
  echo "==> deploying $(stack_name "$stack")" >&2
  aws cloudformation deploy "${args[@]}"
}

# Images live in the shared registry stack, tagged with the commit; build the commit's image once,
# and every environment deploys that same image.
ensure_image() {
  local service="$2" repo="endofszn-$2" tag
  tag="$(service_tag "$2")" || exit 1
  [ "$#" -le 2 ] || echo "ensure_image: extra arguments are ignored" >&2
  if ! repo_exists "$repo"; then
    echo "ECR repository $repo not found; deploy the registry first: scripts/infra/deploy.sh $ENV registry" >&2
    exit 1
  fi
  if aws ecr describe-images --region "$REGION" --repository-name "$repo" \
    --image-ids "imageTag=$tag" >/dev/null 2>&1; then
    return 0
  fi
  echo "==> $repo:$tag is not in ECR, building it" >&2
  "$INFRA_DIR/build-push-images.sh" "$ENV" "$service"
}

# A restored instance keeps the snapshot's master password; give it this stack's secret, which the
# services' database URLs are built from.
reset_db_password() {
  local id="endofszn-db-$ENV" password
  password="$(aws secretsmanager get-secret-value --region "$REGION" --secret-id "endofszn-db-master-$ENV" \
    --query SecretString --output text | jq -r .password)"
  echo "==> setting $id's master password from endofszn-db-master-$ENV" >&2
  aws rds modify-db-instance --region "$REGION" --db-instance-identifier "$id" \
    --master-user-password "$password" --apply-immediately >/dev/null
  sleep 30
  aws rds wait db-instance-available --region "$REGION" --db-instance-identifier "$id"
}

platform_domain() {
  local domain="${PLATFORM_DOMAIN:-$(env_domain)}"
  [ -n "$domain" ] || domain="$(stack_param commerce-service PlatformDomain)"
  if [[ -z "$domain" ]]; then
    echo "set PLATFORM_DOMAIN (such as endofszn.com): stores run on <code>.<domain>, sign-in on accounts.<domain>" >&2
    exit 1
  fi
  echo "PlatformDomain=$domain"
}

# The first two zones, by name, among those AgentCore's Code Interpreter supports (by zone ID).
sandbox_zones() {
  local ids="${SANDBOX_ZONE_IDS:-use1-az1 use1-az2 use1-az4}" names
  names=($(aws ec2 describe-availability-zones --region "$REGION" --zone-ids $ids \
    --query 'sort_by(AvailabilityZones,&ZoneName)[].ZoneName' --output text 2>/dev/null || true))
  [ "${#names[@]}" -ge 2 ] && echo "SandboxZone1=${names[0]} SandboxZone2=${names[1]}"
}

cloudfront_prefix_list() {
  aws ec2 describe-managed-prefix-lists --region "$REGION" \
    --filters Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing \
    --query 'PrefixLists[0].PrefixListId' --output text
}

gateway_api_key() {
  if ! aws secretsmanager get-secret-value --region "$REGION" --secret-id "endofszn-gateway-api-key-$ENV" \
    --query SecretString --output text; then
    echo "secret endofszn-gateway-api-key-$ENV not found; deploy commerce-service first" >&2
    return 1
  fi
}

stack_param() {
  aws cloudformation describe-stacks --region "$REGION" --stack-name "$(stack_name "$1")" \
    --query "Stacks[0].Parameters[?ParameterKey=='$2'].ParameterValue | [0]" --output text 2>/dev/null || true
}

identity_params() {
  local params=() ses_arn ses_from
  local accounts="${ACCOUNTS_ORIGIN:-}" domain
  if [ -z "$accounts" ]; then
    domain="$(env_domain)"
    [ -z "$domain" ] || accounts="https://accounts.$domain"
  fi
  [ -n "$accounts" ] && params+=("AccountsOrigin=$accounts")
  ses_arn="${SES_SOURCE_ARN:-$(stack_param identity SesSourceArn)}"
  ses_from="${SES_FROM_ADDRESS:-$(stack_param identity SesFromAddress)}"
  if [ -n "$ses_arn" ] && [ "$ses_arn" != None ]; then
    params+=("SesSourceArn=$ses_arn" "SesFromAddress=${ses_from#None}")
  else
    echo "    no SES identity (SES_SOURCE_ARN); one-time email codes stay off" >&2
  fi
  if aws secretsmanager describe-secret --region "$REGION" --secret-id "${GOOGLE_SECRET_NAME:-endofszn-google-oauth}" >/dev/null 2>&1; then
    params+=("EnableGoogle=true" "GoogleSecretName=${GOOGLE_SECRET_NAME:-endofszn-google-oauth}")
  else
    echo "    no ${GOOGLE_SECRET_NAME:-endofszn-google-oauth} secret yet; deploying without Google sign-in" >&2
    params+=("EnableGoogle=false")
  fi
  printf '%s\n' "${params[@]}"
}

ses_params() {
  local ses_arn ses_from
  ses_arn="${SES_SOURCE_ARN:-$(stack_param identity SesSourceArn)}"
  ses_from="${SES_FROM_ADDRESS:-$(stack_param identity SesFromAddress)}"
  if [ -n "$ses_arn" ] && [ "$ses_arn" != None ] && [ -n "$ses_from" ] && [ "$ses_from" != None ]; then
    printf '%s\n' "SesSourceArn=$ses_arn" "SesFromAddress=$ses_from"
  else
    echo "    no SES identity and from address (SES_SOURCE_ARN, SES_FROM_ADDRESS); store emails stay off" >&2
  fi
}

stripe_params() {
  local name="${STRIPE_SECRET_NAME:-endofszn-$ENV-stripe}" arn
  arn="$(aws secretsmanager describe-secret --region "$REGION" --secret-id "$name" --query ARN --output text 2>/dev/null || true)"
  if [ -n "$arn" ] && [ "$arn" != None ]; then
    printf '%s\n' "StripeSecretArn=$arn"
  else
    echo "    no $name secret (STRIPE_SECRET_NAME); card payments stay off" >&2
  fi
}

# AgentCore Gateway caches an MCP target's tool list; commerce may have added or changed assistant tools, so refresh it.
sync_merchant_tools() {
  local gateway target
  gateway="$(out agent-gateway GatewayId)"
  target="$(out agent-gateway MerchantTargetId)"
  [ -n "$gateway" ] && [ -n "$target" ] || return 0
  echo "==> refreshing the gateway's merchant tools" >&2
  aws bedrock-agentcore-control synchronize-gateway-targets --region "$REGION" \
    --gateway-identifier "$gateway" --target-id-list "$target" > /dev/null ||
    echo "    the merchant tools couldn't be refreshed; run: aws bedrock-agentcore-control synchronize-gateway-targets --gateway-identifier $gateway --target-id-list $target" >&2
}

web_search_params() {
  local name="${WEB_SEARCH_SECRET_NAME:-endofszn-$ENV-web-search}" arn
  arn="$(aws secretsmanager describe-secret --region "$REGION" --secret-id "$name" --query ARN --output text 2>/dev/null || true)"
  if [ -n "$arn" ] && [ "$arn" != None ]; then
    printf '%s\n' "WebSearchSecretArn=$arn"
  else
    echo "    no $name secret (WEB_SEARCH_SECRET_NAME); the assistants' web search stays off" >&2
  fi
}

# Migrations run only when the service's image changes: the database already matches the image it runs.
# $2 is the image the service ran before this deploy (read before a first create, which uses the new one).
migrate_if_changed() {
  if [ "$2" = "$(service_tag "$1")" ]; then
    echo "==> $1 runs $2 already; no migrations to run" >&2
    return 0
  fi
  "$INFRA_DIR/migrate.sh" "$ENV" "$1"
}

require_bedrock_export() {
  local value
  value="$(export_value endofszn-bedrock-invoke-policy-arn)"
  if [ -z "$value" ]; then
    echo "export endofszn-bedrock-invoke-policy-arn not found; deploy the endofszn-bedrock stack first:" >&2
    echo "  scripts/infra/deploy.sh $ENV bedrock" >&2
    exit 1
  fi
}

run_stack() {
  local domain
  case "$1" in
    bedrock)
      deploy bedrock
      ;;
    registry)
      deploy registry
      ;;
    ci-identity)
      deploy ci-identity
      echo "set the repository variable AWS_DEPLOY_ROLE_ARN to $(out ci-identity DeployRoleArn)" >&2
      ;;
    dns)
      # DNS_CERTIFICATES=true once the registrar's nameservers point at the zone (dev's certificate validates through it).
      deploy dns ${PLATFORM_DOMAIN:+"DomainName=$PLATFORM_DOMAIN"} ${DNS_CERTIFICATES:+"Certificates=$DNS_CERTIFICATES"}
      echo "nameservers for the registrar: $(out dns NameServers)" >&2
      ;;
    identity)
      local identity=()
      while IFS= read -r line; do identity+=("$line"); done < <(identity_params)
      deploy identity "${identity[@]}"
      ;;
    network)
      deploy network "CloudFrontPrefixListId=$(cloudfront_prefix_list)" $(sandbox_zones)
      ;;
    packages)
      deploy packages
      ;;
    storage)
      deploy storage "$(platform_domain)"
      ;;
    database)
      # Keep the snapshot the instance came from: dropping DBSnapshotIdentifier would replace it with an empty one.
      local snapshot="${DB_SNAPSHOT:-$(stack_param database DBSnapshotIdentifier)}"
      [ "$snapshot" != None ] || snapshot=
      deploy database "DBInstanceClass=$DB_INSTANCE_CLASS" "CacheNumNodes=$CACHE_NODES" ${snapshot:+"DBSnapshotIdentifier=$snapshot"}
      [ -z "${DB_SNAPSHOT:-}" ] || reset_db_password
      ;;
    edge)
      # The environment's domain and certificate come from the dns stack (endofszn-dns).
      if [ "$ENV" != dev ] && [ -z "${ALARM_EMAIL:-}" ]; then
        echo "set ALARM_EMAIL for $ENV: its alarms must reach someone (the address confirms an SNS subscription)" >&2
        exit 1
      fi
      local edge_domain edge_certificate
      edge_domain="$(env_domain)"
      edge_certificate="${CERTIFICATE_ARN:-$(env_certificate)}"
      deploy edge ${edge_domain:+"DomainName=${DOMAIN_NAME:-*.$edge_domain}"} ${edge_certificate:+"CertificateArn=$edge_certificate"} \
        ${ALARM_EMAIL:+"AlarmEmail=$ALARM_EMAIL"} ${edge_domain:+"PlatformDomain=$edge_domain"} \
        ${edge_domain:+"HostedZoneId=$(export_value endofszn-dns-HostedZoneId)"}
      ;;
    commerce-service)
      domain="$(platform_domain)"
      local ses=() stripe=() search=()
      while IFS= read -r line; do [ -n "$line" ] && ses+=("$line"); done < <(ses_params)
      while IFS= read -r line; do [ -n "$line" ] && stripe+=("$line"); done < <(stripe_params)
      while IFS= read -r line; do [ -n "$line" ] && search+=("$line"); done < <(web_search_params)
      ensure_image commerce-service commerce
      deploy commerce-service "ImageTag=$(service_tag commerce)" "$domain" \
        "ServerDesiredCount=${COMMERCE_SERVER_DESIRED_COUNT:-$SERVICE_COUNT}" \
        "WorkerDesiredCount=${COMMERCE_WORKER_DESIRED_COUNT:-1}" \
        ${ses[@]+"${ses[@]}"} ${stripe[@]+"${stripe[@]}"} ${search[@]+"${search[@]}"}
      sync_merchant_tools
      ;;
    skills-service)
      ensure_image skills-service skills
      deploy skills-service "ImageTag=$(service_tag skills)" "DesiredCount=${SKILLS_DESIRED_COUNT:-1}"
      ;;
    workspace-service)
      # The computers run on the environment's E2B machine (sandboxes stack); build their template first with
      # yarn aws:sandbox <env> computer-template.
      ensure_image workspace-service workspace
      deploy workspace-service "ImageTag=$(service_tag workspace)" "$(platform_domain)" "DesiredCount=${WORKSPACE_DESIRED_COUNT:-1}"
      ;;
    studio-service)
      domain="$(platform_domain)"
      ensure_image studio-service studio
      local running
      running=""
      ! stack_ready studio-service || running="$(stack_param studio-service ImageTag)"
      stack_ready studio-service || deploy studio-service "ImageTag=$(service_tag studio)" "$domain" DesiredCount=0 WorkerDesiredCount=0
      migrate_if_changed studio "$running"
      deploy studio-service "ImageTag=$(service_tag studio)" "$domain" \
        "DesiredCount=${STUDIO_DESIRED_COUNT:-$SERVICE_COUNT}" "WorkerDesiredCount=${STUDIO_WORKER_DESIRED_COUNT:-1}" \
        ${STUDIO_SANDBOXES:+"Workspaces=$STUDIO_SANDBOXES"}
      # STUDIO_SANDBOXES=e2b|agentcore switches where design sandboxes run; unset keeps the stack's choice.
      ;;
    agent-gateway)
      deploy agent-gateway "GatewayApiKey=$(gateway_api_key)"
      ;;
    agentcore)
      require_bedrock_export
      ensure_image agentcore agent
      deploy agentcore "ImageTag=$(service_tag agent)" ${BEDROCK_MODEL_ID:+"BedrockModelId=$BEDROCK_MODEL_ID"}
      ;;
    sandboxes)
      # Keep the machine as it is (started or stopped) unless SANDBOX_HOSTS says otherwise.
      local hosts="${SANDBOX_HOSTS:-}"
      if [ -z "$hosts" ]; then
        hosts="$(aws cloudformation describe-stacks --region "$REGION" --stack-name "$(stack_name sandboxes)" \
          --query "Stacks[0].Parameters[?ParameterKey=='HostCount'].ParameterValue | [0]" --output text 2>/dev/null || true)"
        case "$hosts" in 0 | 1) ;; *) hosts=1 ;; esac
      fi
      deploy sandboxes "HostCount=$hosts" "$(platform_domain)" ${SANDBOX_INSTANCE_TYPE:+"InstanceType=$SANDBOX_INSTANCE_TYPE"}
      echo "E2B api: $(out sandboxes ApiUrl), sandboxes at <port>-<id>.$(out sandboxes SandboxDomain) (inside the VPC); team key in secret $(out sandboxes ApiKeySecretArn)" >&2
      ;;
    api-service)
      domain="$(platform_domain)"
      ensure_image api-service api
      local running
      running=""
      ! stack_ready api-service || running="$(stack_param api-service ImageTag)"
      stack_ready api-service || deploy api-service "ImageTag=$(service_tag api)" "$domain" DesiredCount=0
      migrate_if_changed api "$running"
      deploy api-service "ImageTag=$(service_tag api)" "$domain" "DesiredCount=${API_DESIRED_COUNT:-$SERVICE_COUNT}"
      ;;
  esac
}

for stack in "${SELECTED[@]}"; do
  run_stack "$stack"
done

# The checkpoint: which commit this environment runs, when and by whom (images are tagged with the commits they were built from).
# A deploy of optional stacks alone (sandboxes) is not a deploy of the environment's code, so it records nothing.
recorded=()
for stack in "${SELECTED[@]}"; do is_foundation "$stack" || is_optional "$stack" || recorded+=("$stack"); done
if [ "${#recorded[@]}" -gt 0 ]; then
  aws ssm put-parameter --region "$REGION" --name "/endofszn/$ENV/deployed-commit" --type String --overwrite \
    --value "$(git -C "$ROOT" rev-parse HEAD) $(date -u +%Y-%m-%dT%H:%M:%SZ) ${GITHUB_ACTOR:-$(whoami)} stacks=${SELECTED[*]}" >/dev/null
fi

SITE_URL="$(out edge SiteUrl)"
echo "done${SITE_URL:+. site: $SITE_URL}"
