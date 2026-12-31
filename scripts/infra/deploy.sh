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

# Polls a stack until its resources have finished changing. The cleanup phase (CloudFormation deleting what the update
# replaced) isn't waited for: it carries on by itself, and once AWS held a deleted resource's network interfaces for
# an hour, which used to fail whole deploys that had already worked.
await_stack() {
  local name="$1" status
  while true; do
    status="$(aws cloudformation describe-stacks --region "$REGION" --stack-name "$name" \
      --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo GONE)"
    case "$status" in
      CREATE_COMPLETE | UPDATE_COMPLETE | UPDATE_COMPLETE_CLEANUP_IN_PROGRESS | IMPORT_COMPLETE) return 0 ;;
      *ROLLBACK* | *FAILED | GONE | DELETE_COMPLETE)
        echo "$name: $status" >&2
        aws cloudformation describe-stack-events --region "$REGION" --stack-name "$name" --max-items 40 \
          --query "StackEvents[?contains(ResourceStatus, 'FAILED')].[LogicalResourceId, ResourceStatusReason]" \
          --output text 2>/dev/null | head -8 >&2 || true
        return 1
        ;;
    esac
    sleep 10
  done
}

# Deploys a stack through a change set. Like `aws cloudformation deploy`: parameters left out keep the stack's
# current values, and a change set with no changes is a no-op. Unlike it: it returns once the stack's resources are
# done, without waiting for the cleanup phase.
deploy() {
  local stack="$1"
  shift
  local name status type params pair key template="$TEMPLATES/$stack.yaml" changeset reason
  name="$(stack_name "$stack")"
  status="$(aws cloudformation describe-stacks --region "$REGION" --stack-name "$name" \
    --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo NONE)"
  # A first create that rolled back leaves a stack that owns nothing and can't be updated; clear it.
  if [ "$status" = ROLLBACK_COMPLETE ]; then
    echo "==> $name failed to create earlier; deleting it before trying again" >&2
    aws cloudformation delete-stack --region "$REGION" --stack-name "$name"
    aws cloudformation wait stack-delete-complete --region "$REGION" --stack-name "$name"
    status=NONE
  fi
  # Still busy from an earlier deploy (such as a long cleanup): it can't take a change until that ends.
  case "$status" in
    *_IN_PROGRESS)
      echo "==> $name is $status; waiting for it to finish before changing it" >&2
      until case "$(aws cloudformation describe-stacks --region "$REGION" --stack-name "$name" \
        --query 'Stacks[0].StackStatus' --output text)" in *_IN_PROGRESS) false ;; *) true ;; esac; do sleep 15; done
      ;;
  esac
  [ "$status" = NONE ] && type=CREATE || type=UPDATE

  # The parameters as JSON: those given, then (on an update) every other template parameter at its current value.
  if ! is_foundation "$stack"; then set -- "Environment=$ENV" "$@"; fi
  params='[]'
  for pair in "$@"; do
    params="$(jq -c --arg k "${pair%%=*}" --arg v "${pair#*=}" '. + [{ParameterKey: $k, ParameterValue: $v}]' <<<"$params")"
  done
  if [ "$type" = UPDATE ]; then
    local current
    current="$(aws cloudformation describe-stacks --region "$REGION" --stack-name "$name" \
      --query 'Stacks[0].Parameters[].ParameterKey' --output text 2>/dev/null || true)"
    for key in $(aws cloudformation get-template-summary --region "$REGION" --template-body "file://$template" \
      --query 'Parameters[].ParameterKey' --output text); do
      jq -e --arg k "$key" 'any(.[]; .ParameterKey == $k)' <<<"$params" >/dev/null && continue
      case " $current " in *[[:space:]]"$key"[[:space:]]*)
        params="$(jq -c --arg k "$key" '. + [{ParameterKey: $k, UsePreviousValue: true}]' <<<"$params")" ;;
      esac
    done
  fi
  local tags='[{"Key":"Project","Value":"endofszn"}]'
  is_foundation "$stack" || tags='[{"Key":"Project","Value":"endofszn"},{"Key":"Environment","Value":"'"$ENV"'"}]'

  echo "==> deploying $name" >&2
  changeset="deploy-$(date +%s)-$RANDOM"
  aws cloudformation create-change-set --region "$REGION" --stack-name "$name" --change-set-name "$changeset" \
    --change-set-type "$type" --template-body "file://$template" --capabilities CAPABILITY_NAMED_IAM \
    --parameters "$params" --tags "$tags" >/dev/null
  if ! aws cloudformation wait change-set-create-complete --region "$REGION" --stack-name "$name" \
    --change-set-name "$changeset" 2>/dev/null; then
    reason="$(aws cloudformation describe-change-set --region "$REGION" --stack-name "$name" \
      --change-set-name "$changeset" --query StatusReason --output text 2>/dev/null || true)"
    aws cloudformation delete-change-set --region "$REGION" --stack-name "$name" --change-set-name "$changeset" 2>/dev/null || true
    case "$reason" in
      *"didn't contain changes"* | *"No updates are to be performed"*)
        echo "    $name is up to date" >&2
        return 0
        ;;
    esac
    echo "$name: the change set failed: $reason" >&2
    return 1
  fi
  aws cloudformation execute-change-set --region "$REGION" --stack-name "$name" --change-set-name "$changeset"
  await_stack "$name"
  echo "    $name deployed" >&2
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
  # Cognito's codes go through the messaging service once its stack exists (its auth-email Lambda and key).
  local sender key
  sender="$(out messaging-service AuthEmailFunctionArn)"
  key="$(out messaging-service AuthEmailKeyArn)"
  if [ -n "$sender" ] && [ -n "$key" ]; then
    params+=("AuthEmailFunctionArn=$sender" "AuthEmailKeyArn=$key")
  else
    echo "    no messaging stack yet; Cognito keeps sending its own codes until identity deploys after messaging-service" >&2
  fi
  if aws secretsmanager describe-secret --region "$REGION" --secret-id "${GOOGLE_SECRET_NAME:-endofszn-google-oauth}" >/dev/null 2>&1; then
    params+=("EnableGoogle=true" "GoogleSecretName=${GOOGLE_SECRET_NAME:-endofszn-google-oauth}")
  else
    echo "    no ${GOOGLE_SECRET_NAME:-endofszn-google-oauth} secret yet; deploying without Google sign-in" >&2
    params+=("EnableGoogle=false")
  fi
  printf '%s\n' "${params[@]}"
}

