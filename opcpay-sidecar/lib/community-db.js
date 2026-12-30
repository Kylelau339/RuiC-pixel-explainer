/**
 * Shared SQLite database for CacheDeep Community Forum & Public Changelog.
 * Single writer: cachedeep-opcpay (/data/community.db).
 * admin-console mounts /opt/cachedeep/opcpay-sidecar/data read-only and mutates
 * exclusively via X-CD-Console-Token HTTP routes.
 *
 * Requires Node >= 22.13 (built-in node:sqlite DatabaseSync).
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const DEFAULT_FORUM_CATEGORIES = Object.freeze([
  { slug: "benchmarks", label_zh: "實測基準", label_hans: "实测基准", label_en: "Benchmarks", sort_order: 10, staff_only: 0 },
  { slug: "tips", label_zh: "使用技巧", label_hans: "使用技巧", label_en: "Tips & Configs", sort_order: 20, staff_only: 0 },
  { slug: "models", label_zh: "模型對比", label_hans: "模型对比", label_en: "Model Compare", sort_order: 30, staff_only: 0 },
  { slug: "requests", label_zh: "功能許願", label_hans: "功能许愿", label_en: "Feature Requests", sort_order: 40, staff_only: 0 },
  { slug: "showcase", label_zh: "作品展示", label_hans: "作品展示", label_en: "Showcase", sort_order: 50, staff_only: 0 },
  { slug: "general", label_zh: "綜合討論", label_hans: "综合讨论", label_en: "General", sort_order: 60, staff_only: 0 },
]);

export const DEFAULT_FORUM_SETTINGS = Object.freeze({
  read_only: false,
  rewards_enabled: false,
  new_account_cooldown_h: 24,
  link_trust_age_days: 7,
  link_trust_spend_deep: 10,
  auto_hide_reports: 3,
  require_verified_email: true,
  edit_window_min: 30,
  threads_per_hour: 3,
  threads_per_day: 6,
  replies_per_15m: 10,
  replies_per_day: 40,
  reactions_per_hour: 60,
  reports_per_hour: 10,
  captcha_untrusted_posts: 2,
  points_per_accepted: 10,
  points_per_helpful: 20,
  points_per_bench: 30,
  points_per_deep: 100,
  points_daily_cap: 60,
  points_monthly_cap: 500,
  redeem_min_age_days: 7,
  redeem_min_spend_deep: 10,
  link_allowlist: [
    "github.com",
    "gist.github.com",
    "gitlab.com",
    "huggingface.co",
    "arxiv.org",
    "cachedeep.com",
    "platform.deepseek.com",
    "platform.moonshot.cn",
    "openai.com",
    "docs.anthropic.com",
    "cursor.com",
    "cline.bot",
    "opencode.ai",
    "npmjs.com",
    "pypi.org",
  ],
  domain_blocklist: [
    "bit.ly",
    "t.co",
    "tinyurl.com",
    "is.gd",
    "rebrand.ly",
    "rb.gy",
    "cutt.ly",
    "shorturl.at",
    "goo.gl",
    "ow.ly",
    "t.me",
    "telegram.me",
    "wa.me",
    "discord.gg",
    "discord.com",
  ],
  spam_terms: [
    "加v",
    "加vx",
    "vx:",
    "加微信",
    "微信联系",
    "微信聯繫",
    "代充",
    "返佣",
    "拼车",
    "拼車",
    "低价出号",
    "低價出號",
    "免费领币",
    "免費領幣",
    "推广返利",
    "推廣返利",
  ],
});

const HKT_DATE_FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Hong_Kong",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Calendar day key in Asia/Hong_Kong (UTC+8), e.g. "2026-12-30". */
export function dayKeyHkt(ms = Date.now()) {
  return HKT_DATE_FMT.format(new Date(ms));
}

/** Month key in Asia/Hong_Kong (UTC+8), e.g. "2026-12". */
export function monthKeyHkt(ms = Date.now()) {
  return dayKeyHkt(ms).slice(0, 7);
}

