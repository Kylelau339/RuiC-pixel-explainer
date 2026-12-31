import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-console-usage-"));
const dbPath = path.join(dir, "one-api.db");
const seedDb = new DatabaseSync(dbPath);

seedDb.exec(`
  CREATE TABLE logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    type INTEGER NOT NULL,
    token_id INTEGER,
    token_name TEXT,
    model_name TEXT,
    quota INTEGER NOT NULL,
    prompt_tokens INTEGER NOT NULL,
    completion_tokens INTEGER NOT NULL,
    use_time INTEGER,
    is_stream INTEGER,
    request_id TEXT,
    other TEXT
  );
`);

const insertLog = seedDb.prepare(`
  INSERT INTO logs (user_id, created_at, type, token_id, token_name, model_name, quota, prompt_tokens, completion_tokens, use_time, is_stream, request_id, other)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

// Peak weekday UTC 02:00 (2026-12-22 Tuesday 10:00 CST) -> peak window
const PEAK_TS = Math.floor(Date.parse("2026-12-22T02:00:00Z") / 1000);
// Off-peak weekday UTC 12:00 (2026-12-22 Tuesday 20:00 CST) -> off-peak window
const OFF_PEAK_TS = Math.floor(Date.parse("2026-12-22T12:00:00Z") / 1000);
// CN public holiday: 2026-10-01 National Day (Thu UTC 02:00 would be peak if not holiday!)
const HOLIDAY_TS = Math.floor(Date.parse("2026-10-01T02:00:00Z") / 1000);

// 1. User 42, DeepSeek Peak, internal eco model scrubbed, 1M miss / 1M hit / 500k out
// Billed: miss 0.15 + hit 0.003 + out 0.30 = $0.453 -> quota = 226500
insertLog.run(
  42, PEAK_TS, 2, 101, "prod-key", "deepseek-v4.1-flash-eco", 226500,
  2_000_000, 500_000, 4, 1, "req_peak_eco",
  JSON.stringify({
    cache_tokens: 1_000_000,
    model_ratio: 0.15,
    completion_ratio: 4,
    cache_ratio: 0.02,
    group_ratio: 0.5,
    frt: 420,
    admin_info: { cd_requested_model: "deepseek-v4.1-flash-eco", cd_upstream_model: "deepseek-v4.1-flash-eco" },
  })
);

// 2. User 42, DeepSeek Off-peak, cache_ratio = 0 (hit-free promo), 1M miss / 1M hit / 0 out
// Billed: 0.075 + 0 + 0 = $0.075 -> quota = 37500
insertLog.run(
  42, OFF_PEAK_TS, 2, 101, "prod-key", "deepseek-v4.1-flash-1214", 37500,
  2_000_000, 0, 3, 0, "req_offpeak_freehit",
  JSON.stringify({
    cache_tokens: 1_000_000,
    model_ratio: 0.15,
    completion_ratio: 4,
    cache_ratio: 0,
    group_ratio: 0.25,
  })
);

// 3. User 42, CN Holiday (must resolve to off_peak even at UTC 02:00!), 1M miss / 0 hit / 0 out
// Billed: 0.075 -> quota = 37500
insertLog.run(
  42, HOLIDAY_TS, 2, 102, "dev-key", "deepseek-v4.1-flash", 37500,
  1_000_000, 0, 2, 1, "req_holiday",
  JSON.stringify({
    cache_tokens: 0,
    model_ratio: 0.15,
    completion_ratio: 4,
    cache_ratio: 0.02,
    group_ratio: 0.25,
  })
);

// 4. User 42, Kimi flat (upstream eco must scrub to kimi-k3.2-flash and NOT count toward official discount!)
// Billed: 1M miss * 0.15 + 1M hit * 0.003 = $0.153 -> quota = 76500
insertLog.run(
  42, OFF_PEAK_TS + 60, 2, 102, "dev-key", "kimi-k3.2-flash-eco", 76500,
  2_000_000, 0, 5, 1, "req_kimi",
  JSON.stringify({
    cache_tokens: 1_000_000,
    model_ratio: 0.3,
    completion_ratio: 4,
    cache_ratio: 0.02,
    group_ratio: 0.25,
    admin_info: { cd_upstream_model: "kimi-k3.2-flash-eco" },
  })
);

// 5. User 42, Pass-waived row (must be excluded from billed cash totals!)
insertLog.run(
  42, OFF_PEAK_TS + 120, 2, 101, "prod-key", "deepseek-v4.1-flash-eco", 500000,
  500_000, 100_000, 2, 1, "req_pass_waived",
  JSON.stringify({
    cache_tokens: 100_000,
    model_ratio: 0.15,
    completion_ratio: 4,
    cache_ratio: 0.02,
    group_ratio: 0.5,
  })
);

// 6. User 42, Formula-injection token name for CSV check
insertLog.run(
  42, OFF_PEAK_TS + 180, 2, 103, "=CMD|' /C calc'!A0", "deepseek-v4.1-flash", 5000,
  10_000, 1_000, 1, 0, "req_csv_inj",
  JSON.stringify({ cache_tokens: 0, model_ratio: 0.15, completion_ratio: 4, cache_ratio: 0.02, group_ratio: 0.25 })
);

// 7. User 99 (OTHER USER — must NEVER appear for user 42!)
insertLog.run(
  99, PEAK_TS, 2, 999, "secret-other-user", "deepseek-v4.1-flash", 9_999_999,
  1_000_000, 1_000_000, 1, 0, "req_other_user",
  JSON.stringify({ cache_tokens: 0, model_ratio: 0.15, completion_ratio: 4, cache_ratio: 0.02, group_ratio: 0.5 })
);

seedDb.close();

const {
  getUserUsageSummary,
  getUserUsageRequests,
  exportUserUsageCsv,
  clearUsageCache,
  closeUsageDb,
  csvSafeCell,
  MAX_SUMMARY_ROWS,
} = await import("./console-usage.js");
const MAX_CSV_ROWS = 10_000;

const passIds = new Set(["5", "req_pass_waived"]);
const nowMs = Date.parse("2026-12-23T08:00:00Z");

try {
  // 1. Summary over 90d (includes holiday row 3 from Oct 1)
  const summary = await getUserUsageSummary(
    "cd_uid_42",
    { range: "90d" },
    { dbPath, nowMs, passLogIds: passIds, noCache: true }
  );
  assert.equal(summary.ok, true);
  assert.equal(summary.source, "sqlite");
  assert.equal(summary.totals.requests, 6, "user 42 has 6 rows; user 99 excluded");
  assert.equal(summary.totals.pass_waived_requests, 1);
  assert.ok(Math.abs(summary.totals.pass_waived_usd - 1.0) < 1e-6);

  // Zero internal ID leaks anywhere in JSON
  const summaryJson = JSON.stringify(summary);
  assert.equal(/-eco|-1214/.test(summaryJson), false, "no internal model IDs leaked");
  assert.equal(/secret-other-user|req_other_user/.test(summaryJson), false, "no cross-user leak");

  // Only 2 public models present
  const models = summary.by_model.map((m) => m.model).sort();
  assert.deepEqual(models, ["deepseek-v4.1-flash", "kimi-k3.2-flash"]);

  // Exact official math for DeepSeek rows (rows 1, 2, 3, 6; excludes Kimi row 4 & pass row 5):
  // Row 1 (peak): billed $0.453; official = 0.30 + 0.006 + 0.60 = $0.906
  // Row 2 (off_peak, hit free): billed $0.075; official = 0.15 + 0.003 = $0.153
  // Row 3 (CN holiday -> off_peak): billed $0.075; official = $0.150
  // Row 6 (off_peak tiny): billed $0.010; official = 0.0015 + 0.0006 = $0.0021 (clamped >= 0 saved)
  // Kimi row 4 billed: $0.153 (excluded from official comparison!)
  const expectedBilled = 0.453 + 0.075 + 0.075 + 0.153 + 0.010;
  assert.ok(Math.abs(summary.totals.billed_usd - expectedBilled) < 1e-5, `billed=${summary.totals.billed_usd}`);
  assert.ok(Math.abs(summary.totals.billed_deep - expectedBilled * 10) < 1e-3);

  const expectedDsOfficial = 0.906 + 0.153 + 0.150 + 0.0021;
  assert.ok(
    Math.abs(summary.savings.deepseek_official_usd - expectedDsOfficial) < 1e-4,
    `official=${summary.savings.deepseek_official_usd} expected=${expectedDsOfficial}`
  );
  // Row 2 promo hit-free saved: 1M * $0.0015/1M = $0.0015
  assert.ok(Math.abs(summary.savings.promo_free_hit_saved_usd - 0.0015) < 1e-6);

  // Kimi bucket has official = 0 (never claims unverified official discount)
  const kimiBucket = summary.by_model.find((m) => m.model === "kimi-k3.2-flash");
  assert.equal(kimiBucket.deepseek_official_usd, 0);
  assert.ok(kimiBucket.saved_vs_nocache_usd > 0.14, "Kimi cache savings vs no-cache computed");

  // 2. Per-request breakdown & filters + cross-user isolation
  const reqs = await getUserUsageRequests(
    "cd_uid_42",
    { range: "90d", model: "kimi-k3.2-flash", cache: "hit" },
    { dbPath, nowMs, passLogIds: passIds }
  );
  assert.equal(reqs.ok, true);
  assert.equal(reqs.total, 1);
  assert.equal(reqs.items[0].model, "kimi-k3.2-flash");
  assert.equal(reqs.items[0].window, "flat");
  assert.equal(reqs.items[0].official_usd, null);

  const reqHoliday = await getUserUsageRequests(
    "cd_uid_42",
    { range: "custom", from: "2026-10-01", to: "2026-10-01" },
    { dbPath, nowMs, passLogIds: passIds }
  );
  assert.equal(reqHoliday.total, 1);
  assert.equal(reqHoliday.items[0].window, "off_peak", "CN holiday resolves to off_peak");

  const reqPass = await getUserUsageRequests(
    "cd_uid_42",
    { range: "7d", token_id: "101" },
    { dbPath, nowMs, passLogIds: passIds }
  );
  const passRow = reqPass.items.find((r) => r.request_id === "req_pass_waived");
  assert.equal(passRow.billing_source, "pass");
  assert.equal(passRow.total_usd, 0);
  assert.equal(passRow.pass_equivalent_usd, 1);

  // User 99 cannot see user 42 rows
  const reqOther = await getUserUsageRequests("cd_uid_99", { range: "90d" }, { dbPath, nowMs });
  assert.equal(reqOther.total, 1);
  assert.equal(reqOther.items[0].request_id, "req_other_user");

  // 3. CSV export + formula injection neutralization + BOM
  assert.equal(csvSafeCell("=SUM(A1)"), "'=SUM(A1)");
  assert.equal(csvSafeCell("+1"), "'+1");
  assert.equal(csvSafeCell("-1"), "'-1");
  assert.equal(csvSafeCell("@cmd"), "'@cmd");
  const exported = await exportUserUsageCsv(
    "cd_uid_42",
    { range: "90d" },
    { dbPath, nowMs, passLogIds: passIds, skipRateLimit: true }
  );
  assert.equal(exported.ok, true);
  assert.equal(exported.row_count, 6);
  assert.equal(exported.csv.startsWith("\uFEFF"), true);
  assert.equal(exported.csv.includes("'=CMD|"), true, "formula cell neutralized");
  assert.equal(/-eco|-1214/.test(exported.csv), false, "zero internal IDs in CSV");

  // 4. Graceful fallback when SQLite unmounted
  const fb = await getUserUsageSummary(
    "cd_uid_42",
    { range: "7d" },
    {
      dbPath: path.join(dir, "missing.db"),
      nowMs,
      username: "alice",
      noCache: true,
      fetchLogsFallback: async () => ({
        ok: true,
        items: [
          {
            id: 77,
            user_id: 42,
            created_at: PEAK_TS,
            model_name: "deepseek-v4.1-flash-eco",
            quota: 50000,
            prompt_tokens: 100000,
            completion_tokens: 20000,
            use_time: 2,
            other: JSON.stringify({ cache_tokens: 0, model_ratio: 0.15, completion_ratio: 4, cache_ratio: 0.02, group_ratio: 0.5 }),
          },
        ],
      }),
    }
  );
  assert.equal(fb.ok, true);
  assert.equal(fb.source, "api_fallback");
  assert.equal(fb.totals.requests, 1);
  assert.equal(fb.by_model[0].model, "deepseek-v4.1-flash");

  // 5. Spoofed/missing session rejected
  const unauth = await getUserUsageSummary("", { range: "7d" }, { dbPath });
  assert.equal(unauth.ok, false);
  assert.equal(unauth.status, 401);

  // 6. Summary stays complete for a normal user and stops at the row cap.
  assert.equal(MAX_SUMMARY_ROWS, 20_000);
  assert.equal(summary.truncated, false);
  const bulkDb = new DatabaseSync(dbPath);
  const bulkInsert = bulkDb.prepare(`
    INSERT INTO logs (user_id, created_at, type, token_id, token_name, model_name, quota, prompt_tokens, completion_tokens, use_time, is_stream, request_id, other)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  bulkDb.exec("BEGIN");
  for (let i = 0; i < MAX_SUMMARY_ROWS; i += 1) {
    bulkInsert.run(
      77, PEAK_TS + i, 2, 1, "bulk", "deepseek-v4.1-flash", 500,
      1000, 100, 1, 0, `bulk_${i}`,
      JSON.stringify({ cache_tokens: 0, model_ratio: 0.15, completion_ratio: 4, cache_ratio: 0.02, group_ratio: 0.5 })
    );
  }
  bulkDb.exec("COMMIT");
  bulkDb.close();
  clearUsageCache();
  closeUsageDb();
  const capped = await getUserUsageSummary("cd_uid_77", { range: "90d" }, { dbPath, nowMs, noCache: true });
  assert.equal(capped.ok, true);
  assert.equal(capped.truncated, true);
  assert.equal(capped.totals.requests, MAX_SUMMARY_ROWS);

  // 7. Filtered CSV still finds older cache hits after the export row cap.
  const csvDb = new DatabaseSync(dbPath);
  const csvInsert = csvDb.prepare(`
    INSERT INTO logs (user_id, created_at, type, token_id, token_name, model_name, quota, prompt_tokens, completion_tokens, use_time, is_stream, request_id, other)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  csvDb.exec("BEGIN");
  for (let i = 0; i < 3; i += 1) {
    csvInsert.run(
      88, PEAK_TS + i, 2, 1, "csv", "deepseek-v4.1-flash", 500,
      1000, 100, 1, 0, `csv_hit_${i}`,
      JSON.stringify({ cache_tokens: 400, model_ratio: 0.15, completion_ratio: 4, cache_ratio: 0.02, group_ratio: 0.5 })
    );
  }
  for (let i = 0; i < MAX_CSV_ROWS; i += 1) {
    csvInsert.run(
      88, PEAK_TS + 100 + i, 2, 1, "csv", "deepseek-v4.1-flash", 500,
      1000, 100, 1, 0, `csv_miss_${i}`,
      JSON.stringify({ cache_tokens: 0, model_ratio: 0.15, completion_ratio: 4, cache_ratio: 0.02, group_ratio: 0.5 })
    );
  }
  csvDb.exec("COMMIT");
  csvDb.close();
  clearUsageCache();
  closeUsageDb();
  const hitCsv = await exportUserUsageCsv(
    "cd_uid_88",
    { range: "90d", cache: "hit" },
    { dbPath, nowMs, skipRateLimit: true }
  );
  assert.equal(hitCsv.ok, true);
  assert.equal(hitCsv.row_count, 3);
  assert.equal(hitCsv.csv.includes("csv_hit_0"), true);
  assert.equal(hitCsv.csv.includes("csv_miss_0"), false);

  console.log("console-usage.test ok");
} finally {
  clearUsageCache();
  closeUsageDb();
  fs.rmSync(dir, { recursive: true, force: true });
}
