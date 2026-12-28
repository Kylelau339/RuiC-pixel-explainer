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


class CloneSync(unittest.TestCase):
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


if __name__ == "__main__":
    unittest.main()
