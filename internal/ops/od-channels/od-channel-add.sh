#!/usr/bin/env bash
# API-153 — clone New API channel 1 into channel N using a vault env file.
# Never invents keys. Never prints key values.
set -euo pipefail

SLOT="${1:-}"
if [[ -z "$SLOT" || ! "$SLOT" =~ ^[0-9]+$ || "$SLOT" -lt 2 ]]; then
  echo "Usage: $0 <slot>=2+" >&2
  echo "Reads /opt/cachedeep/secrets/od-inference-<slot>.env (OD_INFERENCE_KEY=…)" >&2
  exit 2
fi

DB="${CD_NEWAPI_DB:-/opt/cachedeep/new-api/data/one-api.db}"
SECRET="/opt/cachedeep/secrets/od-inference-${SLOT}.env"
BACKUP_DIR="/opt/cachedeep/backups/api153-od-multi-$(date -u +%Y%m%dT%H%M%SZ)"
TEMPLATE_ID="${CD_OD_TEMPLATE_CHANNEL_ID:-1}"

if [[ ! -f "$DB" ]]; then
  echo "DB missing: $DB" >&2
  exit 1
fi
if [[ ! -f "$SECRET" ]]; then
  echo "Secret file missing: $SECRET" >&2
  echo "Create it (chmod 600) with OD_INFERENCE_KEY=… — do not paste into chat." >&2
  exit 1
fi
if [[ "$(stat -c %a "$SECRET" 2>/dev/null || echo 777)" != "600" ]]; then
  echo "Refusing: $SECRET must be chmod 600" >&2
  exit 1
fi

# Parse KEY=value without bash `source` (allows unquoted spaces in OD_CHANNEL_NAME).
# Never prints values.
eval "$(
  SLOT="$SLOT" SECRET="$SECRET" python3 <<'PY'
import os, shlex, sys
path = os.environ["SECRET"]
slot = os.environ["SLOT"]
allowed = {
    "OD_INFERENCE_KEY",
    "OD_CHANNEL_NAME",
    "OD_PRIORITY",
    "OD_WEIGHT",
    "OD_TAG",
    "OD_GROUP",
}
vals = {}
for raw in open(path, encoding="utf-8"):
    line = raw.strip()
    if not line or line.startswith("#") or "=" not in line:
        continue
    k, v = line.split("=", 1)
    k = k.strip()
    if k not in allowed:
        continue
    v = v.strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
        v = v[1:-1]
    vals[k] = v
key = vals.get("OD_INFERENCE_KEY", "")
if not key:
    print("echo 'OD_INFERENCE_KEY empty' >&2; exit 1")
    sys.exit(0)
if len(key) < 20:
    print(f"echo 'OD_INFERENCE_KEY looks too short (len={len(key)})' >&2; exit 1")
    sys.exit(0)
name = vals.get("OD_CHANNEL_NAME") or f"OD Go Plus #{slot}"
priority = vals.get("OD_PRIORITY") or "0"
weight = vals.get("OD_WEIGHT") or "0"
tag = vals.get("OD_TAG") or f"od-plus-{slot}"
group = vals.get("OD_GROUP") or "default"
print(f"KEY={shlex.quote(key)}")
print(f"NAME={shlex.quote(name)}")
print(f"PRIORITY={shlex.quote(priority)}")
print(f"WEIGHT={shlex.quote(weight)}")
print(f"TAG={shlex.quote(tag)}")
print(f"GROUP_NAME={shlex.quote(group)}")
PY
)"

TEMPLATE_COUNT=$(sqlite3 "$DB" "SELECT COUNT(*) FROM channels WHERE id=$TEMPLATE_ID;")
if [[ "$TEMPLATE_COUNT" != "1" ]]; then
  echo "Template channel id=$TEMPLATE_ID not found" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
cp -a "$DB" "$BACKUP_DIR/one-api.db"
# wal/shm if present
cp -a "${DB}-wal" "$BACKUP_DIR/" 2>/dev/null || true
cp -a "${DB}-shm" "$BACKUP_DIR/" 2>/dev/null || true
echo "Backup: $BACKUP_DIR"

# Insert via Python so key never lands in process argv / shell history snippets
export CD_OD_ADD_DB="$DB"
export CD_OD_ADD_TEMPLATE_ID="$TEMPLATE_ID"
export CD_OD_ADD_NAME="$NAME"
export CD_OD_ADD_PRIORITY="$PRIORITY"
export CD_OD_ADD_WEIGHT="$WEIGHT"
export CD_OD_ADD_TAG="$TAG"
export CD_OD_ADD_GROUP="$GROUP_NAME"
export CD_OD_ADD_KEY="$KEY"

python3 <<'PY'
import os, sqlite3, time, json, sys

db_path = os.environ["CD_OD_ADD_DB"]
tid = int(os.environ["CD_OD_ADD_TEMPLATE_ID"])
key = os.environ["CD_OD_ADD_KEY"]
name = os.environ["CD_OD_ADD_NAME"]
priority = int(os.environ["CD_OD_ADD_PRIORITY"])
weight = int(os.environ["CD_OD_ADD_WEIGHT"])
tag = os.environ["CD_OD_ADD_TAG"]
group = os.environ["CD_OD_ADD_GROUP"]