mailgun_params() {
  local name="${MAILGUN_SECRET_NAME:-endofszn-$ENV-mailgun}" arn
  arn="$(aws secretsmanager describe-secret --region "$REGION" --secret-id "$name" --query ARN --output text 2>/dev/null || true)"
  if [ -z "$arn" ] || [ "$arn" = None ]; then
    echo "no $name secret (MAILGUN_SECRET_NAME): create it with MAILGUN_API_KEY and MAILGUN_WEBHOOK_SIGNING_KEY first" >&2
    return 1
  fi
  echo "MailgunSecretArn=$arn"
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

# AgentCore Gateway caches an MCP target's tool list; a deploy may have changed a service's tools (the shopper's
# GraphQL tools, the workspace's sandbox_run), so refresh that target. $1 is its agent-gateway output, $2 its name.
sync_gateway_tools() {
  local gateway target
  gateway="$(out agent-gateway GatewayId)"
  target="$(out agent-gateway "$1")"
  [ -n "$gateway" ] && [ -n "$target" ] || return 0
  echo "==> refreshing the gateway's $2 tools" >&2
  aws bedrock-agentcore-control synchronize-gateway-targets --region "$REGION" \
    --gateway-identifier "$gateway" --target-id-list "$target" > /dev/null ||
    echo "    the $2 tools couldn't be refreshed; run: aws bedrock-agentcore-control synchronize-gateway-targets --gateway-identifier $gateway --target-id-list $target" >&2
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

# Migrations run only when the service's migrations changed since the image it runs (images are tagged with the
# commit they were built from). $2 is that running image's tag (empty before a first create); $3 the migrations folder.
migrate_if_changed() {
  local service="$1" running="$2" folder="$3"
  if [ -n "$running" ] && [ "$running" = "$(service_tag "$service")" ]; then
    echo "==> $service runs $running already; no migrations to run" >&2
    return 0
  fi
  if [ -n "$running" ] && git -C "$ROOT" cat-file -e "$running^{commit}" 2>/dev/null &&
    git -C "$ROOT" diff --quiet "$running" HEAD -- "$folder"; then
    echo "==> $service: no new migrations since $running" >&2
    return 0
  fi
  "$INFRA_DIR/migrate.sh" "$ENV" "$service"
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
        ${edge_domain:+"HostedZoneId=$(export_value endofszn-dns-HostedZoneId)"} \
        ${HUMAN_CHECK_ORIGINS:+"HumanCheckOrigins=$HUMAN_CHECK_ORIGINS"}
      ;;
    commerce-service)
      domain="$(platform_domain)"
      local stripe=() search=()
      while IFS= read -r line; do [ -n "$line" ] && stripe+=("$line"); done < <(stripe_params)
      while IFS= read -r line; do [ -n "$line" ] && search+=("$line"); done < <(web_search_params)
      ensure_image commerce-service commerce
      # Migrations first, as their own task: the server and the worker then roll out at the same time. A first
      # create starts with no tasks, so there is a task definition to migrate with.
      local running=""
      ! stack_ready commerce-service || running="$(stack_param commerce-service ImageTag)"
      stack_ready commerce-service || deploy commerce-service "ImageTag=$(service_tag commerce)" "$domain" \
        ServerDesiredCount=0 WorkerDesiredCount=0 ${stripe[@]+"${stripe[@]}"} ${search[@]+"${search[@]}"}
      migrate_if_changed commerce "$running" apps/commerce/src/migrations
      deploy commerce-service "ImageTag=$(service_tag commerce)" "$domain" \
        "ServerDesiredCount=${COMMERCE_SERVER_DESIRED_COUNT:-$SERVICE_COUNT}" \
        "WorkerDesiredCount=${COMMERCE_WORKER_DESIRED_COUNT:-1}" \
        ${stripe[@]+"${stripe[@]}"} ${search[@]+"${search[@]}"}
      sync_gateway_tools ShopperTargetId shopper
      ;;
    messaging-service)
      domain="$(platform_domain)"
      local mailgun deliver running=""
      mailgun="$(mailgun_params)" || exit 1
      # Outside production: who real email may reach (the test mailboxes); everyone else gets Mailgun test mode.
      deliver="${MESSAGING_DELIVER_TO:-$(stack_param messaging-service DeliverTo)}"
      [ "$deliver" != None ] || deliver=
      ensure_image messaging-service messaging
      ensure_image messaging-service auth-email
      ! stack_ready messaging-service || running="$(stack_param messaging-service ImageTag)"
      stack_ready messaging-service || deploy messaging-service "ImageTag=$(service_tag messaging)" "AuthEmailImageTag=$(service_tag auth-email)" \
        "$domain" "$mailgun" "DeliverTo=$deliver" DesiredCount=0
      migrate_if_changed messaging "$running" apps/messaging/prisma/migrations
      deploy messaging-service "ImageTag=$(service_tag messaging)" "AuthEmailImageTag=$(service_tag auth-email)" \
        "$domain" "$mailgun" "DeliverTo=$deliver" "DesiredCount=${MESSAGING_DESIRED_COUNT:-1}"
      if [ "$(stack_param identity AuthEmailFunctionArn)" != "$(out messaging-service AuthEmailFunctionArn)" ]; then
        echo "    Cognito isn't using the messaging service's sender yet: deploy identity next (scripts/infra/deploy.sh $ENV identity)" >&2
      fi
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
      sync_gateway_tools WorkspaceTargetId workspace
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
      migrate_if_changed api "$running" apps/api/prisma/migrations
      deploy api-service "ImageTag=$(service_tag api)" "$domain" "DesiredCount=${API_DESIRED_COUNT:-$SERVICE_COUNT}"
      ;;
  esac
}