export function defaultCommunityDbPath() {
  if (process.env.CD_COMMUNITY_DB_PATH) return process.env.CD_COMMUNITY_DB_PATH;
  const dir = process.env.CD_PAY_DATA_DIR || "/data";
  return path.join(dir, "community.db");
}

function initSchema(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS forum_profiles (
      user_id         TEXT PRIMARY KEY,
      public_id       TEXT NOT NULL UNIQUE,
      handle          TEXT NOT NULL UNIQUE COLLATE NOCASE,
      bio             TEXT NOT NULL DEFAULT '',
      badge           TEXT NOT NULL DEFAULT '',
      is_muted        INTEGER NOT NULL DEFAULT 0,
      muted_until     INTEGER,
      mute_reason     TEXT NOT NULL DEFAULT '',
      points_balance  INTEGER NOT NULL DEFAULT 0,
      handle_changed_at INTEGER,
      created_at      INTEGER NOT NULL,
      updated_at      INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS forum_categories (
      slug        TEXT PRIMARY KEY,
      label_zh    TEXT NOT NULL,
      label_hans  TEXT NOT NULL,
      label_en    TEXT NOT NULL,
      sort_order  INTEGER NOT NULL DEFAULT 0,
      staff_only  INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS forum_threads (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      slug              TEXT NOT NULL,
      author_id         TEXT NOT NULL REFERENCES forum_profiles(user_id),
      category_slug     TEXT NOT NULL REFERENCES forum_categories(slug),
      tags_json         TEXT NOT NULL DEFAULT '[]',
      title             TEXT NOT NULL,
      body_md           TEXT NOT NULL,
      body_hash         TEXT NOT NULL DEFAULT '',
      bench_json        TEXT,
      status            TEXT NOT NULL DEFAULT 'published',
      pinned            INTEGER NOT NULL DEFAULT 0,
      accepted_post_id  INTEGER,
      reply_count       INTEGER NOT NULL DEFAULT 0,
      upvote_count      INTEGER NOT NULL DEFAULT 0,
      report_count      INTEGER NOT NULL DEFAULT 0,
      last_activity_at  INTEGER NOT NULL,
      created_at        INTEGER NOT NULL,
      updated_at        INTEGER NOT NULL,
      hidden_reason     TEXT NOT NULL DEFAULT '',
      moderated_by      TEXT NOT NULL DEFAULT '',
      moderated_at      INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_threads_list ON forum_threads(status, pinned DESC, last_activity_at DESC);
    CREATE INDEX IF NOT EXISTS idx_threads_cat  ON forum_threads(category_slug, status, pinned DESC, last_activity_at DESC);
    CREATE INDEX IF NOT EXISTS idx_threads_auth ON forum_threads(author_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_threads_hash ON forum_threads(author_id, body_hash, created_at DESC);

    CREATE TABLE IF NOT EXISTS forum_posts (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id     INTEGER NOT NULL REFERENCES forum_threads(id) ON DELETE CASCADE,
      author_id     TEXT NOT NULL REFERENCES forum_profiles(user_id),
      parent_id     INTEGER REFERENCES forum_posts(id),
      body_md       TEXT NOT NULL,
      body_hash     TEXT NOT NULL DEFAULT '',
      status        TEXT NOT NULL DEFAULT 'published',
      upvote_count  INTEGER NOT NULL DEFAULT 0,
      report_count  INTEGER NOT NULL DEFAULT 0,
      is_helpful    INTEGER NOT NULL DEFAULT 0,
      created_at    INTEGER NOT NULL,
      updated_at    INTEGER NOT NULL,
      hidden_reason TEXT NOT NULL DEFAULT '',
      moderated_by  TEXT NOT NULL DEFAULT '',
      moderated_at  INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_posts_thread ON forum_posts(thread_id, status, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_posts_auth   ON forum_posts(author_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS forum_reactions (
      target_type TEXT NOT NULL,
      target_id   INTEGER NOT NULL,
      user_id     TEXT NOT NULL REFERENCES forum_profiles(user_id),
      kind        TEXT NOT NULL DEFAULT 'upvote',
      created_at  INTEGER NOT NULL,
      PRIMARY KEY (target_type, target_id, user_id, kind)
    );

    CREATE TABLE IF NOT EXISTS forum_reports (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      target_type TEXT NOT NULL,
      target_id   INTEGER NOT NULL,
      reporter_id TEXT NOT NULL REFERENCES forum_profiles(user_id),
      reason      TEXT NOT NULL,
      note        TEXT NOT NULL DEFAULT '',
      status      TEXT NOT NULL DEFAULT 'open',
      resolved_by TEXT NOT NULL DEFAULT '',
      resolved_at INTEGER,
      created_at  INTEGER NOT NULL,
      UNIQUE (target_type, target_id, reporter_id)
    );
    CREATE INDEX IF NOT EXISTS idx_reports_open ON forum_reports(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS forum_settings (
      key        TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT 'system',
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS forum_mod_log (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      at          INTEGER NOT NULL,
      actor       TEXT NOT NULL,
      action      TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id   TEXT NOT NULL,
      detail_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_mod_log_at ON forum_mod_log(at DESC);

    CREATE TABLE IF NOT EXISTS forum_points_ledger (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     TEXT NOT NULL REFERENCES forum_profiles(user_id),
      delta       INTEGER NOT NULL,
      reason      TEXT NOT NULL,
      ref_type    TEXT NOT NULL DEFAULT '',
      ref_id      TEXT NOT NULL DEFAULT '',
      idem_key    TEXT NOT NULL UNIQUE,
      day_key_hkt TEXT NOT NULL,
      status      TEXT NOT NULL DEFAULT 'posted',
      created_by  TEXT NOT NULL DEFAULT 'system',
      created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pts_user_day ON forum_points_ledger(user_id, day_key_hkt);

    CREATE TABLE IF NOT EXISTS changelog_entries (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      slug                TEXT NOT NULL UNIQUE,
      category            TEXT NOT NULL,
      status              TEXT NOT NULL DEFAULT 'draft',
      pinned              INTEGER NOT NULL DEFAULT 0,
      version_tag         TEXT NOT NULL DEFAULT '',
      title_zh            TEXT NOT NULL,
      title_hans          TEXT NOT NULL DEFAULT '',
      title_en            TEXT NOT NULL DEFAULT '',
      summary_zh          TEXT NOT NULL,
      summary_hans        TEXT NOT NULL DEFAULT '',
      summary_en          TEXT NOT NULL DEFAULT '',
      body_md_zh          TEXT NOT NULL,
      body_md_hans        TEXT NOT NULL DEFAULT '',
      body_md_en          TEXT NOT NULL DEFAULT '',
      highlights_json     TEXT NOT NULL DEFAULT '[]',
      chart_json          TEXT,
      cta_label           TEXT NOT NULL DEFAULT '',
      cta_url             TEXT NOT NULL DEFAULT '',
      notify_broadcast_id TEXT,
      notified_at         INTEGER,
      published_at        INTEGER,
      created_by          TEXT NOT NULL,
      updated_by          TEXT NOT NULL,
      created_at          INTEGER NOT NULL,
      updated_at          INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cl_pub ON changelog_entries(status, pinned DESC, published_at DESC);

    CREATE TABLE IF NOT EXISTS changelog_audit (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_id  INTEGER,
      at        INTEGER NOT NULL,
      actor     TEXT NOT NULL,
      action    TEXT NOT NULL,
      diff_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_cl_audit_entry ON changelog_audit(entry_id, at DESC);
  `);

  const now = Date.now();
  const seedCat = db.prepare(`
    INSERT INTO forum_categories(slug, label_zh, label_hans, label_en, sort_order, staff_only)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(slug) DO NOTHING
  `);
  for (const c of DEFAULT_FORUM_CATEGORIES) {
    seedCat.run(c.slug, c.label_zh, c.label_hans, c.label_en, c.sort_order, c.staff_only);
  }

  const seedSetting = db.prepare(`
    INSERT INTO forum_settings(key, value_json, updated_by, updated_at)
    VALUES (?, ?, 'system', ?)
    ON CONFLICT(key) DO NOTHING
  `);
  for (const [k, v] of Object.entries(DEFAULT_FORUM_SETTINGS)) {
    seedSetting.run(k, JSON.stringify(v), now);
  }
}

/**
 * Open (or create) the community/changelog SQLite database.
 * @param {{ dbPath?: string }} [opts]
 */
export function openCommunityDb(opts = {}) {
  const file = opts.dbPath || defaultCommunityDbPath();
  if (file !== ":memory:") {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  }
  const db = new DatabaseSync(file);
  if (file !== ":memory:") {
    try {
      fs.chmodSync(file, 0o600);
    } catch {
      /* ignore on platforms without POSIX chmod */
    }
  }
  initSchema(db);

  const getSettingStmt = db.prepare("SELECT value_json FROM forum_settings WHERE key = ?");
  const putSettingStmt = db.prepare(`
    INSERT INTO forum_settings(key, value_json, updated_by, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value_json = excluded.value_json,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `);
  const allSettingsStmt = db.prepare("SELECT key, value_json, updated_by, updated_at FROM forum_settings");
  const modLogStmt = db.prepare(`
    INSERT INTO forum_mod_log(at, actor, action, target_type, target_id, detail_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const clAuditStmt = db.prepare(`
    INSERT INTO changelog_audit(entry_id, at, actor, action, diff_json)
    VALUES (?, ?, ?, ?, ?)
  `);

  function safeParse(json, fallback) {
    try {
      return JSON.parse(json);
    } catch {
      return fallback;
    }
  }

  return {
    db,
    file,
    getSetting(key, fallback = DEFAULT_FORUM_SETTINGS[key]) {
      const row = getSettingStmt.get(String(key));
      return row ? safeParse(row.value_json, fallback) : structuredClone(fallback);
    },
    getAllSettings() {
      const out = structuredClone(DEFAULT_FORUM_SETTINGS);
      for (const row of allSettingsStmt.all()) {
        if (Object.hasOwn(DEFAULT_FORUM_SETTINGS, row.key)) {
          out[row.key] = safeParse(row.value_json, DEFAULT_FORUM_SETTINGS[row.key]);
        }
      }
      return out;
    },
    setSetting(key, value, actor = "system") {
      if (!Object.hasOwn(DEFAULT_FORUM_SETTINGS, key)) {
        throw new Error(`unknown_setting:${key}`);
      }
      putSettingStmt.run(key, JSON.stringify(value), String(actor || "system").slice(0, 60), Date.now());
      return value;
    },
    modLog({ actor = "system", action, targetType, targetId, detail = {} }) {
      modLogStmt.run(
        Date.now(),
        String(actor || "system").slice(0, 60),
        String(action || "").slice(0, 40),
        String(targetType || "").slice(0, 32),
        String(targetId ?? "").slice(0, 64),
        JSON.stringify(detail ?? {}).slice(0, 4000)
      );
    },
    changelogAudit({ entryId = null, actor = "system", action, diff = {} }) {
      clAuditStmt.run(
        entryId == null ? null : Number(entryId),
        Date.now(),
        String(actor || "system").slice(0, 60),
        String(action || "").slice(0, 40),
        JSON.stringify(diff ?? {}).slice(0, 4000)
      );
    },
    /** Atomic transaction wrapper safe with synchronous node:sqlite. */
    tx(fn) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (err) {
        try {
          db.exec("ROLLBACK");
        } catch {
          /* ignore */
        }
        throw err;
      }
    },
    backup(targetPath) {
      if (file === ":memory:") throw new Error("cannot_backup_memory_db");
      fs.mkdirSync(path.dirname(targetPath), { recursive: true, mode: 0o700 });
      const escaped = String(targetPath).replace(/'/g, "''");
      db.exec(`VACUUM INTO '${escaped}'`);
      try {
        fs.chmodSync(targetPath, 0o600);
      } catch {
        /* ignore */
      }
      return targetPath;
    },
    close() {
      db.close();
    },
  };
}
