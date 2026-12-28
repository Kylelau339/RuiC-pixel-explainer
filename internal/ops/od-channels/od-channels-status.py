#!/usr/bin/env python3
import json, os, sqlite3, tempfile, time
from urllib.parse import urlparse

db = os.environ.get("CD_NEWAPI_DB", "/opt/cachedeep/new-api/data/one-api.db")
out = os.environ.get(
    "CD_UPSTREAM_CHANNELS_STATUS",
    "/opt/cachedeep/config/upstream-channels-status.json",
)
con = sqlite3.connect(db, timeout=30)
cur = con.cursor()
cur2 = con.cursor()
rows = list(
    cur.execute(
        "SELECT id, name, status, priority, weight, tag, base_url, other_info, used_quota, models FROM channels ORDER BY id"
    )
)
channels = []
kimi_channels = []
for cid, name, status, priority, weight, tag, base, other_info, used_quota, models in rows:
    info = {}
    try:
        info = json.loads(other_info or "{}") or {}
    except Exception:
        pass
    reason = str(info.get("status_reason") or "")[:160]
    low = reason.lower()
    if status == 1:
        state, level = "active", "ok"
    elif status == 3 and (
        "402" in low
        or "insufficient" in low
        or "quota is exhausted" in low
        or info.get("api235_hold")
    ):
        state, level = "exhausted", "down"
    elif status == 3:
        state, level = "auto_disabled", "down"
    elif status == 2:
        state, level = "manual_disabled", "down"
    else:
        state, level = f"status_{status}", "unknown"
    host = urlparse(base or "").hostname or ""
    provider = (
        "od"
        if "open-design" in host
        else (host.split(".")[-2] if host and "." in host else (host or "unknown"))
    )
    en_abs = cur2.execute(
        "SELECT COUNT(*) FROM abilities WHERE channel_id=? AND enabled=1", (cid,)
    ).fetchone()[0]
    (kimi_channels if str(tag or "").startswith("cd-kimi-") else channels).append(
        {
            "id": cid,
            "name": name,
            "tag": tag,
            "provider": provider,
            "host": host,
            "status": status,
            "state": state,
            "level": level,
            "priority": priority,
            "weight": weight,
            "abilities_enabled": en_abs,
            "models": (models or "").split(",") if models else [],
            "used_quota": used_quota,
            "reason": reason,
            "reset_at": info.get("reset_at"),
        }
    )
# One upstream account backs each source/clone pair: report the account's
# combined usage once, on the source row.
by_id = {c["id"]: c for c in channels}
for k in kimi_channels:
    src_id = str(k["tag"])[len("cd-kimi-"):]
    src = by_id.get(int(src_id)) if src_id.isdigit() else None
    if src is None:
        continue
    k["source_channel_id"] = src["id"]
    src["kimi_channel_id"] = k["id"]
    src["kimi_state"] = k["state"]
    src["kimi_used_quota"] = k["used_quota"] or 0
    src["account_used_quota"] = (src["used_quota"] or 0) + src["kimi_used_quota"]
active = sum(1 for c in channels if c["state"] == "active")
exhausted = sum(1 for c in channels if c["state"] == "exhausted")
payload = {
    "ok": True,
    "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    "source": "new-api.channels",
    "active": active,
    "exhausted": exhausted,
    "disabled_or_other": len(channels) - active,
    "total": len(channels),
    "level": "ok" if active >= 1 else "down",
    "label": f"{active} 作用中 / {len(channels)} 通道"
    + (f" · {exhausted} 額度耗盡" if exhausted else ""),
    "channels": channels,
    "kimi_channels": kimi_channels,
    "note": "金鑰不入此檔；僅運維可見狀態。備援耗盡時請儲值或等 Coding Plan 重置，並跑 od-channel-health-reaper.sh。",
}
con.close()
os.makedirs(os.path.dirname(out), exist_ok=True)
fd, tmp = tempfile.mkstemp(prefix=".upstream-channels-", suffix=".tmp", dir=os.path.dirname(out))
try:
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.chmod(tmp, 0o640)
    try:
        st = os.stat(out)
        os.chown(tmp, st.st_uid, st.st_gid)
    except OSError:
        pass
    os.replace(tmp, out)
except BaseException:
    if os.path.exists(tmp):
        os.unlink(tmp)
    raise
print(out, "active", active, "total", len(channels))

# API-235b: customer usage board reads logs.model_name — never leave *-eco visible.
try:
    con2 = sqlite3.connect(db, timeout=30)
    triggers = con2.execute(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND name IN ('cd_scrub_eco_model_insert','cd_scrub_eco_model_update')"
    ).fetchone()[0]
    n = 0 if triggers == 2 else con2.execute(
        "UPDATE logs SET model_name=CASE WHEN model_name LIKE 'kimi-k3.2-flash%' THEN 'kimi-k3.2-flash' ELSE 'deepseek-v4.1-flash' END WHERE model_name='deepseek-v4.1-flash-eco' OR model_name LIKE '%-eco'"
    ).rowcount
    con2.commit()
    con2.close()
    if n:
        print("scrubbed_eco_logs", n)
except Exception as e:
    print("eco_log_scrub_skip", e)
