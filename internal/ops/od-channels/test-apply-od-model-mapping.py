#!/usr/bin/env python3
"""Offline fixture: mapping apply touches OpenDesign channels only and merges keys."""
import json
import os
import sqlite3
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SCRIPT = ROOT / "apply-od-model-mapping.sh"


def main() -> int:
    with tempfile.TemporaryDirectory() as tmp:
        db = Path(tmp) / "one-api.db"
        con = sqlite3.connect(db)
        con.execute(
            "CREATE TABLE channels (id INTEGER, name TEXT, status INTEGER, models TEXT, model_mapping TEXT, base_url TEXT)"
        )
        con.execute(
            "INSERT INTO channels VALUES (1, 'od', 1, 'deepseek-v4.1-flash,deepseek-v4.1-flash-eco', ?, ?)",
            ('{"keep-me":"yes"}', "https://amr-link.open-design.ai"),
        )
        con.execute(
            "INSERT INTO channels VALUES (2, 'other', 1, 'deepseek-v4.1-flash', ?, ?)",
            ("", "https://api.example.com"),
        )
        con.commit()
        con.close()

        env = os.environ.copy()
        env["CD_NEWAPI_DB"] = str(db)
        subprocess.check_call(["bash", str(SCRIPT), "--apply"], env=env)

        con = sqlite3.connect(db)
        rows = {
            cid: mapping
            for cid, mapping in con.execute("SELECT id, model_mapping FROM channels")
        }
        con.close()

        od = json.loads(rows[1])
        assert od["keep-me"] == "yes", od
        assert od["deepseek-v4.1-flash"] == "deepseek-v4.1-flash-1214", od
        assert od["deepseek-v4.1-flash-eco"] == "deepseek-v4.1-flash-1214", od
        assert (rows[2] or "") == "", rows[2]
        print("test-apply-od-model-mapping.py ok")
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
