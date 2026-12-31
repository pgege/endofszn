#!/usr/bin/env bash
# Runs a service's database migrations on AWS as a one-off ECS task, from the service's own task
# definition (same image, secrets and network as the service), and waits for it.
#   scripts/infra/migrate.sh <env> api        prisma migrate deploy (schema app)
#   scripts/infra/migrate.sh <env> commerce   Vendure's migrations (dist/migrate.js), before the server and worker roll out
#   scripts/infra/migrate.sh <env> messaging  prisma migrate deploy (schema messaging)
# Outside dev, the database is snapshotted first (pre-<commit>), so a bad migration can be undone.
set -euo pipefail
. "$(dirname "$0")/lib.sh"

init_env "${1:?usage: migrate.sh <env> <api|commerce|messaging>}"
SERVICE="${2:?usage: migrate.sh <env> <api|commerce|messaging>}"

case "$SERVICE" in
  api) COMMAND='["npx","--no-install","prisma","migrate","deploy"]' FAMILY="endofszn-api-$ENV" CONTAINER=api ;;
  # The server's task definition: its create-database container runs first, as when the server starts.
  commerce) COMMAND='["node","dist/migrate.js"]' FAMILY="endofszn-commerce-server-$ENV" CONTAINER=commerce ;;
  messaging) COMMAND='["npx","--no-install","prisma","migrate","deploy","--config=prisma.config.ts"]' FAMILY="endofszn-messaging-$ENV" CONTAINER=messaging ;;
  *)
    echo "migrate.sh: service must be api, commerce or messaging (got '$SERVICE')" >&2
    exit 1
    ;;
esac


CLUSTER="$(export_value "endofszn-$ENV-cluster-name")"
SUBNETS="$(export_value "endofszn-$ENV-private-subnet-1"),$(export_value "endofszn-$ENV-private-subnet-2")"
SECURITY_GROUP="$(export_value "endofszn-$ENV-ecs-sg-id")"
IMAGE="$(aws ecr describe-repositories --region "$REGION" --repository-names "endofszn-$SERVICE" \
  --query 'repositories[0].repositoryUri' --output text):$(service_tag "$SERVICE")"
# Migrate with the commit being deployed, before the service moves to it (migrations stay compatible
# with the previous release): the service's task definition, re-registered with this commit's image.
DEFINITION_FILE="$(mktemp)"
trap 'rm -f "$DEFINITION_FILE"' EXIT
aws ecs describe-task-definition --region "$REGION" --task-definition "$FAMILY" --output json |
  jq --arg image "$IMAGE" --arg name "$CONTAINER" '.taskDefinition
    | .containerDefinitions |= map(if .name == $name then .image = $image | .user = "0" else . end)
    | del(.taskDefinitionArn, .revision, .status, .requiresAttributes, .compatibilities, .registeredAt, .registeredBy, .deregisteredAt)' \
  >"$DEFINITION_FILE"
TASK_DEFINITION="$(aws ecs register-task-definition --region "$REGION" --cli-input-json "file://$DEFINITION_FILE" \
  --query 'taskDefinition.taskDefinitionArn' --output text)"

if [ "$ENV" != dev ]; then
  SNAPSHOT="endofszn-db-$ENV-pre-$(image_tag)-$SERVICE-$(date -u +%Y%m%d%H%M)"
  echo "==> snapshotting endofszn-db-$ENV as $SNAPSHOT" >&2
  aws rds create-db-snapshot --region "$REGION" --db-instance-identifier "endofszn-db-$ENV" \
    --db-snapshot-identifier "$SNAPSHOT" --tags Key=Project,Value=endofszn >/dev/null
  aws rds wait db-snapshot-available --region "$REGION" --db-snapshot-identifier "$SNAPSHOT"
fi

echo "==> migrating $SERVICE in $ENV with $TASK_DEFINITION" >&2
TASK="$(aws ecs run-task --region "$REGION" --cluster "$CLUSTER" --launch-type FARGATE \
  --task-definition "$TASK_DEFINITION" \
  --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$SECURITY_GROUP],assignPublicIp=DISABLED}" \
  --overrides "{\"containerOverrides\":[{\"name\":\"$CONTAINER\",\"command\":$COMMAND}]}" \
  --started-by "migrate-$(image_tag)" \
  --query 'tasks[0].taskArn' --output text)"
aws ecs wait tasks-stopped --region "$REGION" --cluster "$CLUSTER" --tasks "$TASK"

EXIT_CODE="$(aws ecs describe-tasks --region "$REGION" --cluster "$CLUSTER" --tasks "$TASK" \
  --query "tasks[0].containers[?name=='$CONTAINER'].exitCode | [0]" --output text)"
# The task's own log: awslogs names the stream <prefix>/<container>/<task id>.
LOG_GROUP="$(jq -r --arg name "$CONTAINER" '.containerDefinitions[] | select(.name == $name) | .logConfiguration.options["awslogs-group"] // empty' "$DEFINITION_FILE")"
LOG_PREFIX="$(jq -r --arg name "$CONTAINER" '.containerDefinitions[] | select(.name == $name) | .logConfiguration.options["awslogs-stream-prefix"] // empty' "$DEFINITION_FILE")"
if [ -n "$LOG_GROUP" ] && [ -n "$LOG_PREFIX" ]; then
  aws logs get-log-events --region "$REGION" --log-group-name "$LOG_GROUP" \
    --log-stream-name "$LOG_PREFIX/$CONTAINER/${TASK##*/}" --limit 40 \
    --query 'events[].message' --output text 2>/dev/null | tr '\t' '\n' >&2 || true
fi

if [ "$EXIT_CODE" != 0 ]; then
  echo "migrate.sh: $SERVICE migration failed (exit $EXIT_CODE)${SNAPSHOT:+; the snapshot before it is $SNAPSHOT}" >&2
  exit 1
fi
echo "==> $SERVICE migrated" >&2
