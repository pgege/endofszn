#!/usr/bin/env bash
# Takes a whole environment down: every environment stack in reverse order. The database leaves a
# final snapshot (DeletionPolicy: Snapshot), so `yarn aws:up <env> --from-snapshot latest` brings the
# data back. Kept: the foundation (bedrock, dns, registry, ci-identity: zone, certificates, images), the
# environment's storage (store media, design files, published sites), and its Cognito pools (identity),
# so accounts survive; pass --with-identity to remove the pools too.
#   yarn aws:down <env> [--with-identity]
set -euo pipefail
. "$(dirname "$0")/lib.sh"

init_env "${1:?usage: down.sh <env> [--with-identity]}"
shift
WITH_IDENTITY=false
[ "${1:-}" = --with-identity ] && WITH_IDENTITY=true

STACKS_DOWN=()
for stack in "${STACKS[@]}"; do
  is_foundation "$stack" && continue
  [ "$stack" = identity ] && [ "$WITH_IDENTITY" = false ] && continue
  [ "$stack" = storage ] && continue
  STACKS_DOWN+=("$stack")
done
echo "Kept: the foundation (bedrock, dns, registry, ci-identity), endofszn-storage-$ENV (files)$([ "$WITH_IDENTITY" = false ] && echo " and endofszn-identity-$ENV (accounts)")." >&2
echo "The database is snapshotted before it is deleted." >&2
exec "$INFRA_DIR/destroy.sh" "$ENV" "${STACKS_DOWN[@]}"
