#!/usr/bin/env bash
set -euo pipefail
export CD_NEWAPI_DB="${CD_NEWAPI_DB:-/opt/cachedeep/new-api/data/one-api.db}"
export CD_UPSTREAM_CHANNELS_STATUS="${CD_UPSTREAM_CHANNELS_STATUS:-/opt/cachedeep/config/upstream-channels-status.json}"
exec /usr/bin/python3 /opt/cachedeep/scripts/od-channels-status.py
