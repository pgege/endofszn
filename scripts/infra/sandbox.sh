#!/usr/bin/env bash
# Reach an environment's E2B machine from this computer.
#   yarn aws:sandbox <env> start   start the machine (about 5 minutes to healthy)
#   yarn aws:sandbox <env> stop    stop it; the data volume, load balancer and key stay
#   yarn aws:sandbox <env> status
#   yarn aws:sandbox <env> template  build the E2B template for templates/storefront's lockfile (through a temporary
#                                    tunnel; CI runs this after releasing a template)
#   yarn aws:sandbox <env> computer-template  build the agents' computer template (tools/workspace-computer) the
#                                    workspace service starts computers from (through a temporary tunnel)
#   yarn aws:sandbox <env> check   run apps/studio/scripts/e2b-check.mjs as a one-off task of the deployed studio
#                                  (its network, role and settings): makes a sandbox and checks commands, files and
#                                  what it can reach. The only check of the AWS path; a laptop tunnel reaches E2B
#                                  differently. Run it after any change to the sandboxes or studio-service stacks.
#   yarn aws:sandbox <env> tunnel  forward localhost:13000 (API) and :13002 (sandboxes) over SSM,
#                                  and write .env.sandbox.local (E2B_API_URL, E2B_SANDBOX_URL, E2B_API_KEY); also a
#                                  Cloudflare quick tunnel to local commerce, /shop-api only, for production checks
# The tunnel needs the Session Manager plugin (brew install --cask session-manager-plugin) and cloudflared (brew install cloudflared)
set -euo pipefail
source "$(dirname "$0")/lib.sh"
init_env "${1:?usage: sandbox.sh <env> start|stop|status|check|tunnel|template|computer-template}"
ACTION="${2:-status}"
STACK="endofszn-sandboxes-$ENV"

output() {
  aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}
GROUP="$(output HostGroupName)"

instance() {
  aws autoscaling describe-auto-scaling-groups --region "$REGION" --auto-scaling-group-names "$GROUP" \
    --query "AutoScalingGroups[0].Instances[?LifecycleState=='InService'].InstanceId | [0]" --output text
}

