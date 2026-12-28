#!/usr/bin/env python3
"""Add the public kimi-k3.2-flash ability to New API (SQLite).

Dry-run by default. --apply backs up the database, installs the log scrub
triggers, merges Kimi billing ratios, and adds the ability to each channel.
Existing DeepSeek mappings and ability priorities are left untouched.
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


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--db", default=os.environ.get("CD_NEWAPI_DB", "/opt/cachedeep/new-api/data/one-api.db"))
    ap.add_argument("--channels", default="1,2,4,5,6")
    ap.add_argument("--pricing", default=os.environ.get("CD_PRICING_PATH", "/opt/cachedeep/config/pricing.json"))
    ap.add_argument("--backup-dir", default="/opt/cachedeep/backups")
    args = ap.parse_args()

    if not os.path.isfile(args.db):
        raise SystemExit(f"DB missing: {args.db}")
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

    updates = []
    for cid in channel_ids:
        row = con.execute("SELECT id, models, model_mapping FROM channels WHERE id = ?", (cid,)).fetchone()
        if not row:
            raise SystemExit(f"channel {cid} not found")
        models = [m.strip() for m in (row["models"] or "").split(",") if m.strip()]
        if FLASH not in models:
            raise SystemExit(f"channel {cid} does not serve {FLASH}")
        if KIMI not in models:
            models.append(KIMI)
        mapping = json.loads(row["model_mapping"] or "{}")
        mapping[KIMI] = KIMI_UPSTREAM
        updates.append((cid, ",".join(models), json.dumps(mapping, separators=(",", ":"))))

    for key, table in ratios.items():
        print(f"{key}[{KIMI}] = {table[KIMI]}")
    for cid, models, _ in updates:
        print(f"channel {cid}: {models}")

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
        for cid, models, mapping in updates:
            con.execute("UPDATE channels SET models = ?, model_mapping = ? WHERE id = ?", (models, mapping, cid))
            con.execute(
                'INSERT OR REPLACE INTO abilities ("group", model, channel_id, enabled, priority, weight, tag) '
                'SELECT "group", ?, channel_id, enabled, priority, weight, tag FROM abilities '
                "WHERE model = ? AND channel_id = ?",
                (KIMI, FLASH, cid),
            )
    con.close()
    print("applied; restart new-api to reload caches")
    return 0


if __name__ == "__main__":
    sys.exit(main())
