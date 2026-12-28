#!/usr/bin/env bash
# Runs bin/od-quota.js in a throwaway container with write access to the credential directory.
#   deploy/od-quota.sh login <profile> [--workspace <id>]
#   deploy/od-quota.sh list | workspace <profile> <id> | check <profile> | remove <profile>
set -euo pipefail
DIR="${CD_OD_QUOTA_HOST_DIR:-/opt/cachedeep/secrets/od-quota}"
IMAGE="${CD_OD_QUOTA_IMAGE:-cachedeep-admin-od-quota}"
cd "$(dirname "$0")/.."

if [ ! -d "$DIR" ]; then install -d -o 8795 -g 8795 -m 700 "$DIR"; fi
if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  docker build -f Dockerfile.od-quota -t "$IMAGE" .
fi
tty=()
if [ -t 0 ] && [ -t 1 ]; then tty=(-it); fi
exec docker run --rm "${tty[@]}" --user 8795:8795 --read-only --tmpfs /tmp:size=32m,mode=1777 \
  --cap-drop ALL --security-opt no-new-privileges:true --log-driver none \
  -e CD_OD_QUOTA_DIR=/run/od-quota -v "$DIR:/run/od-quota" \
  "$IMAGE" node --disable-warning=ExperimentalWarning bin/od-quota.js "$@"