healthy() {
  local arn
  arn="$(aws elbv2 describe-target-groups --region "$REGION" \
    --load-balancer-arn "$(aws elbv2 describe-load-balancers --region "$REGION" \
      --query "LoadBalancers[?DNSName=='$(output LoadBalancerDns)'].LoadBalancerArn | [0]" --output text)" \
    --query "TargetGroups[?Port==\`3000\`].TargetGroupArn | [0]" --output text)"
  aws elbv2 describe-target-health --region "$REGION" --target-group-arn "$arn" \
    --query "TargetHealthDescriptions[?TargetHealth.State=='healthy'] | length(@)" --output text
}

case "$ACTION" in
  start)
    SANDBOX_HOSTS=1 "$INFRA_DIR/deploy.sh" "$ENV" sandboxes
    echo "starting; waiting for the API to be healthy (about 5 minutes)"
    for _ in $(seq 1 90); do
      [ "$(healthy)" = 1 ] && { echo "healthy: $(instance)"; exit 0; }
      sleep 10
    done
    echo "not healthy after 15 minutes; check the instance's console output" >&2
    exit 1
    ;;
  stop)
    SANDBOX_HOSTS=0 "$INFRA_DIR/deploy.sh" "$ENV" sandboxes
    echo "stopping; the data volume, load balancer and key are kept"
    ;;
  status)
    id="$(instance)"
    if [ "$id" = None ]; then echo "stopped"; else echo "running: $id, healthy targets: $(healthy)"; fi
    ;;
  check)
    [ "$(instance)" != None ] || { echo "the machine is stopped; run: yarn aws:sandbox $ENV start" >&2; exit 1; }
    cluster="$(export_value "endofszn-$ENV-cluster-name")"
    subnets="$(export_value "endofszn-$ENV-private-subnet-1"),$(export_value "endofszn-$ENV-private-subnet-2")"
    group="$(export_value "endofszn-$ENV-ecs-sg-id")"
    # The studio service's current task definition: the same image, role, network and settings as the studio.
    definition="$(aws ecs describe-services --region "$REGION" --cluster "$cluster" --services "endofszn-studio-$ENV" \
      --query 'services[0].taskDefinition' --output text)"
    task="$(aws ecs run-task --region "$REGION" --cluster "$cluster" --launch-type FARGATE --task-definition "$definition" \
      --network-configuration "awsvpcConfiguration={subnets=[$subnets],securityGroups=[$group],assignPublicIp=DISABLED}" \
      --overrides '{"containerOverrides":[{"name":"studio","command":["node","scripts/e2b-check.mjs"]}]}' \
      --started-by e2b-check --query 'tasks[0].taskArn' --output text)"
    echo "checking sandboxes from inside $ENV ($definition)" >&2
    aws ecs wait tasks-stopped --region "$REGION" --cluster "$cluster" --tasks "$task"
    code="$(aws ecs describe-tasks --region "$REGION" --cluster "$cluster" --tasks "$task" \
      --query "tasks[0].containers[?name=='studio'].exitCode | [0]" --output text)"
    options="$(aws ecs describe-task-definition --region "$REGION" --task-definition "$definition" \
      --query "taskDefinition.containerDefinitions[?name=='studio'].logConfiguration.options | [0]" --output json)"
    log_group="$(printf '%s' "$options" | jq -r '."awslogs-group"')" prefix="$(printf '%s' "$options" | jq -r '."awslogs-stream-prefix"')"
    aws logs get-log-events --region "$REGION" --log-group-name "$log_group" --log-stream-name "$prefix/studio/${task##*/}" \
      --query 'events[].message' --output text | tr '\t' '\n'
    [ "$code" = 0 ] || { echo "sandbox check failed (exit $code)" >&2; exit 1; }
    ;;
  tunnel)
    command -v session-manager-plugin >/dev/null || {
      echo "install the Session Manager plugin first: brew install --cask session-manager-plugin" >&2
      exit 1
    }
    id="$(instance)"
    [ "$id" != None ] || { echo "the machine is stopped; run: yarn aws:sandbox $ENV start" >&2; exit 1; }
    # Straight to E2B's ports on the machine: the session already runs there, and a network load balancer
    # drops traffic that a target sends back to itself.
    key="$(aws secretsmanager get-secret-value --region "$REGION" --secret-id "$(output ApiKeySecretArn)" \
      --query SecretString --output text | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).apiKey))')"
    umask 077
    # Local ports clear of the dev stack (the api is on 3000); SANDBOX_API_PORT / SANDBOX_PROXY_PORT override.
    api_port="${SANDBOX_API_PORT:-13000}" proxy_port="${SANDBOX_PROXY_PORT:-13002}"
    for port in "$api_port" "$proxy_port"; do
      if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
        echo "port $port is in use (another tunnel? check: lsof -iTCP:$port -sTCP:LISTEN)" >&2
        exit 1
      fi
    done
    # The environment's CodeArtifact, the only registry its sandboxes can reach (the studio reads these with
    # STUDIO_WORKSPACES=e2b).
    pkg() {
      aws cloudformation describe-stacks --region "$REGION" --stack-name "endofszn-packages-$ENV" \
        --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
    }
    registry="$(pkg CodeArtifactNpmUrl)"
    # A design's production check pre-renders with the store's data, from this laptop's Shop API: a Cloudflare quick
    # tunnel to a proxy that forwards only /shop-api (never the Admin API) to local commerce, and the studio's
    # /_studio/sandbox/ route, which the `studio` program inside sandboxes calls.
    # SANDBOX_LOCAL=0 (CI, template builds) skips the way back to this computer.
    local_tunnel="${SANDBOX_LOCAL:-1}"
    trap 'for j in $(jobs -p); do pkill -P $j; kill $j; done 2>/dev/null' INT TERM EXIT
    codeartifact_domain="$(pkg CodeArtifactDomain)"
    account="$(aws sts get-caller-identity --query Account --output text)"
    registry_host="$(printf '%s' "$registry" | sed -E 's#^https?://([^/]+).*#\1#')"
    shop_url=""
    # The settings the studio reads (STUDIO_WORKSPACES=e2b). Written whole, then moved into place, so a reader
    # never sees half a file; the studio takes in a rewrite without restarting.
    write_env() {
      {
        printf 'E2B_API_URL=http://localhost:%s\nE2B_SANDBOX_URL=http://localhost:%s\nE2B_API_KEY=%s\n' "$api_port" "$proxy_port" "$key"
        printf 'STUDIO_NPM_REGISTRY=%s\nSTUDIO_CODEARTIFACT_DOMAIN=%s\nSTUDIO_CODEARTIFACT_OWNER=%s\n' "$registry" "$codeartifact_domain" "$account"
        if [ -n "$shop_url" ]; then
          printf 'STUDIO_E2B_ALLOW_OUT=%s,%s\n' "$registry_host" "${shop_url#https://}"
          printf 'STUDIO_SANDBOX_COMMERCE_URL=%s\nSTUDIO_SANDBOX_URL=%s\n' "$shop_url" "$shop_url"
        else
          printf 'STUDIO_E2B_ALLOW_OUT=%s\n' "$registry_host"
        fi
      } > "$ROOT/.env.sandbox.local.tmp" && mv "$ROOT/.env.sandbox.local.tmp" "$ROOT/.env.sandbox.local"
    }
    # A Cloudflare quick tunnel to the proxy; sets shop_url and cf_pid.
    open_cloudflare() {
      cf_log="$(mktemp -t endofszn-cloudflared)"
      cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:$shop_port" >"$cf_log" 2>&1 &
      cf_pid=$!
      shop_url=""
      for _ in $(seq 1 60); do
        # The tunnel's own name (several words, like https://lot-tsunami-orange-least.trycloudflare.com), not
        # Cloudflare's API (https://api.trycloudflare.com), which its error messages mention.
        shop_url="$(grep -oE 'https://[a-z0-9]+(-[a-z0-9]+)+\.trycloudflare\.com' "$cf_log" | head -1 || true)"
        [ -n "$shop_url" ] && return 0
        sleep 1
      done
      return 1
    }
    if [ "$local_tunnel" = 1 ]; then
      command -v cloudflared >/dev/null || { echo "install cloudflared first: brew install cloudflared" >&2; exit 1; }
      shop_port="${SANDBOX_SHOP_PORT:-13101}"
      if lsof -nP -iTCP:"$shop_port" -sTCP:LISTEN >/dev/null 2>&1; then
        echo "port $shop_port is in use (another tunnel? check: lsof -iTCP:$shop_port -sTCP:LISTEN)" >&2
        exit 1
      fi
      node "$INFRA_DIR/shop-api-proxy.mjs" "$shop_port" "${COMMERCE_URL:-http://localhost:3101}" "${STUDIO_URL:-http://localhost:3105}" &
      open_cloudflare || { echo "the Cloudflare tunnel didn't start; see $cf_log" >&2; exit 1; }
      # Quick tunnels are temporary: Cloudflare can drop one (often when the laptop changes networks or sleeps).
      # Open a new one and rewrite the settings; the studio takes in the new address, and replaces sandboxes made
      # for the old one.
      (
        while sleep 15; do
          if kill -0 "$cf_pid" 2>/dev/null && ! tail -n 5 "$cf_log" | grep -q 'Tunnel not found'; then continue; fi
          kill "$cf_pid" 2>/dev/null
          if open_cloudflare; then
            write_env
            echo "the Cloudflare tunnel was dropped; now $shop_url" >&2
          fi
        done
      ) &
    fi
    write_env
    echo "wrote .env.sandbox.local; forwarding localhost:$api_port and :$proxy_port to $ENV's E2B${shop_url:+, and $shop_url to local commerce and the studio} (Ctrl-C to stop)"
    # Session Manager ends a session after 20 idle minutes (and on network blips), so each forward reconnects,
    # following the machine if it was replaced.
    forward() {
      while true; do
        aws ssm start-session --region "$REGION" --target "$id" \
          --document-name AWS-StartPortForwardingSession \
          --parameters "{\"portNumber\":[\"$1\"],\"localPortNumber\":[\"$2\"]}" >/dev/null 2>&1 || true
        sleep 2
        next="$(instance 2>/dev/null || true)"
        # A failed lookup (no network, the laptop asleep) keeps the machine we had and tries again.
        [ -z "$next" ] && { sleep 10; continue; }
        [ "$next" = None ] && { echo "the machine stopped; waiting for it" >&2; sleep 30; continue; }
        [ "$next" != "$id" ] && echo "now forwarding to $next" >&2
        id="$next"
      done
    }
    forward 3000 "$api_port" & forward 3002 "$proxy_port" &
    trap 'for j in $(jobs -p); do pkill -P $j; kill $j; done 2>/dev/null' INT TERM EXIT
    wait
    ;;
  template | computer-template)
    [ "$(instance)" != None ] || { echo "the machine is stopped; nothing to build on (yarn aws:sandbox $ENV start)" >&2; exit 0; }
    [ ! -e "$ROOT/.env.sandbox.local" ] || { echo "a tunnel's .env.sandbox.local exists; build with that tunnel running: node apps/studio/node_modules/@pgege/kaboo-studio/bin/e2b-template.mjs templates/storefront" >&2; exit 1; }
    SANDBOX_LOCAL=0 "$0" "$ENV" tunnel &
    tunnel=$!
    trap 'kill $tunnel 2>/dev/null; pkill -P $tunnel 2>/dev/null; rm -f "$ROOT/.env.sandbox.local"' EXIT
    for _ in $(seq 1 60); do
      [ -s "$ROOT/.env.sandbox.local" ] && curl -s -m 5 -o /dev/null "http://localhost:${SANDBOX_API_PORT:-13000}/health" && break
      sleep 2
    done
    if [ "$ACTION" = computer-template ]; then
      (set -a; . "$ROOT/.env.sandbox.local"; set +a; cd "$ROOT/apps/workspace" && node scripts/e2b-template.mjs)
    else
      (set -a; . "$ROOT/.env.sandbox.local"; set +a; STUDIO_REGISTRY_SCOPES="${STUDIO_REGISTRY_SCOPES:-@endofszn}" \
        node "$ROOT/apps/studio/node_modules/@pgege/kaboo-studio/bin/e2b-template.mjs" "$ROOT/templates/storefront")
    fi
    ;;
  *)
    echo "unknown action '$ACTION' (start, stop, status, check, tunnel, template, computer-template)" >&2
    exit 1
    ;;
esac