# What each stack needs from another (its imports, and the gateway's key secret from commerce). It only matters while
# that stack doesn't exist yet: an existing stack's exports can't change under its importers, so on an existing
# environment every stack deploys at once.
needs() {
  case "$1" in
    packages | database) echo network ;;
    edge) echo network storage ;;
    commerce-service) echo identity network database storage edge ;;
    messaging-service) echo identity network database edge ;;
    skills-service) echo commerce-service edge network ;;
    workspace-service) echo commerce-service database edge network packages storage ;;
    agent-gateway) echo edge commerce-service ;;
    agentcore) echo agent-gateway edge ;;
    api-service) echo agent-gateway agentcore commerce-service database edge identity network ;;
  esac
}

RUN_DIR="$(mktemp -d)"
trap 'rm -rf "$RUN_DIR"' EXIT
# Stacks that exist before this deploy never hold anything up.
for stack in "${SELECTED[@]}"; do stack_ready "$stack" && touch "$RUN_DIR/$stack.ok"; done
# shellcheck disable=SC2329
blocked() {
  local dep
  for dep in $(needs "$1"); do
    case " ${SELECTED[*]} " in *" $dep "*) ;; *) continue ;; esac
    [ -e "$RUN_DIR/$dep.ok" ] || [ -e "$RUN_DIR/$dep.done" ] || { [ -e "$RUN_DIR/$dep.failed" ] && return 2; return 0; }
  done
  return 1
}

pending=("${SELECTED[@]}") running=() failed=()
while [ "${#pending[@]}" -gt 0 ] || [ "${#running[@]}" -gt 0 ]; do
  next=()
  for stack in ${pending[@]+"${pending[@]}"}; do
    set +e; blocked "$stack"; state=$?; set -e
    if [ "$state" = 1 ]; then
      # Each stack in the background, its lines marked with its name.
      ( set -o pipefail; if run_stack "$stack" 2>&1 | awk -v p="[$stack] " '{ print p $0; fflush() }'; then
          touch "$RUN_DIR/$stack.done"; else touch "$RUN_DIR/$stack.failed"; fi ) &
      running+=("$stack")
    elif [ "$state" = 2 ]; then
      echo "[$stack] skipped: a stack it needs failed" >&2
      touch "$RUN_DIR/$stack.failed"
      failed+=("$stack")
    else
      next+=("$stack")
    fi
  done
  pending=(${next[@]+"${next[@]}"})
  still=()
  for stack in ${running[@]+"${running[@]}"}; do
    if [ -e "$RUN_DIR/$stack.done" ]; then :
    elif [ -e "$RUN_DIR/$stack.failed" ]; then failed+=("$stack")
    else still+=("$stack"); fi
  done
  running=(${still[@]+"${still[@]}"})
  if [ "${#pending[@]}" -gt 0 ] || [ "${#running[@]}" -gt 0 ]; then sleep 3; fi
done
wait
if [ "${#failed[@]}" -gt 0 ]; then
  echo "deploy failed: ${failed[*]}" >&2
  exit 1
fi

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
