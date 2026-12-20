#!/usr/bin/env bash
# Reach an environment's E2B machine from this computer.
#   yarn aws:sandbox <env> start   start the machine (about 5 minutes to healthy)
#   yarn aws:sandbox <env> stop    stop it; the data volume, load balancer and key stay
#   yarn aws:sandbox <env> status
#   yarn aws:sandbox <env> tunnel  forward localhost:13000 (API) and :13002 (sandboxes) over SSM,
#                                  and write .env.sandbox.local (E2B_API_URL, E2B_SANDBOX_URL, E2B_API_KEY)
# The tunnel needs the Session Manager plugin: brew install --cask session-manager-plugin
set -euo pipefail
source "$(dirname "$0")/lib.sh"
init_env "${1:?usage: sandbox.sh <env> start|stop|status|tunnel}"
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
    {
      printf 'E2B_API_URL=http://localhost:%s\nE2B_SANDBOX_URL=http://localhost:%s\nE2B_API_KEY=%s\n' "$api_port" "$proxy_port" "$key"
      printf 'STUDIO_NPM_REGISTRY=%s\nSTUDIO_CODEARTIFACT_DOMAIN=%s\nSTUDIO_CODEARTIFACT_OWNER=%s\n' \
        "$registry" "$(pkg CodeArtifactDomain)" "$(aws sts get-caller-identity --query Account --output text)"
      printf 'STUDIO_E2B_ALLOW_OUT=%s\n' "$(printf '%s' "$registry" | sed -E 's#^https?://([^/]+).*#\1#')"
    } > "$ROOT/.env.sandbox.local"
    echo "wrote .env.sandbox.local; forwarding localhost:$api_port and :$proxy_port to $ENV's E2B (Ctrl-C to stop)"
    # Session Manager ends a session after 20 idle minutes (and on network blips), so each forward reconnects,
    # following the machine if it was replaced.
    forward() {
      while true; do
        aws ssm start-session --region "$REGION" --target "$id" \
          --document-name AWS-StartPortForwardingSession \
          --parameters "{\"portNumber\":[\"$1\"],\"localPortNumber\":[\"$2\"]}" >/dev/null 2>&1 || true
        sleep 2
        next="$(instance)"
        [ "$next" = None ] && { echo "the machine stopped; waiting for it" >&2; sleep 30; continue; }
        [ "$next" != "$id" ] && echo "now forwarding to $next" >&2
        id="$next"
      done
    }
    forward 3000 "$api_port" & forward 3002 "$proxy_port" &
    trap 'kill 0' INT TERM EXIT
    wait
    ;;
  *)
    echo "unknown action '$ACTION' (start, stop, status, tunnel)" >&2
    exit 1
    ;;
esac
