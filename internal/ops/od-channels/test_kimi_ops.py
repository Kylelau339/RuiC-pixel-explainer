"""Checks for the Kimi clone sync and the DeepSeek log scrub trigger."""
import importlib.util
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("kimi", HERE / "enable-kimi-model.py")
kimi = importlib.util.module_from_spec(spec)
spec.loader.exec_module(kimi)


class Fixture(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = str(Path(self.tmp.name) / "one-api.db")
        self.con = sqlite3.connect(self.db)
        cols = ", ".join(f'"{f}"' for f in kimi.SYNCED_FIELDS)
        self.con.executescript(
            f"CREATE TABLE channels (id INTEGER PRIMARY KEY, status INT, name, tag, models, model_mapping, test_model,"
            f" created_time, used_quota, balance, balance_updated_time, test_time, response_time, remark, other_info, {cols});"
            'CREATE TABLE abilities ("group", model, channel_id, enabled, priority, weight, tag);'
        )
        for cid, tag, model in ((1, "", kimi.FLASH), (2, "cd-kimi-1", kimi.KIMI)):
            self.con.execute("INSERT INTO channels (id, status, tag, models, base_url) VALUES (?, 1, ?, ?, 'https://up')", (cid, tag, model))
            self.con.execute("INSERT INTO abilities VALUES ('default', ?, ?, 1, 0, 0, ?)", (model, cid, tag))
        self.con.commit()

    def tearDown(self):
        self.con.close()
        self.tmp.cleanup()


class CloneSync(Fixture):
    def clone(self):
        kimi.sync_clones(self.db)
        status = self.con.execute("SELECT status FROM channels WHERE id = 2").fetchone()[0]
        enabled = self.con.execute("SELECT enabled FROM abilities WHERE channel_id = 2").fetchone()[0]
        return status, enabled

    def test_follows_source(self):
        self.assertEqual(self.clone(), (1, 1))
        self.con.execute("UPDATE channels SET status = 2 WHERE id = 1")
        self.con.commit()
        self.assertEqual(self.clone(), (2, 0))
        self.con.execute("UPDATE channels SET status = 1 WHERE id = 1")
        self.con.commit()
        self.assertEqual(self.clone(), (1, 1))
        self.con.execute("DELETE FROM channels WHERE id = 1")
        self.con.commit()
        self.assertEqual(self.clone(), (2, 0))

    def test_leaves_held_clone_off(self):
        self.con.execute("UPDATE channels SET status = 2 WHERE id = 2")
        self.con.execute("UPDATE abilities SET enabled = 0 WHERE channel_id = 2")
        self.con.commit()
        self.assertEqual(self.clone(), (2, 0))

    def test_follows_moved_source_url(self):
        self.con.execute("UPDATE channels SET base_url = 'https://moved', key = 'k2' WHERE id = 1")
        self.con.commit()
        kimi.sync_clones(self.db)
        self.assertEqual(self.con.execute("SELECT base_url, key FROM channels WHERE id = 2").fetchone(), ("https://moved", "k2"))

    def test_clone_of_disabled_source_returns_with_it(self):
        self.con.execute("INSERT INTO channels (id, status, tag, models, base_url, other_info) VALUES (3, 2, '', ?, 'https://up', ?)",
                         (kimi.FLASH, json.dumps({"status_reason": "manual operation"})))
        self.con.execute("INSERT INTO abilities VALUES ('default', ?, 3, 0, 0, 0, '')", (kimi.FLASH,))
        self.con.commit()
        kimi.sync_clones(self.db)
        self.assertEqual(self.con.execute("SELECT status FROM channels WHERE tag = 'cd-kimi-3'").fetchone()[0], 2)
        self.con.execute("UPDATE channels SET status = 1 WHERE id = 3")
        self.con.commit()
        kimi.sync_clones(self.db)
        self.assertEqual(self.con.execute("SELECT status FROM channels WHERE tag = 'cd-kimi-3'").fetchone()[0], 1)


class DeepSeekLogs(unittest.TestCase):
    def test_scrubs_and_backfills(self):
        con = sqlite3.connect(":memory:")
        con.execute("CREATE TABLE logs (id INTEGER PRIMARY KEY, model_name TEXT, content TEXT, other TEXT)")
        other = json.dumps({
            "admin_info": {"use_channel": ["1"]},
            "is_model_mapped": True,
            "upstream_model_name": "deepseek-v4.1-flash-1214",
            "response_model": {"requested_model": "deepseek-v4.1-flash-eco", "upstream_model": "deepseek-v4.1-flash-1214"},
        })
        con.execute("INSERT INTO logs (model_name, content, other) VALUES ('deepseek-v4.1-flash', '', ?)", (other,))
        con.executescript((HERE / "ensure-eco-log-scrub-trigger.sql").read_text())
        con.execute("INSERT INTO logs (model_name, content, other) VALUES ('deepseek-v4.1-flash-eco', '', ?)", (other,))
        con.execute("INSERT INTO logs (model_name, content, other) VALUES ('', '', '')")
        for model, raw in con.execute("SELECT model_name, other FROM logs WHERE id < 3"):
            self.assertEqual(model, "deepseek-v4.1-flash")
            o = json.loads(raw)
            admin = o.pop("admin_info")
            self.assertEqual(admin["cd_upstream_model"], "deepseek-v4.1-flash-1214")
            self.assertEqual(admin["cd_requested_model"], "deepseek-v4.1-flash-eco")
            self.assertEqual(o, {})


class Scripts(Fixture):
    def run_script(self, cmd, **env):
        import os, subprocess
        return subprocess.run(cmd, env={**os.environ, "CD_NEWAPI_DB": self.db, **env}, capture_output=True, text=True, check=True).stdout

    def test_reaper_keeps_manual_off_and_other_info(self):
        import http.server, shutil, threading
        seen = []

        class H(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                self.rfile.read(int(self.headers.get("content-length") or 0))
                seen.append(self.path)
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"success": true, "choices": [{"message": {"content": "ok"}}]}')

            def log_message(self, *a):
                pass

        srv = http.server.HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{srv.server_port}"
        d = Path(self.tmp.name)
        info = json.dumps({"status_reason": "402", "keep": 1, "reset_at": "x"})
        self.con.execute("UPDATE channels SET base_url=?, key='k', other_info=?, status=CASE id WHEN 1 THEN 3 ELSE 2 END", (base, info))
        self.con.commit()
        shutil.copy(HERE / "od-channel-health-reaper.sh", d / "reaper.sh")
        (d / "docker").write_text("#!/bin/sh\necho REDIS_CONN_STRING=\n")
        (d / "docker").chmod(0o755)
        try:
            out = self.run_script(["bash", str(d / "reaper.sh")], CD_REAPER_LOCK=str(d / "lock"), PATH=f"{d}:" + __import__("os").environ["PATH"],
                                  CD_REAPER_PENDING=str(d / "p"), CD_REAPER_LAST_RESTART=str(d / "l"))
        finally:
            srv.shutdown()
        rows = dict((i, (s, json.loads(o))) for i, s, o in self.con.execute("SELECT id, status, other_info FROM channels"))
        self.assertEqual(rows[1][0], 1, out)
        self.assertEqual(rows[1][1].get("keep"), 1)
        self.assertNotIn("reset_at", rows[1][1])
        self.assertEqual(rows[2][0], 2)
        self.assertIn("channels updated", out)
        self.assertNotIn("restarting", out)

    def test_status_snapshot_skips_scrub_with_triggers(self):
        d = Path(self.tmp.name)
        self.con.executescript("CREATE TABLE logs (id INTEGER PRIMARY KEY, model_name, content, other);")
        self.con.executescript((HERE / "ensure-eco-log-scrub-trigger.sql").read_text())
        out = self.run_script(["python3", str(HERE / "od-channels-status.py")], CD_UPSTREAM_CHANNELS_STATUS=str(d / "s.json"))
        self.assertNotIn("scrub", out)
        self.assertEqual((d / "s.json").stat().st_mode & 0o777, 0o640)
        self.assertEqual(list(d.glob("*.tmp")), [])


if __name__ == "__main__":
    unittest.main()
