#!/usr/bin/env bash
# API-153 — report New API OD channel count (never prints keys).
set -euo pipefail
DB="${CD_NEWAPI_DB:-/opt/cachedeep/new-api/data/one-api.db}"
if [[ ! -f "$DB" ]]; then
  echo "DB missing: $DB" >&2
  exit 1
fi

sqlite3 "$DB" <<'SQL'
.headers on
.mode column
SELECT id, type, name, status, weight, priority, "group",
       models,
       LENGTH(key) AS key_len,
       CASE WHEN key IS NULL OR key = '' THEN 'empty'
            ELSE printf('%s…', substr(key, 1, 3)) END AS key_fp,
       CASE WHEN base_url IS NULL OR base_url = '' THEN '(default)'
            ELSE base_url END AS base_url,
       json_extract(channel_info, '$.is_multi_key') AS is_multi_key,
       json_extract(channel_info, '$.multi_key_size') AS multi_key_size,
       auto_ban, used_quota
FROM channels
ORDER BY id;
SQL

echo
echo "--- counts ---"
sqlite3 "$DB" "SELECT COUNT(*) AS channels, SUM(CASE WHEN status=1 THEN 1 ELSE 0 END) AS enabled FROM channels;"
sqlite3 "$DB" "SELECT COUNT(*) AS abilities FROM abilities;"

echo
echo "--- secret slots (names only) ---"
ls -la /opt/cachedeep/secrets/od-inference-*.env 2>/dev/null || echo "(no od-inference-*.env yet)"
ls -la /opt/cachedeep/secrets/od-inference-*.env.template 2>/dev/null || true

n=$(sqlite3 "$DB" "SELECT COUNT(*) FROM channels WHERE status=1 AND COALESCE(tag, '') NOT LIKE 'cd-kimi-%';")
if [[ "$n" -lt 2 ]]; then
  echo
  echo "STATUS: blocked on 2nd+ OD inference key (enabled_channels=$n)."
  echo "Kyle: put key in /opt/cachedeep/secrets/od-inference-2.env then run od-channel-add.sh 2"
else
  echo
  echo "STATUS: enabled_channels=$n — failover pool ready (tune priority/weight as needed)."
fi
