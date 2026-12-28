#!/usr/bin/env bash
# API-153 — 一鍵加第 N 個 OD channel（寫 secret → add → failover priority → RetryTimes）
# 永不印出金鑰；勿把 key 貼進 chat／git。
set -euo pipefail

usage() {
  cat >&2 <<'EOF'
用法:
  od-channel-add-from-key.sh <N> ['<key>'] ['OD Go Plus #N']

  N≥2。金鑰可：參數 / stdin / 互動輸入（互動不回顯）。
  建議用互動或 stdin，避免 key 進 shell history。
  例:
    sudo od-channel-add-from-key.sh 5
    printf '%s' "$KEY" | sudo od-channel-add-from-key.sh 5
    sudo od-channel-add-from-key.sh 5 '<key>' 'OD Go Plus #5'   # 會警告 history

行為: 寫 od-inference-N.env(600) → od-channel-add.sh N →
      priority=健康主帳-1 → RetryTimes≥N-1 → 只印 id/status/priority
EOF
}

SLOT="${1:-}"
if [[ -z "$SLOT" || ! "$SLOT" =~ ^[0-9]+$ || "$SLOT" -lt 2 ]]; then
  usage
  exit 2
fi

KEY_ARG="${2:-}"
NAME_ARG="${3:-}"
SECRET_DIR="/opt/cachedeep/secrets"
SECRET="${SECRET_DIR}/od-inference-${SLOT}.env"
ADD_SH="${CD_OD_ADD_SH:-/opt/cachedeep/scripts/od-channel-add.sh}"
DB="${CD_NEWAPI_DB:-/opt/cachedeep/new-api/data/one-api.db}"
TAG="od-plus-${SLOT}"
DEFAULT_NAME="OD Go Plus #${SLOT}"
NAME="${NAME_ARG:-$DEFAULT_NAME}"

if [[ ! -f "$DB" ]]; then
  echo "DB 不存在: $DB" >&2
  exit 1
fi
if [[ ! -x "$ADD_SH" ]]; then
  echo "找不到可執行腳本: $ADD_SH" >&2
  exit 1
fi

# 已存在同 tag → 早退（避免覆寫）
EXISTING_ID="$(sqlite3 "$DB" "SELECT id FROM channels WHERE IFNULL(tag,'')='${TAG}' LIMIT 1;")"
if [[ -n "$EXISTING_ID" ]]; then
  echo "已有 tag=${TAG}（channel_id=${EXISTING_ID}）。中止，不覆寫。" >&2
  exit 1
fi

KEY=""
KEY_FROM="none"
if [[ -n "$KEY_ARG" ]]; then
  KEY="$KEY_ARG"
  KEY_FROM="argv"
  echo "警告: key 在 argv，可能進 shell history。下次請用互動／stdin。" >&2
elif [[ ! -t 0 ]]; then
  # stdin（pipe／redirect）；去掉尾端換行，勿 echo
  KEY="$(python3 -c 'import sys; d=sys.stdin.buffer.read(); sys.stdout.buffer.write(d.rstrip(b"\r\n"))')"
  KEY_FROM="stdin"
else
  echo "請貼上 OD inference key（輸入不回顯；Enter 結束）:" >&2
  echo "提示: 參數傳 key 會進 history；優先用本互動或 stdin。" >&2
  # -s 不回顯；IFS= 保留空白
  IFS= read -r -s KEY || true
  echo >&2
  KEY_FROM="prompt"
fi

# 清掉可能殘留的 argv 複本
unset KEY_ARG
set -- "$SLOT"

if [[ -z "$KEY" ]]; then
  echo "金鑰空白（來源=${KEY_FROM}）。中止。" >&2
  exit 1
fi
KEY_LEN="${#KEY}"
if [[ "$KEY_LEN" -lt 20 ]]; then
  echo "金鑰過短（len=${KEY_LEN}）。中止。" >&2
  unset KEY
  exit 1
fi

# 健康主帳 = status=1 中 priority 最高者；新帳 = 主帳 priority - 1（failover-only）
PRIMARY_PRI="$(sqlite3 "$DB" "SELECT COALESCE(MAX(priority), 0) FROM channels WHERE status=1;")"
if [[ -z "$PRIMARY_PRI" ]]; then
  PRIMARY_PRI=0
fi
FAILOVER_PRI=$((PRIMARY_PRI - 1))

mkdir -p "$SECRET_DIR"
if [[ -f "$SECRET" ]]; then
  cp -a "$SECRET" "${SECRET}.bak-pre-from-key-$(date -u +%Y%m%dT%H%M%SZ)"
fi

# 用 Python 寫檔，避免 key 進 shell 重導向／set -x
export CD_OD_WRITE_SECRET="$SECRET"
export CD_OD_WRITE_KEY="$KEY"
export CD_OD_WRITE_NAME="$NAME"
export CD_OD_WRITE_PRI="$FAILOVER_PRI"
export CD_OD_WRITE_TAG="$TAG"
python3 <<'PY'
import os
path = os.environ["CD_OD_WRITE_SECRET"]
key = os.environ["CD_OD_WRITE_KEY"]
name = os.environ["CD_OD_WRITE_NAME"]
pri = os.environ["CD_OD_WRITE_PRI"]
tag = os.environ["CD_OD_WRITE_TAG"]
# quote name if spaces
if any(c in name for c in ' \t#"\'\\'):
    name_out = '"' + name.replace("\\", "\\\\").replace('"', '\\"') + '"'