conn = sqlite3.connect(db_path, timeout=30)
conn.row_factory = sqlite3.Row
cur = conn.cursor()

existing = cur.execute(
    "SELECT id FROM channels WHERE IFNULL(tag,'') = ? LIMIT 1", (tag,)
).fetchone()
if existing:
    print(f"Channel with tag={tag} already exists (id={existing['id']}). Abort.", file=sys.stderr)
    sys.exit(1)

same = cur.execute("SELECT id FROM channels WHERE name = ? LIMIT 1", (name,)).fetchone()
if same:
    print(f"Channel named {name!r} already exists (id={same['id']}). Abort.", file=sys.stderr)
    sys.exit(1)

tpl = cur.execute("SELECT * FROM channels WHERE id=?", (tid,)).fetchone()
if not tpl:
    print("template missing", file=sys.stderr)
    sys.exit(1)
tpl = dict(tpl)

now = int(time.time())
channel_info = {
    "is_multi_key": False,
    "multi_key_size": 0,
    "multi_key_status_list": None,
    "multi_key_polling_index": 0,
    "multi_key_mode": "",
}

cols = [
    "type", "key", "open_ai_organization", "test_model", "status", "name",
    "weight", "created_time", "test_time", "response_time", "base_url", "other",
    "balance", "balance_updated_time", "models", "group", "used_quota",
    "model_mapping", "status_code_mapping", "priority", "auto_ban", "other_info",
    "tag", "setting", "param_override", "header_override", "remark",
    "channel_info", "settings",
]

row = {
    "type": tpl["type"],
    "key": key,
    "open_ai_organization": tpl.get("open_ai_organization"),
    "test_model": tpl.get("test_model"),
    "status": 1,
    "name": name,
    "weight": weight,
    "created_time": now,
    "test_time": 0,
    "response_time": 0,
    "base_url": tpl.get("base_url") or "",
    "other": tpl.get("other"),
    "balance": 0.0,
    "balance_updated_time": 0,
    "models": tpl["models"],
    "group": group,
    "used_quota": 0,
    "model_mapping": tpl.get("model_mapping"),
    "status_code_mapping": tpl.get("status_code_mapping") or "",
    "priority": priority,
    "auto_ban": tpl.get("auto_ban") if tpl.get("auto_ban") is not None else 1,
    "other_info": "",
    "tag": tag,
    "setting": tpl.get("setting"),
    "param_override": tpl.get("param_override"),
    "header_override": tpl.get("header_override"),
    "remark": f"api153 clone of channel {tid}",
    "channel_info": json.dumps(channel_info, separators=(",", ":")),
    "settings": tpl.get("settings"),
}

placeholders = ",".join(["?"] * len(cols))
col_sql = ",".join(f'"{c}"' if c == "group" else c for c in cols)
cur.execute(
    f"INSERT INTO channels ({col_sql}) VALUES ({placeholders})",
    [row[c] for c in cols],
)
new_id = cur.lastrowid

# abilities: mirror template channel's model list
models = [m.strip() for m in str(tpl["models"] or "").split(",") if m.strip()]
groups = list(dict.fromkeys(g.strip() for g in group.split(",") if g.strip())) or ["default"]
for g in groups:
    for model in models:
        cur.execute(
            'INSERT OR REPLACE INTO abilities ("group", model, channel_id, enabled, priority, weight, tag) VALUES (?,?,?,?,?,?,?)',
            (g, model, new_id, 1, priority, weight, tag),
        )

conn.commit()
print(f"OK channel_id={new_id} name={name!r} tag={tag} models={len(models)} key_len={len(key)}")
conn.close()
PY

# scrub env for remainder of script
unset CD_OD_ADD_KEY OD_INFERENCE_KEY KEY
unset CD_OD_ADD_DB CD_OD_ADD_TEMPLATE_ID CD_OD_ADD_NAME CD_OD_ADD_PRIORITY
unset CD_OD_ADD_WEIGHT CD_OD_ADD_TAG CD_OD_ADD_GROUP

KIMI_PY="$(dirname "$0")/enable-kimi-model.py"
if [[ -f "$KIMI_PY" ]]; then
  KIMI_CHANGED="$(python3 "$KIMI_PY" --sync --db "$DB")"
  if [[ -n "$KIMI_CHANGED" ]]; then
    echo "kimi clone synced: channel_id=$KIMI_CHANGED" >&2
  fi
fi

echo
echo "Restart New API to refresh channel cache…"
if docker restart new-api >/dev/null; then
  sleep 3
  docker inspect new-api --format 'new-api={{.State.Health.Status}}' 2>/dev/null || true
fi

echo
/opt/cachedeep/scripts/od-channel-status.sh 2>/dev/null || true
echo
echo "Done. Smoke: send chat via api.cachedeep.com; then disable channel 1 in New API UI to verify failover."
