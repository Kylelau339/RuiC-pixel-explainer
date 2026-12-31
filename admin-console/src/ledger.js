import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { cloneSource, ECO_MODEL, KIMI_ECO, KIMI_PUBLIC, LOCKED, PUBLIC_MODEL, QUOTA_PER_DEEP, isInternalModel, routeOf } from "./config.js";
import { annotateEcoLogs } from "./log-eco.js";
import { createRouteMix, createUsageIndex } from "./usage.js";
import { HttpError, iso, num, parseJson, readJsonFile, redact, ttlCache, userIdOf } from "./util.js";

const J = (p) => `json_extract(CASE WHEN json_valid(other) THEN other ELSE '{}' END, '$.${p}')`;

/** Read-only view of the New API ledger and the pay sidecar's records. */
export function openLedger(cfg, store = null) {
  let db = null;
  let inode = null;
  let frozen = false;
  const cache = ttlCache(15000);

  function conn() {
    let stat;
    try {
      stat = fs.statSync(cfg.ledgerDb);
    } catch {
      throw new HttpError(503, "ledger_unavailable", "無法讀取 New API 帳本資料庫");
    }
    if (db && inode === stat.ino && !(frozen && fs.existsSync(`${cfg.ledgerDb}-wal`))) return db;
    try { db?.close(); } catch {}
    db = null;
    const open = (target) => {
      const c = new DatabaseSync(target, { readOnly: true });
      try {
        c.exec("PRAGMA busy_timeout = 5000; PRAGMA query_only = ON;");
        c.prepare("SELECT 1 FROM sqlite_master LIMIT 1").get();
        return c;
      } catch (e) { c.close(); throw e; }
    };
    frozen = false;
    try {
      db = open(cfg.ledgerDb);
    } catch (e) {
      // A read-only mount cannot create WAL files while New API is stopped.
      if (fs.existsSync(`${cfg.ledgerDb}-wal`)) throw e;
      const url = pathToFileURL(cfg.ledgerDb);
      url.searchParams.set("immutable", "1");
      db = open(url);
      frozen = true;
    }
    inode = stat.ino;
    return db;
  }
  const all = (sql, ...args) => conn().prepare(sql).all(...args);
  const one = (sql, ...args) => conn().prepare(sql).get(...args);
  const hasTable = (t) => Boolean(one("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name=?", t));

  const pay = (name, fallback = {}) => readJsonFile(path.join(cfg.payDataDir, name), fallback);
  /** Refunds move money, so an unreadable file is an error rather than an empty list. */
  function payRefunds() {
    const file = path.join(cfg.payDataDir, "refunds.json");
    const raw = readJsonFile(file, null);
    if (raw === null) {
      try { fs.statSync(file); } catch (e) { if (e.code === "ENOENT") return {}; }
      throw new HttpError(409, "refunds_unreadable", "退款紀錄檔無法讀取");
    }
    return raw.refunds || {};
  }
  const payStamp = (names) => names.map((n) => { try { const s = fs.statSync(path.join(cfg.payDataDir, n)); return `${s.mtimeMs}:${s.size}:${s.ino}`; } catch { return "-"; } }).join("|");
  const conf = (name, fallback = null) => readJsonFile(path.join(cfg.configDir, name), fallback);

  function options() {
    return cache.get("options", () => {
      const keys = [
        "GroupRatio", "ModelRatio", "CompletionRatio", "CacheRatio", "RetryTimes",
        "AutomaticRetryStatusCodes", "AutomaticDisableChannelEnabled", "AutomaticDisableStatusCodes",
        "AutomaticEnableChannelEnabled", "ModelRequestRateLimitEnabled", "ModelRequestRateLimitCount",
        "ModelRequestRateLimitSuccessCount", "ModelRequestRateLimitGroup", "ModelRequestRateLimitDurationMinutes",
        "RegisterEnabled", "AutomaticDisableKeywords", "ChannelDisableThreshold",
        "UserUsableGroups", "group_ratio_setting.group_special_usable_group",
      ];
      const rows = all(`SELECT key, value FROM options WHERE key IN (${keys.map(() => "?").join(",")})`, ...keys);
      return Object.fromEntries(rows.map((r) => [r.key, r.value]));
    });
  }
  const optionMap = (key) => parseJson(options()[key], {});

  /** Groups a customer may pin a token to, as New API's GetUserUsableGroups computes them. */
  function usableGroups(userGroup) {
    const o = options();
    const set = new Set(Object.keys(o.UserUsableGroups == null ? { default: 1, vip: 1 } : parseJson(o.UserUsableGroups, {})));
    const special = parseJson(o["group_ratio_setting.group_special_usable_group"], {})[userGroup] || {};
    for (const g of Object.keys(special)) {
      if (g.startsWith("-:")) set.delete(g.slice(2));
      else set.add(g.startsWith("+:") ? g.slice(2) : g);
    }
    if (userGroup) set.add(userGroup);
    const ratios = optionMap("GroupRatio");
    return [...set].filter((g) => g === "auto" || Object.hasOwn(ratios, g));
  }

  function channels() {
    const abilities = new Map(
      all("SELECT channel_id, SUM(enabled) AS on_count, COUNT(*) AS total, MAX(priority) AS priority, MAX(weight) AS weight FROM abilities GROUP BY channel_id").map((r) => [r.channel_id, r]),
    );
    const rows = all(`SELECT id, type, status, name, weight, created_time, test_time, response_time, base_url, models, "group",
        used_quota, model_mapping, priority, auto_ban, other_info, tag, remark, test_model, setting, settings, param_override, header_override FROM channels ORDER BY priority DESC, id`)
      .map((c) => {
        const info = parseJson(c.other_info, {});
        let host = "";
        try { host = new URL(c.base_url).host; } catch {}
        const ab = abilities.get(c.id);
        return {
          id: c.id,
          type: c.type,
          name: c.name || `channel ${c.id}`,
          tag: c.tag || "",
          remark: c.remark || "",
          host,
          baseUrl: c.base_url || "",
          status: c.status,
          state: c.status === 1 ? "active" : c.status === 3 ? "auto_disabled" : "disabled",
          reason: redact(info.status_reason || ""),
          statusAt: iso(info.status_time || null),
          resetAt: iso(info.reset_at || null),
          testModel: c.test_model || "",
          setting: c.setting || "",
          settings: c.settings || "",
          paramOverride: c.param_override || "",
          headerOverride: redact(c.header_override || ""),
          priority: c.priority || 0,
          weight: c.weight || 0,
          // Without the memory cache New API routes by the abilities table.
          routePriority: ab ? ab.priority || 0 : c.priority || 0,
          routeWeight: ab ? ab.weight || 0 : c.weight || 0,
          autoBan: Boolean(c.auto_ban),
          models: String(c.models || "").split(",").filter(Boolean),
          groups: String(c.group || "").split(",").filter(Boolean),
          mapping: parseJson(c.model_mapping, {}),
          usedUsd: (c.used_quota || 0) / LOCKED.quotaPerUsd,
          testAt: iso(c.test_time || null),
          responseMs: c.response_time || 0,
          createdAt: iso(c.created_time || null),
          abilitiesOn: ab?.on_count || 0,
          abilitiesTotal: ab?.total || 0,
          sourceId: cloneSource(c.tag) || null,
          cloneId: null,
        };
      });
    const byId = new Map(rows.map((c) => [c.id, c]));
    for (const c of rows) {
      const src = c.sourceId && byId.get(c.sourceId);
      if (src && !src.sourceId) src.cloneId = c.id;
    }
    return rows;
  }

  /** Clone channel id → source channel id. Remembered after deletion so old logs stay with their account. */
  let clones = { at: 0, map: new Map() };
  function cloneMap(force = false) {
    if (!force && Date.now() - clones.at < 5000) return clones.map;
    const saved = store ? store.doc("channel_clones", {}) : Object.fromEntries(clones.map);
    const map = new Map(Object.entries(saved).map(([k, v]) => [Number(k), v]));
    let dirty = false;
    for (const c of all("SELECT id, tag FROM channels")) {
      const src = cloneSource(c.tag);
      if (src && map.get(c.id) !== src) { map.set(c.id, src); dirty = true; }
      else if (!src && map.has(c.id)) { map.delete(c.id); dirty = true; }
    }
    if (dirty && store) store.putDoc("channel_clones", Object.fromEntries(map));
    clones = { at: Date.now(), map };
    return map;
  }
  const sourceOf = (cid) => cloneMap().get(Number(cid)) || cid;

  const channelKeyPrints = () => new Map(all("SELECT id, key FROM channels").map((c) => [c.id, createHash("sha256").update(String(c.key || "")).digest("hex").slice(0, 16)]));
  const tokenFingerprints = () => new Map(all("SELECT id, key FROM tokens WHERE deleted_at IS NULL").map((t) => [createHash("sha256").update(String(t.key || "")).digest("hex").slice(0, 24), t.id]));

  function mapUser(u) {
    return {
      id: u.id,
      username: u.username,
      displayName: u.display_name || "",
      email: u.email || "",
      role: u.role,
      status: u.status === 1 ? "active" : "disabled",
      group: u.group || "default",
      remark: u.remark || "",
      balanceDeep: (u.quota || 0) / QUOTA_PER_DEEP,
      balanceUsd: (u.quota || 0) / LOCKED.quotaPerUsd,
      usedDeep: (u.used_quota || 0) / QUOTA_PER_DEEP,
      requests: u.request_count || 0,
      inviterId: u.inviter_id || null,
      affCount: u.aff_count || 0,
      createdAt: iso(u.created_at || null),
      lastLoginAt: iso(u.last_login_at || null),
    };
  }
  const USER_COLS = `id, username, display_name, email, role, status, "group", remark, quota, used_quota, request_count, inviter_id, aff_count, created_at, last_login_at`;
  const users = () => all(`SELECT ${USER_COLS} FROM users WHERE deleted_at IS NULL ORDER BY id DESC`).map(mapUser);
  const user = (uid) => {
    const r = one(`SELECT ${USER_COLS} FROM users WHERE id = ? AND deleted_at IS NULL`, Number(uid));
    return r ? mapUser(r) : null;
  };
  const deletedUsers = () => all(`SELECT ${USER_COLS} FROM users WHERE deleted_at IS NOT NULL`).map(mapUser);
  const userIndex = () => cache.get("userIndex", () => new Map(users().map((u) => [u.id, u])));

  function tokens({ userId, q = "", limit = 100, offset = 0 } = {}) {
    const where = ["t.deleted_at IS NULL"];
    const args = [];
    if (userId) { where.push("t.user_id = ?"); args.push(Number(userId)); }
    if (q) { where.push("(t.name LIKE ? OR u.username LIKE ?)"); args.push(`%${q}%`, `%${q}%`); }
    const w = where.join(" AND ");
    const total = one(`SELECT COUNT(*) AS n FROM tokens t LEFT JOIN users u ON u.id = t.user_id WHERE ${w}`, ...args).n;
    const items = all(`SELECT t.id, t.user_id, u.username, t.name, t.status, t.created_time, t.accessed_time, t.expired_time,
        t.remain_quota, t.unlimited_quota, t.used_quota, t."group", t.model_limits_enabled, t.model_limits, t.allow_ips, u.role, t.key AS rawkey
        FROM tokens t LEFT JOIN users u ON u.id = t.user_id WHERE ${w} ORDER BY t.accessed_time DESC, t.id DESC LIMIT ? OFFSET ?`,
      ...args, limit, offset).map((t) => ({
      id: t.id,
      userId: t.user_id,
      username: t.username || "",
      name: t.name,
      hint: `sk-…${String(t.rawkey || "").slice(-4)}`,
      protected: cfg.protectedTokens.some((p) => String(t.name || "").startsWith(p)),
      status: t.status === 1 ? "active" : t.status === 3 ? "expired" : t.status === 4 ? "exhausted" : "disabled",
      createdAt: iso(t.created_time || null),
      accessedAt: iso(t.accessed_time || null),
      expiresAt: t.expired_time > 0 ? iso(t.expired_time) : null,
      unlimited: Boolean(t.unlimited_quota),
      remainDeep: (t.remain_quota || 0) / QUOTA_PER_DEEP,
      usedDeep: (t.used_quota || 0) / QUOTA_PER_DEEP,
      group: t.group || "",
      models: t.model_limits_enabled ? String(t.model_limits || "").split(",").filter((m) => m && m !== ECO_MODEL) : [],
      allowIps: t.allow_ips || "",
      manageable: (t.role ?? 0) < 10 || String(t.user_id) === cfg.newApiUserId,
    }));
    return { total, items };
  }

  function redemptions() {
    return all(`SELECT r.id, r.key, r.status, r.name, r.quota, r.created_time, r.redeemed_time, r.used_user_id, r.expired_time, u.username
      FROM redemptions r LEFT JOIN users u ON u.id = r.used_user_id WHERE r.deleted_at IS NULL ORDER BY r.id DESC LIMIT 500`)
      .map((r) => ({
        id: r.id,
        code: r.key,
        name: r.name,
        deep: (r.quota || 0) / QUOTA_PER_DEEP,
        status: r.status === 3 || r.used_user_id ? "used" : r.status === 2 ? "revoked" : r.expired_time > 0 && r.expired_time <= Date.now() / 1000 ? "expired" : "unused",
        createdAt: iso(r.created_time || null),
        usedAt: iso(r.redeemed_time || null),
        usedBy: r.used_user_id || null,
        usedByName: r.username || "",
        expiresAt: r.expired_time > 0 ? iso(r.expired_time) : null,
      }));
  }

  /** Hourly eco share from New API perf metrics, used for older logs that lost the eco marker. */
  function ecoShareByHour(start, end) {
    const map = new Map();
    if (!hasTable("perf_metrics")) return map;
    const rows = all(`SELECT bucket_ts, model_name, SUM(request_count) AS n, SUM(output_tokens) AS out FROM perf_metrics
      WHERE bucket_ts >= ? AND bucket_ts < ? GROUP BY bucket_ts, model_name`, Math.floor(start / 3600) * 3600, end);
    const acc = new Map();
    for (const r of rows) {
      if (r.model_name && !isInternalModel(r.model_name)) continue;
      const a = acc.get(r.bucket_ts) || { eco: 0, total: 0 };
      const w = r.out > 0 ? r.out : r.n;
      a.total += w;
      if (routeOf(r.model_name) === "eco") a.eco += w;
      acc.set(r.bucket_ts, a);
    }
    for (const [k, a] of acc) if (a.total > 0) map.set(k, a.eco / a.total);
    return map;
  }

  function logWhere({ type, userId, channel, model, q = "", start = 0, end = 4e9, minSec, maxSec, error, status, exclude = [], flag } = {}) {
    const where = ["created_at >= ?", "created_at < ?"];
    const args = [start, end];
    if (type) { where.push("type = ?"); args.push(Number(type)); }
    if (userId) { where.push("user_id = ?"); args.push(Number(userId)); }
    if (exclude.length) { where.push(`user_id NOT IN (${exclude.map(() => "?").join(",")})`); args.push(...exclude); }
    if (channel) {
      const ids = [Number(channel), ...[...cloneMap()].filter(([, src]) => src === Number(channel)).map(([kid]) => kid)];
      where.push(`channel_id IN (${ids.map(() => "?").join(",")})`); args.push(...ids);
    }
    if (q) { where.push("(username LIKE ? OR token_name LIKE ? OR request_id = ? OR content LIKE ?)"); args.push(`%${q}%`, `%${q}%`, q, `%${q}%`); }
    if (model) {
      if (model === PUBLIC_MODEL) { where.push("(model_name = ? OR model_name LIKE ?)"); args.push(PUBLIC_MODEL, `${PUBLIC_MODEL}-%`); }
      else if (model === KIMI_PUBLIC) { where.push("model_name IN (?, ?)"); args.push(KIMI_PUBLIC, KIMI_ECO); }
      else { where.push("model_name = ?"); args.push(String(model)); }
    }
    if (minSec != null) { where.push("use_time >= ?"); args.push(minSec); }
    if (maxSec != null) { where.push("use_time <= ?"); args.push(maxSec); }
    if (error) { where.push(`${J("error_code")} = ?`); args.push(error); }
    if (status) { where.push(`${J("status_code")} = ?`); args.push(Number(status)); }
    if (flag === "retried") where.push(`json_array_length(${J("admin_info.use_channel")}) > 1`);
    if (flag === "stream") where.push(`${J("stream_status.status")} = 'error'`);
    return { w: where.join(" AND "), args };
  }

  function logs({ limit = 50, offset = 0, sort, ...filter } = {}) {
    const { w, args } = logWhere(filter);
    const names = new Map(channels().map((c) => [c.id, c.name]));
    const order = sort === "slow" ? "use_time DESC, id DESC" : "created_at DESC, id DESC";
    const total = one(`SELECT COUNT(*) AS n FROM logs WHERE ${w}`, ...args).n;
    const items = all(`SELECT id, user_id, created_at, type, content, username, token_name, model_name, quota, prompt_tokens,
        completion_tokens, use_time, is_stream, channel_id, "group", request_id, other, ip, token_id, upstream_request_id FROM logs WHERE ${w}
        ORDER BY ${order} LIMIT ? OFFSET ?`, ...args, limit, offset).map((l) => {
      const o = parseJson(l.other, {});
      const asked = o.admin_info?.cd_requested_model || o.response_model?.requested_model || "";
      const requested = asked || (l.model_name !== PUBLIC_MODEL && isInternalModel(l.model_name) ? l.model_name : "");
      const pub = l.model_name ? api.usage.publicOf(l.model_name, asked, o.admin_info?.cd_upstream_model || o.upstream_model_name || "") : "";
      const cacheTok = Math.min(num(l.prompt_tokens), num(o.cache_tokens));
      return {
        id: l.id,
        at: iso(l.created_at),
        type: l.type,
        userId: l.user_id,
        username: l.username,
        token: l.token_name,
        model: l.model_name,
        publicModel: pub,
        route: pub && pub !== PUBLIC_MODEL ? "model" : requested ? routeOf(requested) : "",
        tokenId: l.token_id || null,
        ip: l.ip || "",
        upstreamRequestId: l.upstream_request_id || "",
        cacheDeep: l.type === 2 ? (cacheTok * num(o.model_ratio) * num(o.cache_ratio) * num(o.group_ratio)) / QUOTA_PER_DEEP : 0,
        upstreamModel: o.admin_info?.cd_upstream_model || o.upstream_model_name || o.response_model?.upstream_model || "",
        channel: l.channel_id,
        sourceChannel: sourceOf(l.channel_id),
        channelName: names.get(sourceOf(l.channel_id)) || "",
        tries: Array.isArray(o.admin_info?.use_channel) ? o.admin_info.use_channel.map(Number) : [],
        streamError: o.stream_status?.status === "error" ? redact(String(o.stream_status.end_error || o.stream_status.end_reason || "error")).slice(0, 200) : null,
        group: l.group,
        deep: (l.quota || 0) / QUOTA_PER_DEEP,
        prompt: l.prompt_tokens,
        completion: l.completion_tokens,
        cache: num(o.cache_tokens),
        seconds: l.use_time,
        ttftMs: num(o.frt, -1) > 0 ? o.frt : null,
        stream: Boolean(l.is_stream),
        requestId: l.request_id,
        content: redact(l.content || "").slice(0, 400),
        statusCode: o.status_code || null,
        errorCode: o.error_code || "",
        ratios: l.type === 2 ? { model: o.model_ratio, completion: o.completion_ratio, cache: o.cache_ratio, group: o.group_ratio } : null,
        createdAt: l.created_at,
      };
    });
    // Pass the caller's range through. An omitted range means the rows on this
    // response, not all history. range=all still supplies start 0.
    annotateEcoLogs(items, { ledger: api, store, routeMixDir: cfg.routeMixDir, start: filter.start, end: filter.end });
    return { total, items };
  }

  function orders() {
    const raw = pay("orders.json", { orders: [] });
    const list = Array.isArray(raw) ? raw : raw.orders || [];
    const rows = list.map((o) => ({ ...o, uid: userIdOf(o.userId) }));
    for (const o of rows) {
      if (o.relatedOrderId || !["first_topup_bonus", "invitee_first_topup"].includes(o.rail) || !o.uid) continue;
      const paid = rows.filter((x) => x.uid === o.uid && x.status === "paid" && (x.rail === "opcpay" || x.rail === "stripe"));
      const at = Date.parse(o.createdAt || "") || 0;
      const cross = paid.find((x) => x.inviteCrossingSnapshot && num(x.inviteCrossingSnapshot.paidBeforeDeep) < 50 && num(x.inviteCrossingSnapshot.paidAfterDeep) >= 50);
      const prior = paid.filter((x) => !at || (Date.parse(x.createdAt || "") || 0) <= at + 5000).sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))[0];
      const hit = cross || prior;
      if (hit) o.relatedOrderId = hit.id;
    }
    return rows;
  }

  function intents() {
    const raw = pay("intents.json", { intents: {} });
    return Object.values(raw.intents || {});
  }

  function instance() {
    if (!hasTable("system_instances")) return null;
    const r = one("SELECT node_name, info, started_at, last_seen_at FROM system_instances ORDER BY last_seen_at DESC LIMIT 1");
    if (!r) return null;
    const info = parseJson(r.info, {});
    return {
      node: r.node_name,
      version: info.runtime?.version || "",
      startedAt: iso(r.started_at),
      lastSeenAt: iso(r.last_seen_at),
      cpu: info.resources?.cpu?.usage_percent ?? null,
      memory: info.resources?.memory?.usage_percent ?? null,
      disk: info.resources?.storage?.used_percent ?? null,
      diskFreeGb: info.resources?.storage ? info.resources.storage.free_bytes / 1e9 : null,
    };
  }

  function perf(start, end) {
    if (!hasTable("perf_metrics")) return [];
    return all(`SELECT model_name AS model, bucket_ts AS hour, SUM(request_count) AS requests, SUM(success_count) AS success,
        SUM(total_latency_ms) AS latency, SUM(ttft_sum_ms) AS ttft, SUM(ttft_count) AS ttftN, SUM(output_tokens) AS output,
        SUM(generation_ms) AS gen FROM perf_metrics WHERE bucket_ts >= ? AND bucket_ts < ? GROUP BY model_name, bucket_ts ORDER BY bucket_ts`,
      Math.floor(start / 3600) * 3600, end);
  }

  function logStats(filter = {}) {
    const { w, args } = logWhere(filter);
    const start = filter.start || 0, end = filter.end || 4e9;
    const r = one(`SELECT SUM(type = 2) AS requests, SUM(type = 5) AS errors, SUM(CASE WHEN type = 2 THEN quota ELSE 0 END) AS quota,
      SUM(CASE WHEN type = 2 THEN prompt_tokens + completion_tokens ELSE 0 END) AS tokens, COUNT(DISTINCT CASE WHEN type = 2 THEN user_id END) AS users
      FROM logs WHERE ${w}`, ...args);
    const mins = Math.max(1, (Math.min(end, Date.now() / 1000) - start) / 60);
    return { requests: r.requests || 0, errors: r.errors || 0, deep: (r.quota || 0) / QUOTA_PER_DEEP, tokens: r.tokens || 0, users: r.users || 0, rpm: start ? (r.requests || 0) / mins : null };
  }

  function ratios(extra = []) {
    const m = optionMap("ModelRatio"), c = optionMap("CompletionRatio"), k = optionMap("CacheRatio");
    return [...new Set([PUBLIC_MODEL, ECO_MODEL, ...extra])].map((model) => ({
      model,
      modelRatio: m[model] ?? null,
      completionRatio: c[model] ?? null,
      cacheRatio: k[model] ?? null,
    }));
  }

  const api = {
    channelKeyPrints, tokenFingerprints, all, one, hasTable, pay, payRefunds, payStamp, conf, options, optionMap, channels, cloneMap, sourceOf, users, deletedUsers, usableGroups, user, userIndex, tokens, redemptions,
    ecoShareByHour, logs, logStats, orders, intents, instance, perf, ratios, J,
    identity: () => (conn(), inode),
    invalidate: () => { cache.clear(); cloneMap(true); api.usage.refresh(true); },
    close: () => { try { db?.close(); } catch {} db = null; },
  };
  api.mix = createRouteMix(cfg.routeMixDir);
  api.usage = createUsageIndex(api, api.mix);
  api.usageBuckets = (start, end, opts = {}) => cache.get(`ub:${start}:${Math.floor(end / 15)}:${opts.userId || ""}:${opts.channel || ""}`, () => api.usage.buckets(start, end, opts));
  return api;
}