else:
    name_out = name
body = (
    f"OD_INFERENCE_KEY={key}\n"
    f"OD_CHANNEL_NAME={name_out}\n"
    f"OD_PRIORITY={pri}\n"
    f"OD_WEIGHT=0\n"
    f"OD_TAG={tag}\n"
    f"OD_GROUP=default\n"
)
fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
try:
    os.write(fd, body.encode("utf-8"))
finally:
    os.close(fd)
os.chmod(path, 0o600)
print(f"secret_ok path={path} mode=600 key_len={len(key)} priority={pri} tag={tag}")
PY
unset CD_OD_WRITE_KEY CD_OD_WRITE_SECRET CD_OD_WRITE_NAME CD_OD_WRITE_PRI CD_OD_WRITE_TAG KEY
unset KEY_LEN

echo "執行 od-channel-add.sh ${SLOT} …" >&2
# add.sh 會 backup DB、insert、restart new-api
ADD_OUT="$("$ADD_SH" "$SLOT" 2>&1)" || {
  echo "$ADD_OUT" >&2
  echo "od-channel-add.sh 失敗。" >&2
  exit 1
}
# 過濾可能含 key 的行不應出現；add.sh 只印 key_len
echo "$ADD_OUT" | grep -v -iE 'OD_INFERENCE_KEY|sk-[A-Za-z0-9]' >&2 || true

NEW_ID="$(sqlite3 "$DB" "SELECT id FROM channels WHERE IFNULL(tag,'')='${TAG}' LIMIT 1;")"
if [[ -z "$NEW_ID" ]]; then
  echo "加完後找不到 tag=${TAG}。" >&2
  exit 1
fi

# 補齊 group／abilities（與 template ch1 對齊），並鎖定 failover priority
export CD_OD_FIX_DB="$DB"
export CD_OD_FIX_ID="$NEW_ID"
export CD_OD_FIX_PRI="$FAILOVER_PRI"
export CD_OD_FIX_TAG="$TAG"
export CD_OD_FIX_SLOT="$SLOT"
python3 <<'PY'
import os, sqlite3, sys

db = os.environ["CD_OD_FIX_DB"]
cid = int(os.environ["CD_OD_FIX_ID"])
pri = int(os.environ["CD_OD_FIX_PRI"])
tag = os.environ["CD_OD_FIX_TAG"]
slot = int(os.environ["CD_OD_FIX_SLOT"])
groups = ["default", "pentest", "vip", "svip"]
group_csv = ",".join(groups)

conn = sqlite3.connect(db)
conn.row_factory = sqlite3.Row
cur = conn.cursor()
row = cur.execute("SELECT * FROM channels WHERE id=?", (cid,)).fetchone()
if not row:
    print("channel missing", file=sys.stderr)
    sys.exit(1)
models = [m.strip() for m in str(row["models"] or "").split(",") if m.strip()]
cur.execute(
    'UPDATE channels SET priority=?, weight=0, "group"=?, tag=? WHERE id=?',
    (pri, group_csv, tag, cid),
)
cur.execute("DELETE FROM abilities WHERE channel_id=?", (cid,))
for g in groups:
    for model in models:
        cur.execute(
            'INSERT INTO abilities ("group", model, channel_id, enabled, priority, weight, tag) VALUES (?,?,?,?,?,?,?)',
            (g, model, cid, 1, pri, 0, tag),
        )

# RetryTimes ≥ N-1（N = slot）
need = max(slot - 1, 0)
cur_rt = cur.execute("SELECT value FROM options WHERE key='RetryTimes'").fetchone()
cur_val = int(cur_rt["value"]) if cur_rt and str(cur_rt["value"]).isdigit() else 0
new_rt = max(cur_val, need)
if cur_rt:
    cur.execute("UPDATE options SET value=? WHERE key='RetryTimes'", (str(new_rt),))
else:
    cur.execute("INSERT INTO options (key, value) VALUES ('RetryTimes', ?)", (str(new_rt),))
conn.commit()
st = cur.execute("SELECT id, status, priority FROM channels WHERE id=?", (cid,)).fetchone()
print(f"parity_ok channel_id={st['id']} status={st['status']} priority={st['priority']} RetryTimes={cur_val}->{new_rt}")
conn.close()
PY
unset CD_OD_FIX_DB CD_OD_FIX_ID CD_OD_FIX_PRI CD_OD_FIX_TAG CD_OD_FIX_SLOT

KIMI_PY="$(dirname "$0")/enable-kimi-model.py"
if [[ -f "$KIMI_PY" ]]; then
  KIMI_CHANGED="$(python3 "$KIMI_PY" --sync --db "$DB")"
  if [[ -n "$KIMI_CHANGED" ]]; then
    echo "kimi clone synced: channel_id=$KIMI_CHANGED" >&2
  fi
fi

echo "重啟 new-api（套用 priority／RetryTimes）…" >&2
docker restart new-api >/dev/null
sleep 3
docker inspect new-api --format 'new-api={{.State.Health.Status}}' 2>/dev/null >&2 || true

# 最終只印 id/status/priority（無 key）
sqlite3 -separator ' ' "$DB" \
  "SELECT printf('channel_id=%s status=%s priority=%s', id, status, priority) FROM channels WHERE id=${NEW_ID};"
