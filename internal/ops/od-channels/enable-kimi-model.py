#!/usr/bin/env python3
"""Add the public kimi-k3.2-flash ability to New API (SQLite).

Dry-run by default. --apply backs up the database, installs the log scrub
triggers, merges Kimi billing ratios, and creates one Kimi-only channel per
source channel with the same upstream key. A Kimi failure can then disable only
the Kimi channel. Source channels and their abilities are left untouched.
Restart new-api afterwards so its channel and option caches reload.
"""
import argparse
import json
import os
import sqlite3
import sys
import time
from pathlib import Path

FLASH = "deepseek-v4.1-flash"
KIMI = "kimi-k3.2-flash"
KIMI_UPSTREAM = "kimi-k3.2-flash-eco"
PEAK_GROUP_RATIO = 0.5
TAG_PREFIX = "cd-kimi-"
SOURCE_OFF = "cd-kimi: source channel unavailable"


def option_map(con, key):
    row = con.execute("SELECT value FROM options WHERE key = ?", (key,)).fetchone()
    if not row or not row[0]:
        raise SystemExit(f"missing New API option {key}")
    value = json.loads(row[0])
    if not isinstance(value, dict):
        raise SystemExit(f"option {key} is not a JSON object")
    return value


def peak_group_ratio(pricing_path):
    try:
        cfg = json.loads(Path(pricing_path).read_text(encoding="utf-8"))
        return float(cfg["standard"]["peak"]["group_ratio"])
    except (OSError, KeyError, TypeError, ValueError):
        return PEAK_GROUP_RATIO


SYNCED_FIELDS = (
    "type", "key", "base_url", "group", "setting", "settings", "priority", "weight",
    "auto_ban", "open_ai_organization", "other", "status_code_mapping",
    "param_override", "header_override",
)


def models_of(row):
    return [m.strip() for m in (row["models"] or "").split(",") if m.strip()]


def clone_abilities(con, src, kid, tag, status):
    return [
        (r["group"], KIMI, kid, 1 if status == 1 else 0, r["priority"], r["weight"], tag)
        for r in con.execute(
            'SELECT "group", priority, weight FROM abilities WHERE model = ? AND channel_id = ? ORDER BY "group"',
            (FLASH, src["id"]),
        )
    ]


def upsert_clone(con, src):
    """Create or refresh the Kimi-only clone of src. Returns its id."""
    tag = f"{TAG_PREFIX}{src['id']}"
    existing = con.execute("SELECT id FROM channels WHERE tag = ?", (tag,)).fetchone()
    if existing:
        kid = existing["id"]
        sets = ", ".join(f'"{f}" = ?' for f in SYNCED_FIELDS)
        con.execute(f"UPDATE channels SET {sets} WHERE id = ?", [src[f] for f in SYNCED_FIELDS] + [kid])
        con.execute("DELETE FROM abilities WHERE channel_id = ?", (kid,))
    else:
        clone = {k: v for k, v in src.items() if k != "id"}
        clone.update(
            name=f"Kimi #{src['id']}",
            tag=tag,
            models=KIMI,
            model_mapping=json.dumps({KIMI: KIMI_UPSTREAM}, separators=(",", ":")),
            test_model=KIMI,
            created_time=int(time.time()),
            # The upstream account's usage and balance stay on the source row.
            used_quota=0,
            balance=0.0,
            balance_updated_time=0,
            test_time=0,
            response_time=0,
            remark=f"kimi-only channel for source {src['id']}",
        )
        if src["status"] != 1:
            clone["status"] = 2
            clone["other_info"] = json.dumps({"status_reason": SOURCE_OFF, "status_time": int(time.time())})
        cols = ",".join(f'"{c}"' for c in clone)
        marks = ",".join("?" for _ in clone)
        kid = con.execute(f"INSERT INTO channels ({cols}) VALUES ({marks})", list(clone.values())).lastrowid
    status = con.execute("SELECT status FROM channels WHERE id = ?", (kid,)).fetchone()[0]
    con.executemany(
        'INSERT OR REPLACE INTO abilities ("group", model, channel_id, enabled, priority, weight, tag) '
        "VALUES (?,?,?,?,?,?,?)",
        clone_abilities(con, src, kid, tag, status),
    )
    return kid


def clone_in_sync(con, src, clone):
    if any(src[f] != clone[f] for f in SYNCED_FIELDS):
        return False
    current = [
        tuple(r)
        for r in con.execute(
            'SELECT "group", model, channel_id, enabled, priority, weight, tag FROM abilities '
            'WHERE channel_id = ? ORDER BY "group"',
            (clone["id"],),
        )
    ]
    return current == clone_abilities(con, src, clone["id"], clone["tag"], clone["status"])


def status_reason(row):
    try:
        return str((json.loads(row.get("other_info") or "{}") or {}).get("status_reason") or "")
    except (ValueError, AttributeError):
        return ""


def set_clone_status(con, clone, status, reason):
    info = json.dumps({"status_reason": reason, "status_time": int(time.time())})
    con.execute("UPDATE channels SET status = ?, other_info = ? WHERE id = ?", (status, info, clone["id"]))
    con.execute("UPDATE abilities SET enabled = ? WHERE channel_id = ?", (1 if status == 1 else 0, clone["id"]))
    clone.update(status=status, other_info=info)


