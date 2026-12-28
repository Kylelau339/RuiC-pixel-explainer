#!/usr/bin/env bash
# API-235 — re-enable New API channels that auto-disabled on transient account death
# once upstream chat works again (e.g. Coding Plan reset). Never prints keys.
#
# Cron example (every 10m):
#   */10 * * * * root /opt/cachedeep/scripts/od-channel-health-reaper.sh >>/var/log/od-channel-reaper.log 2>&1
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
import json, os, sqlite3, time, urllib.request

db = os.environ.get("CD_NEWAPI_DB", "/opt/cachedeep/new-api/data/one-api.db")
model = os.environ.get("CD_REAPER_MODEL", "deepseek-v4.1-flash")
con = sqlite3.connect(db)
cur = con.cursor()
rows = list(
    cur.execute(
        "SELECT id, name, status, base_url, key, other_info, priority, tag FROM channels ORDER BY id"
    )
)
changed = []
payload = json.dumps(
    {
        "model": model,
        "messages": [{"role": "user", "content": "ping"}],
        "max_tokens": 4,
        "stream": False,
    }
).encode()

for cid, name, status, base, key, other_info, priority, tag in rows:
    if status == 1:
        print(f"ch{cid} ok status=1 name={name!r} tag={tag!r}")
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
                body = e.read(180).decode("utf-8", "replace")
            except Exception:
                body = str(e)[:180]
        else:
            body = str(e)[:180]
    body = body.replace(key, "<key>")
    print(f"ch{cid} probe_http={code} snip={body[:120]!r}")
    if code != 200:
        continue

    now = int(time.time())
    info = {
        "status_reason": "api235 reaper: upstream chat 200 — re-enabled",
        "status_time": now,
        "api235_reaped_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    cur.execute(
        "UPDATE channels SET status=1, other_info=? WHERE id=?",
        (json.dumps(info), cid),
    )
    cur.execute("UPDATE abilities SET enabled=1 WHERE channel_id=?", (cid,))
    changed.append(cid)
    print(f"ch{cid} RE-ENABLED")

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
if [[ -n "${CHANGED}" ]]; then
  echo "restarting new-api to refresh ability cache (changed=$CHANGED)"
  (cd "$COMPOSE_DIR" && docker compose restart new-api)
fi
