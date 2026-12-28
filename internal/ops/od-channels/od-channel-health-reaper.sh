#!/usr/bin/env bash
# API-235 — re-enable New API channels that auto-disabled on transient account death
# once upstream chat works again (e.g. Coding Plan reset). Never prints keys.
#
# Run by cachedeep-od-reaper.timer, which appends output to /var/log/od-channel-reaper.log.
set -euo pipefail

DB="${CD_NEWAPI_DB:-/opt/cachedeep/new-api/data/one-api.db}"
MODEL="${CD_REAPER_MODEL:-deepseek-v4.1-flash}"
LOCK="${CD_REAPER_LOCK:-/tmp/od-channel-health-reaper.lock}"
COMPOSE_DIR="${CD_NEWAPI_COMPOSE:-/opt/cachedeep/new-api}"

if [[ ! -f "$DB" ]]; then
  echo "DB missing: $DB" >&2
  exit 1
fi

exec 9>"$LOCK"
if ! flock -n 9; then
  echo "reaper already running"
  exit 0
fi

python3 - <<'PY'
import json, os, re, sqlite3, time, urllib.request

db = os.environ.get("CD_NEWAPI_DB", "/opt/cachedeep/new-api/data/one-api.db")
model = os.environ.get("CD_REAPER_MODEL", "deepseek-v4.1-flash")
con = sqlite3.connect(db, timeout=30)
cur = con.cursor()
rows = list(
    cur.execute(
        "SELECT id, name, status, base_url, key, other_info, priority, tag, test_model, models, model_mapping FROM channels ORDER BY id"
    )
)
changed = []
def probe_model(test_model, models, mapping):
    listed = [m for m in (models or "").split(",") if m]
    chosen = test_model or (model if model in listed or not listed else listed[0])
    try:
        table = json.loads(mapping or "{}") or {}
    except Exception:
        table = {}
    return table.get(chosen) or chosen


def stamp():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