def follow_sources(con, rows, clones):
    """Disable clones whose source is gone or off, and restore them with their source."""
    by_tag = {f"{TAG_PREFIX}{r['id']}": r for r in rows if not str(r["tag"] or "").startswith(TAG_PREFIX)}
    changed = []
    for tag, clone in clones.items():
        src = by_tag.get(tag)
        if src is None or src["status"] != 1:
            if clone["status"] == 1:
                set_clone_status(con, clone, 2, SOURCE_OFF)
                changed.append(clone["id"])
        elif clone["status"] != 1 and status_reason(clone) == SOURCE_OFF:
            set_clone_status(con, clone, 1, "cd-kimi: source channel restored")
            changed.append(clone["id"])
    return changed


def sync_clones(db):
    """Clone new upstream accounts and keep existing clones aligned.

    Does nothing until Kimi has been enabled with --apply. Only accounts on the
    same upstream host as an already cloned source are picked up.
    """
    con = sqlite3.connect(db, timeout=30)
    con.row_factory = sqlite3.Row
    changed = []
    with con:
        rows = [dict(r) for r in con.execute("SELECT * FROM channels ORDER BY id")]
        clones = {r["tag"]: r for r in rows if str(r["tag"] or "").startswith(TAG_PREFIX)}
        changed.extend(follow_sources(con, rows, clones))
        hosts = {r["base_url"] for r in clones.values()}
        for src in rows:
            if str(src["tag"] or "").startswith(TAG_PREFIX):
                continue
            models = models_of(src)
            clone = clones.get(f"{TAG_PREFIX}{src['id']}")
            if FLASH not in models or KIMI in models or (not clone and src["base_url"] not in hosts):
                continue
            if clone and clone_in_sync(con, src, clone):
                continue
            changed.append(upsert_clone(con, src))
    con.close()
    print(",".join(str(c) for c in dict.fromkeys(changed)))
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--sync", action="store_true", help="clone new accounts and refresh existing clones")
    ap.add_argument("--db", default=os.environ.get("CD_NEWAPI_DB", "/opt/cachedeep/new-api/data/one-api.db"))
    ap.add_argument("--channels", default="1,2,4,5,6")
    ap.add_argument("--pricing", default=os.environ.get("CD_PRICING_PATH", "/opt/cachedeep/config/pricing.json"))
    ap.add_argument("--backup-dir", default="/opt/cachedeep/backups")
    args = ap.parse_args()

    if not os.path.isfile(args.db):
        raise SystemExit(f"DB missing: {args.db}")
    if args.sync:
        return sync_clones(args.db)
    channel_ids = [int(c) for c in args.channels.split(",") if c.strip()]
    trigger_sql = (Path(__file__).resolve().parent / "ensure-eco-log-scrub-trigger.sql").read_text(encoding="utf-8")

    con = sqlite3.connect(args.db, timeout=30)
    con.row_factory = sqlite3.Row

    model_ratio = option_map(con, "ModelRatio")
    completion_ratio = option_map(con, "CompletionRatio")
    cache_ratio = option_map(con, "CacheRatio")
    group_ratio = option_map(con, "GroupRatio")
    for key, table in (("ModelRatio", model_ratio), ("CompletionRatio", completion_ratio), ("CacheRatio", cache_ratio)):
        if FLASH not in table:
            raise SystemExit(f"{key} has no {FLASH} entry")

    peak = peak_group_ratio(args.pricing)
    active = float(group_ratio.get("default", peak))
    base = float(model_ratio[FLASH])
    kimi_ratio = round(base * peak / active, 9) if active > 0 else base
    ratios = {
        "ModelRatio": {**model_ratio, KIMI: kimi_ratio},
        "CompletionRatio": {**completion_ratio, KIMI: completion_ratio[FLASH]},
        "CacheRatio": {**cache_ratio, KIMI: cache_ratio[FLASH]},
    }

    sources = []
    for cid in channel_ids:
        row = con.execute("SELECT * FROM channels WHERE id = ?", (cid,)).fetchone()
        if not row:
            raise SystemExit(f"channel {cid} not found")
        models = models_of(row)
        if FLASH not in models:
            raise SystemExit(f"channel {cid} does not serve {FLASH}")
        if KIMI in models:
            raise SystemExit(f"channel {cid} already serves {KIMI} directly; remove it first")
        sources.append(dict(row))

    for key, table in ratios.items():
        print(f"{key}[{KIMI}] = {table[KIMI]}")
    for src in sources:
        print(f"channel {src['id']} -> {TAG_PREFIX}{src['id']} ({KIMI})")

    if not args.apply:
        print("dry-run; pass --apply to write")
        return 0

    os.makedirs(args.backup_dir, exist_ok=True)
    backup = os.path.join(args.backup_dir, f"one-api-before-kimi-{time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())}.db")
    dst = sqlite3.connect(backup)
    con.backup(dst)
    dst.close()
    print(f"backup: {backup}")

    con.executescript("BEGIN;\n" + trigger_sql + "\nCOMMIT;")
    with con:
        for key, table in ratios.items():
            con.execute("UPDATE options SET value = ? WHERE key = ?", (json.dumps(table, separators=(",", ":")), key))
        for src in sources:
            kid = upsert_clone(con, src)
            print(f"kimi channel {kid} for source {src['id']}")
    con.close()
    print("applied; restart new-api to reload caches")
    return 0


if __name__ == "__main__":
    sys.exit(main())
