#!/usr/bin/env bash
# Brings a whole environment up from nothing (or updates it): every environment stack in order, the
# api and studio migrations, the web bucket, then a smoke test. The worker resyncs every store's edge
# routing as it starts, so published sites come back by themselves.
#   yarn aws:up <env>                          a new, empty database (or the existing one)
#   yarn aws:up <env> --from-snapshot latest   restore the newest snapshot of endofszn-db-<env>
#   yarn aws:up <env> --from-snapshot <id>     restore that snapshot
# The foundation (bedrock, dns, registry) must exist; it is shared and never torn down.
set -euo pipefail
. "$(dirname "$0")/lib.sh"

init_env "${1:?usage: up.sh <env> [--from-snapshot <id|latest>]}"
shift
SNAPSHOT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --from-snapshot) SNAPSHOT="${2:?--from-snapshot needs a snapshot id or latest}"; shift 2 ;;
    *) echo "up.sh: unknown option $1" >&2; exit 1 ;;
  esac
done

for stack in bedrock dns registry; do
  if ! stack_exists "$stack"; then
    echo "up.sh: the foundation stack $(stack_name "$stack") is missing; deploy it first: scripts/infra/deploy.sh $ENV $stack" >&2
    exit 1
  fi
done

if [ "$SNAPSHOT" = latest ]; then
  SNAPSHOT="$(aws rds describe-db-snapshots --region "$REGION" --db-instance-identifier "endofszn-db-$ENV" \
    --snapshot-type manual --query 'sort_by(DBSnapshots[?Status==`available`], &SnapshotCreateTime)[-1].DBSnapshotIdentifier' \
    --output text 2>/dev/null || true)"
  if [ -z "$SNAPSHOT" ] || [ "$SNAPSHOT" = None ]; then
    echo "up.sh: no snapshot of endofszn-db-$ENV found" >&2
    exit 1
  fi
fi
if [ -n "$SNAPSHOT" ] && stack_exists database; then
  echo "up.sh: endofszn-database-$ENV already exists; take the environment down before restoring a snapshot" >&2
  exit 1
fi
[ -z "$SNAPSHOT" ] || echo "==> restoring the database from $SNAPSHOT" >&2

started=$(date +%s)
DB_SNAPSHOT="$SNAPSHOT" "$INFRA_DIR/deploy.sh" "$ENV"
"$INFRA_DIR/deploy-web.sh" "$ENV"
"$INFRA_DIR/smoke.sh" "$ENV"
echo "==> $ENV up in $(( ($(date +%s) - started) / 60 )) min, at commit $(image_tag)" >&2