for cid, name, status, base, key, other_info, priority, tag, test_model, models, mapping in rows:
    if status == 1:
        print(f"ch{cid} ok status=1 name={name!r} tag={tag!r}")
        continue
    if status != 3:
        print(f"ch{cid} skip status={status} (manually disabled)")
        continue
    # Only auto-resurrect channels that look like quota/auth auto-disable.
    reason = ""
    try:
        reason = str((json.loads(other_info or "{}") or {}).get("status_reason") or "")
    except Exception:
        reason = str(other_info or "")
    look = reason.lower()
    if not any(
        x in look
        for x in (
            "402",
            "insufficient_balance",
            "quota is exhausted",
            "401",
            "403",
            "invalid_api_key",
            "api235",
        )
    ):
        print(f"ch{cid} skip status={status} (reason not auto-reapable)")
        continue

    upstream = probe_model(test_model, models, mapping)
    payload = json.dumps(
        {
            "model": upstream,
            "messages": [{"role": "user", "content": "ping"}],
            "max_tokens": 4,
            "stream": False,
        }
    ).encode()
    url = (base or "").rstrip("/") + "/v1/chat/completions"
    probe = payload
    if str(tag or "").startswith("cd-kimi-"):
        probe = json.dumps(
            {
                "model": "kimi-k3.2-flash-eco",
                "messages": [{"role": "user", "content": "ping"}],
                "max_tokens": 4,
                "stream": False,
            }
        ).encode()
    req = urllib.request.Request(
        url,
        data=probe,
        headers={
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    code = None
    body = ""
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            code = resp.status
            body = resp.read(180).decode("utf-8", "replace")
    except Exception as e:
        code = getattr(e, "code", None)
        if hasattr(e, "read"):
            try:
                body = e.read(4000).decode("utf-8", "replace")
            except Exception:
                body = str(e)[:180]
        else:
            body = str(e)[:180]
    body = body.replace(key, "<key>")
    reset = re.search(r'(?:resets at|"reset_at"\s*:\s*")\s*(\d{4}-\d{2}-\d{2}T[0-9:.]+Z?)', body)
    reset_at = reset.group(1) if reset else ""
    print(f"{stamp()} ch{cid} probe_http={code} model={upstream} reset_at={reset_at or '-'} snip={body[:120]!r}")
    if code != 200:
        if reset_at:
            try:
                info = json.loads(other_info or "{}") or {}
                if info.get("reset_at") != reset_at:
                    info["reset_at"] = reset_at
                    cur.execute("UPDATE channels SET other_info=? WHERE id=? AND status=?", (json.dumps(info), cid, status))
                    con.commit()
            except Exception:
                pass
        continue

    now = int(time.time())
    try:
        info = json.loads(other_info or "{}") or {}
        if not isinstance(info, dict):
            info = {}
    except Exception:
        info = {}
    for k in ("reset_at", "api235_hold"):
        info.pop(k, None)
    info.update({
        "status_reason": "api235 reaper: upstream chat 200 — re-enabled",
        "status_time": now,
        "api235_reaped_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    })
    cur.execute(
        "UPDATE channels SET status=1, other_info=? WHERE id=? AND status=?",
        (json.dumps(info), cid, status),
    )
    if not cur.rowcount:
        con.commit()
        print(f"{stamp()} ch{cid} skip (status changed during probe)")
        continue
    cur.execute("UPDATE abilities SET enabled=1 WHERE channel_id=?", (cid,))
    con.commit()
    changed.append(cid)
    print(f"{stamp()} ch{cid} RE-ENABLED")

con.commit()
con.close()
open("/tmp/od-channel-reaper.changed", "w").write(",".join(str(x) for x in changed))
print("changed", changed or "none")
PY

CHANGED=$(cat /tmp/od-channel-reaper.changed 2>/dev/null || true)
KIMI_PY="$(dirname "$0")/enable-kimi-model.py"
if [[ -f "$KIMI_PY" ]]; then
  KIMI_CHANGED="$(python3 "$KIMI_PY" --sync --db "$DB" || true)"
  if [[ -n "$KIMI_CHANGED" ]]; then
    echo "kimi clone synced: $KIMI_CHANGED"
    CHANGED="${CHANGED:+$CHANGED,}$KIMI_CHANGED"
  fi
fi
rm -f /tmp/od-channel-reaper.changed
PENDING="${CD_REAPER_PENDING:-/run/od-channel-reaper.pending}"
LAST="${CD_REAPER_LAST_RESTART:-/run/od-channel-reaper.last-restart}"
if [[ -n "${CHANGED}" ]]; then
  # Without a memory cache New API reads channels straight from the database.
  ENVS="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "${CD_NEWAPI_CONTAINER:-new-api}" 2>/dev/null || echo unknown)"
  if [[ "$ENVS" != unknown ]] && ! grep -Eq '^(MEMORY_CACHE_ENABLED=true|REDIS_CONN_STRING=.+)$' <<<"$ENVS"; then
    echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) channels updated (changed=$CHANGED)"
    exit 0
  fi
  echo "$CHANGED" >> "$PENDING"
fi
if [[ -s "$PENDING" ]]; then
  NOW=$(date +%s)
  PREV=$(cat "$LAST" 2>/dev/null || echo 0)
  if (( NOW - PREV < ${CD_REAPER_RESTART_GAP:-900} )); then
    echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) deferring new-api restart (changed=$(paste -sd, "$PENDING"))"
    exit 0
  fi
  # Wait up to two minutes for a quiet moment before dropping in-flight requests.
  for _ in $(seq 1 24); do
    ACTIVE=$(curl -sf -m 3 http://127.0.0.1:8788/health | python3 -c 'import json,sys; print(json.load(sys.stdin).get("inflight",{}).get("active",0))' 2>/dev/null || echo 0)
    [[ "$ACTIVE" == "0" ]] && break
    sleep 5
  done
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) restarting new-api to refresh ability cache (changed=$(paste -sd, "$PENDING"))"
  echo "$NOW" > "$LAST"
  rm -f "$PENDING"
  (cd "$COMPOSE_DIR" && docker compose restart new-api)
fi
