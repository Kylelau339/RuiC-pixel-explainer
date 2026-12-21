#!/usr/bin/env bash
# API-266 — write New API channel model_mapping so OpenDesign receives 1214 ids.
# Default is dry-run. Never prints keys. Does not restart New API unless --apply
# and CD_OD_MAPPING_RESTART=1.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
DB="${CD_NEWAPI_DB:-/opt/cachedeep/new-api/data/one-api.db}"
APPLY=0
for arg in "$@"; do
  case "$arg" in
    --apply) APPLY=1 ;;
    --dry-run) APPLY=0 ;;
    -h|--help)
      echo "Usage: $0 [--dry-run|--apply]"
      echo "Env: CD_NEWAPI_DB  CD_OD_ECO_UPSTREAM_MODEL=deepseek-v4.1-flash-eco|deepseek-v4.1-flash-eco-1214"
      echo "Default eco target stays deepseek-v4.1-flash-eco until live channel id is confirmed."
      exit 0
      ;;
    *)
      echo "Unknown arg: $arg" >&2
      exit 2
      ;;
  esac
done

MAPPING="$(python3 "$ROOT/od-upstream-models.py" --print-mapping)"
FLASH="$(python3 "$ROOT/od-upstream-models.py" --print-flash)"
ECO="$(python3 "$ROOT/od-upstream-models.py" --print-eco)"

echo "flash_upstream=$FLASH"
echo "eco_upstream=$ECO"
echo "model_mapping=$MAPPING"
echo "note: eco id is configurable; price table still lists both eco and eco-1214"

if [[ ! -f "$DB" ]]; then
  echo "DB missing: $DB (dry-run mapping only)"
  if [[ "$APPLY" == "1" ]]; then
    exit 1
  fi
  exit 0
fi

python3 - "$DB" "$MAPPING" "$APPLY" <<'PY'
import json, sqlite3, sys

db, mapping, apply = sys.argv[1], sys.argv[2], sys.argv[3] == "1"
json.loads(mapping)
con = sqlite3.connect(db)
cur = con.cursor()
rows = list(cur.execute(
    "SELECT id, name, status, models, model_mapping FROM channels ORDER BY id"
))
print(f"channels={len(rows)}")
for cid, name, status, models, current in rows:
    current = current or ""
    print(f"ch{cid} status={status} name={name!r} models={models!r} mapping_len={len(current)}")
    if apply and current != mapping:
        cur.execute("UPDATE channels SET model_mapping=? WHERE id=?", (mapping, cid))
        print(f"ch{cid} mapping_updated")
    elif apply:
        print(f"ch{cid} mapping_unchanged")
if apply:
    con.commit()
    print("applied")
else:
    print("dry-run (pass --apply to write)")
con.close()
PY

if [[ "$APPLY" == "1" && "${CD_OD_MAPPING_RESTART:-0}" == "1" ]]; then
  echo "Restarting New API to refresh channel cache…"
  docker restart new-api >/dev/null
fi
