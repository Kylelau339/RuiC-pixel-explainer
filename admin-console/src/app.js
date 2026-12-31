import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { APP_ROOT, ECO_MODEL, LOCKED, UPSTREAM_1214, PUBLIC_MODEL, QUOTA_PER_DEEP } from "./config.js";
import { createActions, amount } from "./actions.js";
import { createAuth, csrfOk, EMAIL_SETUP_COOKIE, readCookie, roleAtLeast } from "./auth.js";
import { createCampaigns } from "./campaigns.js";
import { createFinance } from "./finance.js";
import { createPasses } from "./passes.js";
import { createRefunds } from "./refunds.js";
import { createGateway } from "./gateway.js";
import { openLedger } from "./ledger.js";
import { createLedgerWriter } from "./ledger-writer.js";
import { createMembership } from "./membership.js";
import { createModels } from "./models.js";
import { createRouting } from "./routing.js";
import { createNetwork } from "./network.js";
import { createNotify } from "./notify.js";
import { PROFILE_RE, WORKSPACE_RE } from "./od-quota.js";
import { openStore } from "./store.js";
import { createUpstream, multiplierFor, readScreenshot, sumUsage } from "./upstream.js";
import { HttpError, bad, csv, dayKey, iso, num, parseJson, rangeWindow, redact, round, startOfDay, str, userIdOf } from "./util.js";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "Cross-Origin-Opener-Policy": "same-origin",
};

export function createApp(cfg) {
  const store = openStore(cfg.dataDir);
  const ledger = openLedger(cfg, store);
  const gateway = createGateway(cfg);
  const auth = createAuth(store, cfg);
  const upstream = createUpstream({ cfg, ledger, store });
  const passes = createPasses({ cfg, ledger, gateway });
  const finance = createFinance({ cfg, ledger, store, upstream, passes });
  const network = createNetwork({ cfg, ledger, gateway, upstream });
  const notify = createNotify({ cfg, store });
  const writer = createLedgerWriter(cfg);
  const routing = createRouting({ cfg, gateway });
  const actions = createActions({ cfg, ledger, gateway, writer, upstream, passes, store, routing, modelPricing: (m) => models.pricingOf(m) });
  const models = createModels({ store, ledger, gateway, actions, routing, upstream });
  const membership = createMembership({ cfg, store, ledger, gateway, actions, finance });
  const campaigns = createCampaigns({ cfg, store, ledger, actions, notify });
  const refunds = createRefunds({ store, ledger, gateway, actions, passes });
  const publicDir = path.join(APP_ROOT, "public");

  const AUDIT_TARGET = { pricing: "售價設定", site: "網站設定", routing: "路由閘道", network: "網絡策略", finance: "財務設定", notify: "通知設定", membership: "會員設定", passes: "通行證", broadcast: "客戶郵件", tickets: "客服工單", community: "社群管理", changelog: "更新日誌", checkin: "每日簽到", stripe: "Stripe 費率", email: "郵件引擎" };
  const auditTarget = (action, body, out) => {
    const o = out && typeof out === "object" ? out : {};
    const name = body.name || body.code || body.label || body.group || body.username || o.name || o.code || o.promo?.code || o.label;
    const idv = o.id ?? o.campaign?.id;
    if (name) return str(`${name}${idv != null && String(idv) !== String(name) ? ` (${idv})` : ""}`, 120);
    if (Array.isArray(body.tiers)) return str(body.tiers.map((t) => `${t?.priority}: ${(t?.ids || []).join(",")}`).join(" / "), 120);
    if (Array.isArray(body.ids)) return str(body.ids.join(","), 120);
    if (body.userId) return str(`#${body.userId}`, 120);
    if (idv != null) return String(idv);
    return AUDIT_TARGET[action.split(".")[0]] || "";
  };
  const routes = [];
  /**
   * opts.role: minimum role. opts.live: mutates production systems and needs CD_ADMIN_WRITES.
   * opts.audit: audit action name. opts.before: snapshot recorded before and after.
   * opts.stepUp: requires the operator's TOTP. opts.idem: honours idempotencyKey.
   */
  const route = (method, pattern, handler, opts = {}) => {
    const keys = [];
    const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "$");
    routes.push({ method, re, keys, handler, role: opts.role || (method === "GET" ? "viewer" : "operator"), ...opts });
  };
  const get = (p, h, o) => route("GET", p, h, o);
  const post = (p, h, o) => route("POST", p, h, o);
  const put = (p, h, o) => route("PUT", p, h, o);
  const del = (p, h, o) => route("DELETE", p, h, o);
  const live = (audit, extra = {}) => ({ live: true, audit, ...extra });
  const own = (audit, extra = {}) => ({ audit, ...extra });
  const owner = (extra = {}) => ({ role: "owner", ...extra });

  const page = (q, def = 50) => {
    const limit = Math.min(200, Math.max(1, Math.trunc(num(q.get("limit"), def))));
    const p = Math.max(1, Math.trunc(num(q.get("page"), 1)));
    return { limit, offset: (p - 1) * limit, page: p };
  };
  const isOwner = (session) => roleAtLeast(session.operator.role, "owner");
  const needOwner = (session, msg) => { if (!isOwner(session)) throw new HttpError(403, "forbidden", msg); };
  const who = (session) => session.operator.username;
  const mask = (code) => `${String(code || "").slice(0, 3)}•••`;
  const maskOrder = (o) => (o.kind === "redeem" && o.reference ? { ...o, reference: mask(o.reference), note: String(o.note || "").split(o.reference).join(mask(o.reference)) } : o);
  const maskCredit = (c) => {
    const k = String(c.key || "");
    const cut = k.lastIndexOf(":");
    if (k.startsWith("promo:") && cut > 6) return { ...c, key: `promo:${mask(k.slice(6, cut))}${k.slice(cut)}` };
    if (k.startsWith("redeem:") && cut > 7) return { ...c, key: `${k.slice(0, cut + 1)}${mask(k.slice(cut + 1))}` };
    if (/^(promo|redeem)/.test(k)) return { ...c, key: mask(k) };
    return c;
  };
  const sortRows = (rows, q, keys, def) => {
    const fn = keys[q.get("sort")] || keys[def];
    const dir = q.get("dir") === "asc" ? 1 : -1;
    return rows.sort((a, b) => { const x = fn(a), y = fn(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
  };

  /** Caps how much Deep a non-owner can move per action and per day. */
  async function spend(session, action, deep, fn) {
    const d = Math.abs(num(deep));
    if (!isOwner(session)) {
      if (d > cfg.operatorMaxDeep) throw new HttpError(403, "cap_exceeded", `單次超過 ${cfg.operatorMaxDeep} Deep 需要擁有者操作`);
      const since = startOfDay(Math.floor(Date.now() / 1000)) * 1000;
      const used = store.db.prepare("SELECT COALESCE(SUM(deep), 0) AS d FROM spend WHERE operator = ? AND at >= ?").get(who(session), since).d;
      if (used + d > cfg.operatorDailyDeep) throw new HttpError(403, "cap_exceeded", `今日已使用 ${round(used, 2)} Deep，超過每日上限 ${cfg.operatorDailyDeep} Deep`);
    }
    const r = store.db.prepare("INSERT INTO spend(at, operator, action, deep) VALUES (?, ?, ?, ?)").run(Date.now(), who(session), action, d);
    try { return await fn(); } catch (e) {
      if (e.status && e.status < 500) store.db.prepare("DELETE FROM spend WHERE id = ?").run(r.lastInsertRowid);
      throw e;
    }
  }

  const userSnap = ({ params }) => { const u = ledger.user(params.id); return u && { username: u.username, status: u.status, group: u.group, balanceDeep: round(u.balanceDeep, 2), displayName: u.displayName, remark: u.remark }; };
  const channelSnap = ({ params }) => { const c = ledger.channels().find((x) => x.id === Number(params.id)); return c && { name: c.name, state: c.state, priority: c.routePriority, weight: c.routeWeight, models: c.models, groups: c.groups, mapping: c.mapping, baseUrl: c.baseUrl, tag: c.tag }; };
  const tokenSnap = ({ params }) => { const t = ledger.one(`SELECT name, status, expired_time, remain_quota, unlimited_quota, "group", model_limits, allow_ips FROM tokens WHERE id = ? AND deleted_at IS NULL`, Number(params.id)); return t ? { ...t } : null; };
  const pricingSnap = () => { const p = ledger.conf("pricing.json", {}) || {}; return { peak: p.standard?.peak?.group_ratio, offPeak: p.standard?.off_peak?.group_ratio, promo: p.promo?.group_ratio, headline: p.headline?.["zh-Hant"] }; };
  const siteSnap = () => { const s = ledger.conf("site.json", {}) || {}; return { cacheHitFree: s.promo?.cacheHitFree, welcomeDeep: s.welcome_deep, label: s.promo?.label, announcement: s.announcement?.enabled }; };

  let packsAt = 0;
  async function refreshPacks() {
    if (Date.now() - packsAt < 10 * 60e3) return;
    packsAt = Date.now();
    const r = await gateway.probe(`${cfg.sidecarBase}/api/pay/stripe/status`, 3000);
    finance.setPacks(r.data?.packs);
  }

  // ---------- session ----------
  get("/session", async ({ session }) => ({
    operator: session.operator,
    csrf: session.csrf,
    expiresAt: session.expiresAt,
    writes: cfg.writes,
    gateway: gateway.configured,
    unread: notify.unread(),
    vision: Boolean(cfg.visionKey),
    odQuota: Boolean(upstream.odQuota.enabled),
    mail: Boolean(cfg.resendKey),
    featureGates: {
      writes: Boolean(cfg.writes),
      odQuota: Boolean(upstream.odQuota.enabled),
      visionOcr: Boolean(cfg.visionKey),
      mail: Boolean(cfg.resendKey),
      gateway: Boolean(gateway.configured),
    },
    needsTotp: session.needsTotp,
    requireTotp: cfg.requireTotp,
    passes: session.needsTotp ? false : await passes.available(),
    caps: isOwner(session) ? null : { perAction: cfg.operatorMaxDeep, daily: cfg.operatorDailyDeep },
  }), { setup: true });
  get("/badge", async () => {
    const unread = notify.unread();
    let ticketsUnread = 0;
    let ticketsPendingDrafts = 0;
    let communityPending = 0;
    if (gateway.configured) {
      await Promise.all([
        gateway.sidecar("/api/pay/admin/tickets/badge", { timeout: 2500 }).then((r) => {
          ticketsUnread = Number(r?.unread || 0);
          ticketsPendingDrafts = Number(r?.pendingDrafts || 0);
        }).catch(() => {}),
        gateway.sidecar("/api/pay/admin/community/overview", { timeout: 2500 }).then((r) => {
          communityPending = Number(r?.badge ?? ((r?.pending_review || 0) + (r?.open_reports || 0)));
        }).catch(() => {}),
      ]);
    }
    return { unread, ticketsUnread, ticketsPendingDrafts, communityPending };
  });
  post("/logout", ({ session, res }) => {
    auth.logout(session.id);
    res.setHeader("Set-Cookie", auth.cookie("", 0));
    return { ok: true };
  }, { role: "viewer", audit: "auth.logout", setup: true });
  get("/me/sessions", ({ session }) => ({ items: auth.listSessions(session.operator.id, session.id) }));
  post("/me/sessions/revoke", ({ session }) => { auth.revokeAll(session.operator.id, session.id); return { ok: true }; }, { role: "viewer", audit: "auth.revoke_others" });
  post("/me/password", async ({ session, body }) => { await auth.changePassword(session.operator.id, body.current, body.next, session.id); return { ok: true }; }, { role: "viewer", audit: "auth.password" });
  post("/me/totp/begin", ({ session, body }) => auth.beginTotp(session.operator.id, body.password, body.currentCode), { role: "viewer", setup: true });
  post("/me/totp/enable", ({ session, body, ip }) => {
    auth.enableTotp(session.operator.id, body.code);
    store.audit({ operator: who(session), action: "auth.totp_enable", ip });
    return { ok: true };
  }, { role: "viewer", setup: true });
  post("/me/totp/disable", async ({ session, body }) => { await auth.disableTotp(session.operator.id, body.password, body.currentCode); return { ok: true }; }, { role: "viewer", audit: "auth.totp_disable" });

  get("/system", async () => {
    const required = ["profile:read", "user:read", "user:write", "option:read", "option:write", "channel:read", "channel:write", "channel:operate", "channel:sensitive_write", "redemption:write"];
    let scopes = null;
    if (cfg.newApiToken.startsWith("nap_") && ledger.hasTable("user_access_tokens")) {
      const row = ledger.one("SELECT scopes FROM user_access_tokens WHERE token_hash = ?", createHash("sha256").update(cfg.newApiToken).digest("hex"));
      scopes = row ? parseJson(row.scopes, []) : [];
    }
    let backups = [];
    let backupsError = null;
    try { backups = store.backups(); } catch (e) { backupsError = String(e?.message || "backup_list_failed").slice(0, 120); }
    return {
      gateway: gateway.configured, missingScopes: scopes ? required.filter((s) => !scopes.includes(s)) : [], mail: Boolean(cfg.resendKey), vision: Boolean(cfg.visionKey), odQuota: Boolean(upstream.odQuota.enabled), writes: cfg.writes,
      secretKey: Boolean(cfg.secretKey), requireTotp: cfg.requireTotp, host: cfg.allowedHost, sidecar: await gateway.knownFeatures(), backups: backups.slice(0, 3), backupsError,
      caps: { perAction: cfg.operatorMaxDeep, daily: cfg.operatorDailyDeep }, jobs: Object.entries(jobs).map(([name, j]) => ({ name, ...j })),
    };
  }, owner());
  get("/system/export", () => ({ file: { name: `cachedeep-admin-${dayKey(Date.now() / 1000)}.json`, type: "application/json", body: JSON.stringify({ exportedAt: new Date().toISOString(), docs: store.exportDocs() }, null, 2) } }), owner({ audit: "system.export" }));

  get("/operators", () => ({ items: auth.listOperators() }), owner());
  post("/operators", ({ body }) => auth.createOperator(body), owner({ audit: "operator.create", stepUp: true }));
  put("/operators/:id", ({ params, body, session }) => auth.updateOperator(params.id, body, session.operator.id), owner({ audit: "operator.update", stepUp: true, before: ({ params }) => { const o = auth.listOperators().find((x) => x.id === Number(params.id)); return o && { username: o.username, role: o.role, disabled: o.disabled, totpOn: o.totp }; } }));
  get("/audit", ({ q }) => store.listAudit({ ...page(q), q: str(q.get("q"), 80) }), { role: "operator" });
  get("/audit/newapi", ({ q }) => {
    if (!ledger.hasTable("audit_logs")) return { total: 0, items: [] };
    const pg = page(q);
    const term = str(q.get("q"), 80);
    const w = term ? "WHERE username LIKE ? OR action LIKE ? OR route LIKE ?" : "";
    const args = term ? [`%${term}%`, `%${term}%`, `%${term}%`] : [];
    const total = ledger.one(`SELECT COUNT(*) AS n FROM audit_logs ${w}`, ...args).n;
    const items = ledger.all(`SELECT id, created_at, user_id, username, category, action, auth_method, ip, method, route, status, success, content FROM audit_logs ${w} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, ...args, pg.limit, pg.offset)
      .map((r) => ({ id: r.id, at: iso(r.created_at), userId: r.user_id, username: r.username, category: r.category, action: r.action, auth: r.auth_method, ip: r.ip, route: `${r.method || ""} ${r.route || ""}`.trim(), ok: Boolean(r.success), content: redact(r.content || "").slice(0, 300) }));
    return { total, items, page: pg.page };
  }, { role: "operator" });

  // ---------- attention ----------
  function holidayYears() {
    const p = ledger.conf("pricing.json", {}) || {};
    return p.schedule?.cn_holidays?.covered_years || [];
  }
  function holidayGap() {
    const years = holidayYears();
    const now = new Date(Date.now() + 8 * 36e5);
    const y = now.getUTCFullYear();
    if (!years.includes(y)) return y;
    if (now.getUTCMonth() >= 10 && !years.includes(y + 1)) return y + 1;
    return null;
  }

  const SEVERITY = { critical: 0, warning: 1, info: 2 };
  const stuckRefunds = () => Object.entries(finance.refunds()).filter(([, r]) => r.status === "needs_review" || (["processing", "provider_pending", "debiting"].includes(r.status) && Date.now() - Date.parse(r.updatedAt || r.createdAt || 0) > 10 * 60e3));
  const jobs = {};
  const JOB_LABELS = { scan: "告警掃描", campaigns: "活動排程", membership: "會員同步", quota: "額度估算", od_quota: "OpenDesign 額度讀取", models: "模型同步", passes: "通行證同步", backup: "備份" };
  async function runJob(name, fn) {
    const j = (jobs[name] ||= { label: JOB_LABELS[name] || name, lastOk: null, lastError: null, error: null, failures: 0 });
    try {
      const r = await fn();
      Object.assign(j, { lastOk: new Date().toISOString(), error: null, failures: 0 });
      return r;
    } catch (e) {
      Object.assign(j, { lastError: new Date().toISOString(), error: redact(e.message || String(e)).slice(0, 300), failures: j.failures + 1 });
      console.error(JSON.stringify({ level: "error", job: name, error: j.error }));
      if (j.failures >= 3) await notify.push({ key: `job:${name}`, level: "critical", title: `背景工作「${j.label}」連續失敗`, body: j.error, mail: true, link: "#/settings" }).catch(() => {});
      return null;
    }
  }
  function attention(up, status, services, host) {
    const out = [];
    for (const s of services) if (!s.ok) out.push({ level: "critical", title: `${s.label} 異常`, detail: s.status ? `HTTP ${s.status}` : s.error || "", link: "#/network" });
    if (status.state !== "ok") out.push({ level: status.state === "down" ? "critical" : "warning", title: { down: "服務探測失敗", degraded: "服務品質下降", stale: "服務探測已停止更新", unknown: "沒有服務探測資料" }[status.state] || "服務狀態異常", detail: status.latest?.error || "", link: "#/network" });
    if (status.kimi && status.kimi.state !== "ok") out.push({ level: status.kimi.state === "down" ? "critical" : "warning", title: { down: "Kimi 探測失敗", degraded: "Kimi 服務品質下降", stale: "Kimi 探測已停止更新" }[status.kimi.state] || "Kimi 狀態異常", detail: status.kimi.error || "", link: "#/models" });
    if (status.day.uptime != null && status.day.uptime < 0.99) out.push({ level: status.day.uptime < 0.95 ? "critical" : "warning", title: `24 小時可用率 ${(status.day.uptime * 100).toFixed(2)}%`, detail: `${status.day.samples} 次探測`, link: "#/network" });
    for (const a of up.accounts) {
      if (a.archived) continue;
      for (const al of a.estimate.alerts) if (al.level === "critical" || al.code === "od_quota" || al.code === "od_credential") out.push({ level: al.level, title: `${a.label}：${al.text}`, detail: a.poolName, link: `#/upstream?account=${a.id}` });
    }
    for (const c of up.channels) if (c.state === "auto_disabled" && up.unlinkedChannels.includes(c.id)) out.push({ level: "critical", title: `渠道 ${c.name} 被自動停用`, detail: c.reason, link: "#/upstream?tab=channels" });
    if (host?.disk >= 85) out.push({ level: host.disk >= 92 ? "critical" : "warning", title: `磁碟已使用 ${Math.round(host.disk)}%`, detail: host.diskFreeGb != null ? `剩餘 ${host.diskFreeGb.toFixed(1)} GB` : "", link: "#/network" });
    if (host?.memory >= 90) out.push({ level: "warning", title: `記憶體已使用 ${Math.round(host.memory)}%`, detail: "", link: "#/network" });
    const gap = holidayGap();
    if (gap) out.push({ level: "warning", title: `尚未設定 ${gap} 年中國假日`, detail: "假日會影響離峰計價", link: "#/pricing?tab=holidays" });
    if (up.unmappedModels.length) out.push({ level: "warning", title: `${up.unmappedModels.length} 個上游模型缺少成本倍率`, detail: up.unmappedModels.join("、"), link: "#/upstream?tab=pools" });
    if (up.unconfirmed) out.push({ level: "info", title: `${up.unconfirmed} 個上游帳號的方案與月費待確認`, detail: "", link: "#/upstream" });
    if (!finance.settings().confirmed) out.push({ level: "info", title: "內部帳號清單待確認", detail: "", link: "#/finance" });
    for (const [oid, r] of stuckRefunds()) out.push({ level: "critical", title: r.status === "needs_review" ? "退款需要人工確認" : "退款處理中斷", detail: oid, link: `#/orders?q=${encodeURIComponent(oid)}&status=all` });
    for (const j of Object.values(jobs)) if (j.failures >= 3) out.push({ level: "critical", title: `背景工作「${j.label}」失敗`, detail: j.error, link: "#/settings" });
    for (const c of campaigns.list()) if (c.status === "ending" || c.status === "failed") out.push({ level: "critical", title: `活動「${c.name}」${c.status === "ending" ? "結束失敗" : "開始失敗"}`, detail: c.error || "", link: "#/pricing?tab=campaigns" });
    return out.sort((a, b) => SEVERITY[a.level] - SEVERITY[b.level]);
  }

  const accountSeverity = (a) => (a.estimate.alerts.some((x) => x.level === "critical") ? 0 : a.estimate.alerts.some((x) => x.level === "warning") ? 1 : 2);
  const alertCount = (accounts) => accounts.filter((a) => !a.archived).reduce((n, a) => n + a.estimate.alerts.filter((x) => x.level === "critical").length, 0);
  const bySeverity = (a, b) => accountSeverity(a) - accountSeverity(b) || (a.quota.remainingPct ?? 101) - (b.quota.remainingPct ?? 101);

  // ---------- overview ----------
  get("/overview", async () => {
    const today = finance.report("today");
    const week = finance.report("7d");
    const up = upstream.view();
    const internal = finance.internalSet();
    const users = ledger.users().filter((u) => !internal.has(u.id));
    const nowSec = Math.floor(Date.now() / 1000);
    const dayStart = startOfDay(nowSec);
    const active = new Set(ledger.usage.range(dayStart, nowSec + 1).filter((r) => !internal.has(r.user) && !r.trial).map((r) => r.user)).size;
    const svc = await network.services();
    const status = network.status();
    const host = ledger.instance();
    const accounts = up.accounts.filter((a) => !a.archived).sort(bySeverity);
    const pick = (r) => ({ revenueUsd: r.revenueUsd, feesUsd: r.feesUsd, costUsd: r.costUsd, profitUsd: r.profitUsd, previous: r.previous, customer: r.customer });
    return {
      status,
      services: svc.list,
      attention: attention(up, status, svc.list, host),
      today: pick(today),
      week: { ...pick(week), daily: week.daily, publicModels: week.publicModels },
      customers: {
        total: users.length,
        newToday: users.filter((u) => u.createdAt && Date.parse(u.createdAt) / 1000 >= dayStart).length,
        activeToday: active,
        liabilityUsd: today.liabilityUsd,
        paidLiabilityUsd: today.paidLiabilityUsd,
      },
      channels: { active: up.channels.filter((c) => !c.sourceId && c.state === "active").length, total: up.channels.filter((c) => !c.sourceId).length },
      alerts: alertCount(accounts),
      accounts: accounts.map((a) => ({ id: a.id, label: a.label, pool: a.poolName, tier: a.tierLabel, remainingPct: a.quota.remainingPct, limiting: a.quota.source === "live" ? (a.quota.durationSeconds < 86400 ? "short" : "week") : a.estimate.limiting, resetsAt: a.quota.resetsAt, source: a.quota.source, liveState: a.liveQuota.state, confidence: a.estimate.confidence, alerts: a.estimate.alerts, state: a.channel?.state || "none" })),
      recentOrders: finance.orderList().filter((o) => !o.intent && (o.kind === "payment" || o.kind === "pass")).slice(0, 6),
      concurrency: network.concurrency(svc.routing?.inflight),
      host,
      refundsRemote: await refunds.remote().catch(() => false),
    };
  });

  // ---------- upstream ----------
  const hideOverrides = (c) => c && { ...c, setting: "", settings: "", paramOverride: "", headerOverride: "" };
  get("/upstream", ({ session }) => {
    const v = upstream.view();
    v.accounts.sort(bySeverity);
    if (!isOwner(session)) {
      v.channels = v.channels.map(hideOverrides);
      v.accounts = v.accounts.map((a) => ({ ...a, channel: hideOverrides(a.channel), kimiChannel: hideOverrides(a.kimiChannel) }));
      v.pools = v.pools.map((p) => ({ ...p, profile: { ...p.profile, setting: "", settings: "" } }));
    }
    const drafts = store.doc("models", []).filter((m) => !m.preset && ["draft", "testing", "retired"].includes(m.status)).map((m) => ({ name: m.name, label: m.label || m.name, poolId: m.poolId }));
    return { ...v, odQuota: upstream.odQuota.status({ profiles: isOwner(session) }), drafts, heldClones: store.doc("clone_held", {}), alerts: alertCount(v.accounts), retryTimes: num(ledger.options().RetryTimes), groups: Object.keys(ledger.optionMap("GroupRatio")) };
  });
  const poolSnap = ({ params }) => { const p = upstream.state().pools.find((x) => x.id === params.id); return p && { name: p.name, multipliers: p.multipliers, tiers: p.tiers, defaultTier: p.defaultTier, monthlyUsd: p.monthlyUsd, concurrency: p.concurrency, windowDays: p.windowDays, profile: p.profile }; };
  const accSnap = ({ params }) => { const a = upstream.state().accounts.find((x) => x.id === params.id); return a && { label: a.label, tier: a.tier, weeklyCredits: a.weeklyCredits, monthlyUsd: a.monthlyUsd, channelId: a.channelId, confirmed: a.confirmed, archived: a.archived }; };
  post("/pools", ({ body }) => upstream.savePool(body), own("pool.create", owner()));
  put("/pools/:id", async ({ params, body }) => {
    const p = upstream.savePool(body, params.id);
    if (body.multipliers && cfg.writes && upstream.state().pools[0].id === p.id) await runJob("passes", () => syncPassMultipliers(p));
    return p;
  }, own("pool.update", owner({ before: poolSnap })));
  del("/pools/:id", ({ params }) => (upstream.deletePool(params.id), { ok: true }), own("pool.delete", owner({ before: poolSnap })));
  post("/accounts", ({ body, session }) => upstream.saveAccount(body, null, who(session)), own("account.create", owner()));
  put("/accounts/:id", ({ params, body, session }) => {
    if (!isOwner(session) && Object.keys(body).some((k) => !["label", "notes", "resetAnchor"].includes(k))) needOwner(session, "修改帳號的方案、費用或綁定需要擁有者權限");
    return upstream.saveAccount(body, params.id, who(session));
  }, own("account.update", { before: accSnap }));
  del("/accounts/:id", ({ params }) => (upstream.deleteAccount(params.id), { ok: true }), own("account.delete", owner({ before: accSnap })));
  post("/accounts/:id/payments", ({ params, body, session }) => upstream.addPayment(params.id, body, who(session)), own("account.payment", owner()));
  del("/accounts/:id/payments/:pid", ({ params }) => (upstream.removePayment(params.id, params.pid), { ok: true }), own("account.payment_delete", owner()));
  post("/accounts/:id/quota-reset", ({ params }) => {
    const a = upstream.state().accounts.find((x) => x.id === params.id);
    if (!a?.channelId) throw bad("invalid_channel", "此帳號沒有綁定渠道");
    upstream.quota.reset(a.channelId);
    return { ok: true };
  }, own("account.quota_reset"));
  post("/accounts/:id/snapshot", ({ params, body, session }) => {
    if (body.expiresAt) needOwner(session, "修改方案到期日需要擁有者權限");
    return upstream.snapshot(params.id, body, who(session));
  }, own("account.snapshot"));
  const odSnap = ({ params }) => { const v = upstream.odQuota.view(params.id); return { workspace: v.workspace || null, state: v.state }; };
  const odProfile = { odProfile: (v) => typeof v === "string" && PROFILE_RE.test(v) && !/^(vela_ctrl_|sk-)/.test(v), force: (v) => v === true };
  const odWorkspace = { workspaceId: (v) => typeof v === "string" && WORKSPACE_RE.test(v) && !/^(vela_ctrl_|sk-)/.test(v), force: (v) => v === true };
  post("/accounts/:id/od-quota", ({ params, body, session }) => upstream.odQuota.connect(params.id, body.odProfile, who(session), { force: body.force === true }), own("account.od_connect", owner({ before: odSnap, fields: odProfile, stepUp: true })));
  del("/accounts/:id/od-quota", ({ params }) => upstream.odQuota.disconnect(params.id), own("account.od_disconnect", owner({ before: odSnap, fields: {}, stepUp: true })));
  post("/accounts/:id/od-quota/refresh", ({ params }) => upstream.odQuota.refresh(params.id), own("account.od_refresh", { fields: {} }));
  post("/accounts/:id/od-quota/login", ({ params, session }) => upstream.odQuota.startLogin(params.id, who(session)), own("account.od_login", owner({ fields: {}, stepUp: true })));
  get("/accounts/:id/od-quota/login/:login", ({ params, session }) => upstream.odQuota.loginStatus(params.id, params.login, who(session)), owner());
  del("/accounts/:id/od-quota/login/:login", ({ params, session }) => upstream.odQuota.cancelLogin(params.id, params.login, who(session)), own("account.od_login_cancel", owner({ fields: {} })));
  post("/accounts/:id/od-quota/login/:login/workspaces", ({ params, session }) => upstream.odQuota.relistLogin(params.id, params.login, who(session)), owner({ fields: {} }));
  post("/accounts/:id/od-quota/login/:login/finish", ({ params, body, session }) => upstream.odQuota.finishLogin(params.id, params.login, who(session), { workspaceId: body.workspaceId, force: body.force === true }), owner({ fields: odWorkspace }));
  post("/snapshot/read", ({ body }) => readScreenshot(cfg, body.image), live("account.screenshot", { maxBody: 6 * 1024 * 1024 }));
  post("/channels", ({ body, session }) => actions.createChannel(body, who(session)), live("channel.create", owner()));
  post("/channels/order", async ({ body }) => {
    const tiers = Array.isArray(body.tiers) ? body.tiers.map((t) => ({ priority: Number(t?.priority), ids: Array.isArray(t?.ids) ? t.ids.map(Number) : [] })) : [];
    const ids = tiers.flatMap((t) => t.ids);
    const chans = new Map(ledger.channels().filter((c) => !c.sourceId).map((c) => [c.id, c]));
    const valid = tiers.every((t, i) => t.ids.length && Number.isInteger(t.priority) && Math.abs(t.priority) <= 1000 && (i === 0 || t.priority < tiers[i - 1].priority));
    if (!ids.length || !valid || ids.some((i) => !chans.has(i)) || new Set(ids).size !== ids.length || ids.length !== chans.size) throw bad("invalid_ids", "渠道優先級無效，請重新整理後再試");
    for (const t of tiers) for (const cid of t.ids) if (chans.get(cid).routePriority !== t.priority) await actions.updateChannel(cid, { priority: t.priority });
    return { ok: true };
  }, live("channel.order", owner()));
  post("/channels/batch", ({ body }) => {
    const ids = Array.isArray(body.ids) ? body.ids : [];
    if (body.action === "delete") return actions.deleteChannels(ids, { force: Boolean(body.force) });
    if (body.action === "enable" || body.action === "disable") return actions.batchChannelStatus(ids, body.action === "enable", { force: Boolean(body.force) });
    throw bad("invalid_action", "不支援的操作");
  }, live("channel.batch", owner({ stepUp: (body) => body.action === "delete" })));
  post("/channels/fix", () => actions.fixChannels(), live("channel.fix", owner()));
  put("/channels/:id", ({ params, body, session }) => {
    const sensitive = ["key", "baseUrl", "setting", "settings", "paramOverride", "headerOverride", "models", "mapping", "force", "groups", "priority", "weight"].some((k) => Object.hasOwn(body, k));
    if (sensitive) needOwner(session, "修改渠道的金鑰、網址、模型、群組、優先級、權重或進階設定需要擁有者權限");
    return actions.updateChannel(params.id, body);
  }, live("channel.update", { before: channelSnap, stepUp: (body) => body.baseUrl != null }));
  post("/channels/:id/status", ({ params, body, session }) => actions.channelStatus(params.id, Boolean(body.enabled), { force: Boolean(body.force) && isOwner(session) }), live("channel.status", { before: channelSnap }));
  post("/channels/:id/test", ({ params, body }) => actions.testChannel(params.id, str(body.model, 120) || undefined), live("channel.test"));
  post("/channels/:id/copy", ({ params }) => actions.copyChannel(params.id), live("channel.copy", owner()));
  del("/channels/:id", ({ params, body }) => actions.deleteChannels([params.id], { force: Boolean(body.force) }), live("channel.delete", owner({ stepUp: true, before: channelSnap })));

  // ---------- finance ----------
  get("/finance", ({ q }) => finance.report(q.get("range") || "30d"));
  get("/finance/export", ({ q }) => {
    const r = finance.report(q.get("range") || "30d");
    return { file: { name: `finance-${r.range}-${dayKey(Date.now() / 1000)}.csv`, type: "text/csv; charset=utf-8", body: csv([["時間", "at"], ["收入 USD", "revenue"], ["手續費 USD", "fees"], ["訂閱分攤成本 USD", "cost"], ["淨利 USD", "profit"], ["實收收入 USD", "recognized"], ["客戶用量成本 USD", "customerCost"], ["內部用量成本 USD", "internalCost"], ["請求", "requests"], ["快取命中率", "cacheHitRate"]], r.daily) } };
  }, { role: "operator", audit: "finance.export" });
  get("/finance/settings", () => {
    const s = finance.settings();
    const idx = ledger.userIndex();
    return { ...s, internalUsers: s.internalUserIds.map((i) => ({ id: i, username: idx.get(i)?.username || "" })) };
  });
  put("/finance/settings", ({ body, session }) => finance.saveSettings(body, who(session)), own("finance.settings", owner({ before: () => finance.settings() })));

  // ---------- customers ----------
  function customerRows() {
    const paid = new Map();
    const rf = finance.refunds();
    for (const o of finance.paidOrders()) {
      const p = paid.get(o.uid) || { deep: 0, usd: 0, count: 0, last: null };
      const keep = 1 - finance.refundShare(o, rf[o.id]);
      p.deep += num(o.deep) * keep; p.usd += finance.money(o).grossUsd * keep; p.count += 1;
      if (!p.last || o.createdAt > p.last) p.last = o.createdAt;
      paid.set(o.uid, p);
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const recent = new Map();
    for (const r of ledger.usage.range(nowSec - 7 * 86400, nowSec + 1)) {
      const x = recent.get(r.user) || { n: 0, q: 0, last: 0 };
      x.n += 1; x.q += r.quota; x.last = Math.max(x.last, r.t);
      recent.set(r.user, x);
    }
    const internal = finance.internalSet();
    const tierOf = membership.resolver(membership.state(), new Map([...paid].map(([k, v]) => [k, v.deep])));
    return ledger.users().map((u) => {
      const p = paid.get(u.id);
      const r = recent.get(u.id);
      const tier = tierOf(u);
      return {
        ...u,
        internal: internal.has(u.id),
        paidDeep: round(p?.deep || 0, 2),
        paidUsd: round(p?.usd || 0),
        paidOrders: p?.count || 0,
        lastPaidAt: p?.last || null,
        tier,
        member: tier.rank > 0,
        weekRequests: r?.n || 0,
        weekDeep: (r?.q || 0) / QUOTA_PER_DEEP,
        lastActiveAt: r ? iso(r.last) : null,
      };
    });
  }
  const tierList = () => membership.state().tiers.map((t) => ({ id: t.id, name: t.name, rank: t.rank, group: t.group || null, discountPct: t.discountPct || 0 })).sort((a, b) => a.rank - b.rank);

  get("/customers", ({ q }) => {
    const all = customerRows();
    const term = str(q.get("q"), 80).toLowerCase();
    const filter = q.get("filter") || "all";
    const group = q.get("group") || "";
    const tier = q.get("tier") || "";
    const rows = all.filter((u) => {
      if (term && !(`${u.id} ${u.username} ${u.email} ${u.displayName} ${u.remark}`.toLowerCase().includes(term))) return false;
      if (group && u.group !== group) return false;
      if (tier && u.tier.tierId !== tier) return false;
      if (filter === "members") return u.member;
      if (filter === "paying") return u.paidOrders > 0;
      if (filter === "active") return u.weekRequests > 0;
      if (filter === "disabled") return u.status === "disabled";
      if (filter === "negative") return u.balanceDeep < 0;
      if (filter === "internal") return u.internal;
      return true;
    });
    sortRows(rows, q, { new: (u) => u.id, name: (u) => u.username.toLowerCase(), balance: (u) => u.balanceDeep, usage: (u) => u.usedDeep, paid: (u) => u.paidUsd, week: (u) => u.weekDeep, last: (u) => u.lastActiveAt || "" }, "new");
    const groups = ledger.optionMap("GroupRatio");
    const served = new Set(actions.servedGroups());
    const ext = all.filter((u) => !u.internal);
    const { limit, offset, page: p } = page(q);
    return {
      total: rows.length,
      page: p,
      items: rows.slice(offset, offset + limit),
      summary: {
        total: ext.length,
        members: ext.filter((u) => u.member).length,
        paying: ext.filter((u) => u.paidOrders > 0).length,
        active: ext.filter((u) => u.weekRequests > 0).length,
        disabled: ext.filter((u) => u.status === "disabled").length,
        internal: all.length - ext.length,
        balanceDeep: round(ext.reduce((t, u) => t + u.balanceDeep, 0), 2),
      },
      groups: Object.entries(groups).map(([name, ratio]) => ({ name, ratio, served: served.has(name), users: all.filter((u) => u.group === name).length })),
      tiers: tierList(),
      membershipEnabled: membership.state().enabled,
    };
  });

  get("/customers/:id", async ({ params, session }) => {
    const uid = Number(params.id);
    const viewer = !roleAtLeast(session.operator.role, "operator");
    const u = customerRows().find((x) => x.id === uid);
    if (!u) throw new HttpError(404, "not_found", "找不到客戶");
    const w = rangeWindow("30d");
    const buckets = ledger.usageBuckets(w.start, w.end, { userId: uid });
    const days = new Map();
    for (let t = w.start; t < w.end; t += 86400) days.set(dayKey(t), { day: dayKey(t), requests: 0, deep: 0, tokens: 0 });
    for (const b of buckets) {
      const d = days.get(dayKey(b.hour));
      if (!d) continue;
      d.requests += b.requests; d.deep += b.sellUsd / LOCKED.usdPerDeep; d.tokens += b.prompt + b.completion;
    }
    const t = sumUsage(buckets, upstream.coster());
    const inviter = u.inviterId ? ledger.user(u.inviterId) : null;
    const ratios = ledger.optionMap("GroupRatio");
    const served = actions.servedGroups();
    let twoFactor = false;
    let twoFactorError = null;
    try { twoFactor = ledger.hasTable("two_fas") && Boolean(ledger.one("SELECT 1 AS x FROM two_fas WHERE user_id = ? AND is_enabled = 1", uid)); } catch (e) { twoFactorError = String(e?.message || "two_fa_check_failed").slice(0, 120); }
    return {
      customer: u,
      twoFactor,
      twoFactorError,
      passHold: passes.openHold(uid),
      refundsRemote: await refunds.remote().catch(() => false),
      passes: passes.entitlements().filter((e) => e.userId === uid),
      groups: [...new Set([u.group, ...served])].map((name) => ({ name, ratio: ratios[name] ?? null, served: served.includes(name) })),
      tiers: tierList(),
      membershipEnabled: membership.state().enabled,
      usage: {
        requests: t.requests, tokens: t.prompt + t.completion, cacheHitRate: t.prompt ? round(t.cache / t.prompt, 4) : 0,
        flashFaceUsd: round(t.flashFace), ecoFaceUsd: round(t.ecoFace), otherFaceUsd: round(t.otherFace), ...finance.customerMargin(uid, w),
        daily: [...days.values()].map((d) => ({ ...d, requests: Math.round(d.requests), deep: round(d.deep, 2) })),
      },
      orders: finance.orderList().filter((o) => o.userId === uid).slice(0, 50).map((o) => (viewer ? maskOrder(o) : o)),
      tokens: ledger.tokens({ userId: uid, limit: 50 }).items,
      credits: finance.fundingOf(uid).slice(0, 50).map((c) => (viewer ? maskCredit(c) : c)),
      inviter: inviter && { id: inviter.id, username: inviter.username },
      invitees: ledger.users().filter((x) => x.inviterId === uid).map((x) => ({ id: x.id, username: x.username })),
      logs: ledger.logs({ userId: uid, limit: 20 }).items,
      errorCount: ledger.logStats({ userId: uid, start: w.start, end: w.end, type: 5 }).errors,
    };
  });
  post("/customers", ({ body }) => actions.createUser(body), live("customer.create", owner({ stepUp: true })));
  const guardAdmin = (uid, session) => { if ((ledger.user(uid)?.role ?? 0) >= 10) needOwner(session, "修改管理員帳號需要擁有者權限"); };
  post("/customers/:id/balance", ({ params, body, session }) => (guardAdmin(params.id, session), spend(session, "balance", body.deep, () => actions.adjustBalance(params.id, body.deep, body.note, { force: Boolean(body.force), by: who(session) }))), live("customer.balance", { idem: true, before: userSnap }));
  post("/customers/:id/balance-set", ({ params, body, session }) => actions.overrideBalance(params.id, body.deep, body.note, { force: Boolean(body.force), by: who(session) }), live("customer.balance_set", owner({ idem: true, stepUp: true, before: userSnap })));
  put("/customers/:id", ({ params, body, session }) => {
    guardAdmin(params.id, session);
    if (body.group != null && str(body.group, 40) !== ledger.user(params.id)?.group) needOwner(session, "修改計費群組需要擁有者權限");
    return actions.updateUser(params.id, body);
  }, live("customer.update", { before: userSnap }));
  post("/customers/:id/status", ({ params, body }) => actions.userStatus(params.id, Boolean(body.enabled)), live("customer.status", { stepUp: true, before: userSnap }));
  del("/customers/:id", ({ params }) => actions.deleteUser(params.id), live("customer.delete", owner({ stepUp: true, before: userSnap })));
  post("/customers/:id/reset-2fa", ({ params }) => actions.resetTwoFactor(params.id), live("customer.reset_2fa", owner({ stepUp: true })));
  post("/customers/:id/reset-password", ({ params }) => actions.sendPasswordReset(params.id), live("customer.reset_password", owner({ stepUp: true })));
  put("/customers/:id/tier", ({ params, body, session }) => membership.assign(params.id, body, who(session)), own("membership.assign", owner()));
  get("/membership", () => membership.view());
  post("/membership/tiers", ({ body }) => membership.saveTier(body), own("membership.tier_create", owner()));
  put("/membership/tiers/:id", ({ params, body }) => membership.saveTier(body, params.id), own("membership.tier_update", owner()));
  del("/membership/tiers/:id", ({ params }) => membership.removeTier(params.id), own("membership.tier_delete", owner()));
  post("/membership/enabled", ({ body }) => membership.setEnabled(Boolean(body.enabled)), live("membership.enabled", owner()));
  post("/membership/sync", () => membership.sync(), live("membership.sync", owner()));

  // ---------- orders ----------
  const settledOrder = (o) => ["paid", "partially_refunded", "refund_requested"].includes(o.status) && !o.intent && !o.internal;
  function orderRows(q, session) {
    const range = q.get("range") || "all";
    const w = rangeWindow(range);
    const all = finance.orderList().filter((o) => { const t = Date.parse(o.at) / 1000; return t >= w.start && t < w.end; });
    const term = str(q.get("q"), 100).toLowerCase();
    const rail = q.get("rail") || "";
    const status = q.get("status") || "payments";
    const user = num(q.get("user"), 0);
    const isPay = (o) => o.kind === "payment" || o.kind === "pass";
    const bonusRail = rail && !["opcpay", "stripe", "payment", "pass"].includes(rail);
    const match = (o) => {
      if (status === "all") return true;
      if (status === "payments") return bonusRail || (isPay(o) && o.status !== "expired");
      if (status === "settled") return settledOrder(o);
      if (status === "granted") return o.status === "granted" || o.status === "reversed";
      if (status === "refunds") return Boolean(o.refund);
      return o.status === status;
    };
    const viewer = !roleAtLeast(session.operator.role, "operator");
    const rows = (viewer ? all.map(maskOrder) : all).filter((o) =>
      (!rail || o.rail === rail || o.kind === rail) && (!user || o.userId === user) && match(o) &&
      (!term || `${o.id} ${o.username} ${o.email} ${o.userId} ${o.reference}`.toLowerCase().includes(term)));
    sortRows(rows, q, { at: (o) => o.at || "", deep: (o) => o.deep, usd: (o) => o.grossUsd, user: (o) => o.username }, "at");
    return { all, rows };
  }
  get("/orders", async ({ q, session }) => {
    const { all, rows } = orderRows(q, session);
    const counts = {};
    for (const o of all) counts[o.status] = (counts[o.status] || 0) + 1;
    const paid = all.filter(settledOrder);
    const fu = ledger.user(num(q.get("user"), 0));
    const { limit, offset, page: p } = page(q);
    return {
      total: rows.length, page: p, items: rows.slice(offset, offset + limit), counts,
      summary: { paid: paid.length, revenueUsd: round(paid.reduce((t, o) => t + (o.netUsd ?? o.grossUsd), 0), 2), pending: counts.pending || 0, expired: counts.expired || 0, granted: (counts.granted || 0) + (counts.reversed || 0), refunds: all.filter((o) => o.refund).length },
      rails: [...new Set(all.map((o) => o.rail))],
      user: fu ? { id: fu.id, username: fu.username } : null,
      refundsRemote: await refunds.remote().catch(() => false),
    };
  });
  get("/orders/export", ({ q, session }) => {
    const { rows } = orderRows(q, session);
    const RAILS = { opcpay: "OPCPay", stripe: "Stripe", redeem: "兌換碼", first_topup_bonus: "首充獎勵", invitee_first_topup: "受邀首充獎勵", promo: "優惠碼", invite: "邀請獎勵", welcome: "迎新贈送", signup_invite: "註冊邀請", manual: "手動調整", pass: "通行證", bonus: "贈送", payment: "付款" };
    const STATES = { paid: "已付款", pending: "待付款", expired: "已過期", void: "已作廢", refunded: "已退款", partially_refunded: "部分退款", refund_requested: "退款申請中", refund_review: "退款待確認", granted: "已發放", reversed: "已扣回" };
    const out = rows.map((o) => ({ ...o, rail: RAILS[o.rail] || o.rail, kind: RAILS[o.kind] || o.kind, status: STATES[o.status] || o.status, refundAmount: o.refund?.amount ?? "", refundAt: o.refund ? o.refund.refundedAt || o.refund.createdAt || o.refund.at || "" : "", refundId: o.refund?.providerRefundId || "", refundNote: o.refund?.note || "", net: o.intent ? (o.status === "paid" ? o.grossUsd : 0) : o.netUsd ?? o.grossUsd, internalLabel: o.internal ? "是" : "" }));
    return { file: { name: `orders-${dayKey(Date.now() / 1000)}.csv`, type: "text/csv; charset=utf-8", body: csv([["時間", "at"], ["訂單", "id"], ["客戶 ID", "userId"], ["客戶", "username"], ["內部帳號", "internalLabel"], ["付款方式", "rail"], ["類型", "kind"], ["狀態", "status"], ["方案", "label"], ["Deep", "deep"], ["幣別", "currency"], ["金額", "gross"], ["手續費", "fee"], ["美元", "grossUsd"], ["退款金額", "refundAmount"], ["退款時間", "refundAt"], ["退款編號", "refundId"], ["退款說明", "refundNote"], ["淨額美元", "net"], ["參考編號", "reference"]], out) } };
  }, { role: "operator", audit: "orders.export" });
  post("/orders/:id/refund", ({ params, body, session }) => refunds.create(params.id, body, who(session)), live("order.refund", owner({ idem: true, stepUp: true })));
  put("/orders/:id/refund", ({ params, body, session }) => refunds.update(params.id, body, who(session)), live("order.refund_update", owner({ stepUp: true })));

  // ---------- passes ----------
  async function syncPassMultipliers(pool) {
    if (!(await passes.available())) return;
    const config = passes.engineFile() || (await passes.engine()).config;
    const flash = pool.multipliers[UPSTREAM_1214]?.plan, eco = pool.multipliers[ECO_MODEL]?.plan;
    if (flash == null || eco == null) return;
    if (config.multipliers?.flash_1214 === flash && config.multipliers?.eco === eco) return;
    await passes.saveEngine({ ...config, multipliers: { ...config.multipliers, flash_1214: flash, eco } }, "console-sync");
  }
  get("/passes", async ({ q }) => {
    const v = await passes.view(q);
    if (!v.available) return v;
    const pool = upstream.state().pools[0];
    return { ...v, shared: { flash_1214: pool.multipliers[UPSTREAM_1214]?.plan ?? null, eco: pool.multipliers[ECO_MODEL]?.plan ?? null } };
  });
  const primaryPassPool = () => {
    const pools = upstream.state().pools || [];
    return pools.find((p) => p?.multipliers && (UPSTREAM_1214 in p.multipliers || ECO_MODEL in p.multipliers)) || pools[0];
  };
  put("/passes/engine", async ({ body, session }) => {
    const saved = await passes.saveEngine(body.config, who(session));
    const pool = primaryPassPool();
    const m = saved?.multipliers || {};
    const next = structuredClone(pool.multipliers);
    if (m.flash_1214 != null && next[UPSTREAM_1214]) next[UPSTREAM_1214].plan = m.flash_1214;
    if (m.eco != null && next[ECO_MODEL]) next[ECO_MODEL].plan = m.eco;
    upstream.savePool({ multipliers: next }, pool.id);
    return { config: saved };
  }, live("passes.engine", owner({ before: () => { const c = passes.engineFile(); return c && { multipliers: c.multipliers, pool: c.pool, plans: (c.plans || []).map((p) => `${p.id}:${p.sku_id || "-"}:${p.published ? "on" : "off"}`) }; } })));
  post("/passes/sync", async () => {
    await syncPassMultipliers(primaryPassPool());
    const accounts = upstream.view().accounts;
    await passes.syncResets(accounts);
    await passes.syncChannels(accounts);
    return { ok: true };
  }, live("passes.sync", owner()));
  get("/passes/:id", ({ params }) => passes.detail(params.id));
  post("/passes/grant", ({ body, session }) => passes.act("grant", body, who(session)), live("passes.grant", owner({ idem: true })));
  // Voiding a refunded card moves money, so it needs the owner and a fresh verification, like refunds.
  post("/passes/refund-card", ({ body, session }) => passes.act("refund-card", body, who(session)), live("passes.refund_card", owner({ stepUp: true })));
  for (const a of ["pause", "extend", "revoke", "reset-card"]) post(`/passes/${a}`, ({ body, session }) => passes.act(a, body, who(session)), live(`passes.${a}`, a === "revoke" || a === "extend" ? owner() : {}));

  // ---------- models ----------
  get("/models", async ({ q }) => {
    const days = Math.min(30, Math.max(1, Math.trunc(num(q.get("days"), 7))));
    const nowSec = Math.floor(Date.now() / 1000);
    const perf = new Map();
    for (const r of ledger.perf(startOfDay(nowSec) - (days - 1) * 86400, nowSec + 1)) {
      const m = perf.get(r.model) || { model: r.model, requests: 0, success: 0, latency: 0, ttft: 0, ttftN: 0, output: 0, gen: 0 };
      for (const k of ["requests", "success", "latency", "ttft", "ttftN", "output", "gen"]) m[k] += r[k] || 0;
      perf.set(r.model, m);
    }
    const perfRow = (m) => ({
      model: m.model,
      requests: m.requests,
      successRate: m.requests ? round(m.success / m.requests, 4) : null,
      avgLatencyMs: m.requests ? Math.round(m.latency / m.requests) : null,
      ttftMs: m.ttftN ? Math.round(m.ttft / m.ttftN) : null,
      tokensPerSec: m.gen ? round(m.output / (m.gen / 1000), 1) : null,
    });
    const combined = new Map();
    for (const r of perf.values()) {
      const name = ledger.usage.publicOf(r.model, "", "");
      const m = combined.get(name) || { model: name, requests: 0, success: 0, latency: 0, ttft: 0, ttftN: 0, output: 0, gen: 0, routes: [] };
      for (const k of ["requests", "success", "latency", "ttft", "ttftN", "output", "gen"]) m[k] += r[k];
      m.routes.push(r);
      combined.set(name, m);
    }
    const range = days === 1 ? "today" : days === 30 ? "30d" : "7d";
    const money = new Map(finance.modelReport(range).map((m) => [m.model, m]));
    const labels = new Map(finance.publicModels().map((m) => [m.name, m.label]));
    const channels = ledger.channels();
    let issues = null;
    let issuesError = null;
    if (gateway.configured) {
      try { issues = (await gateway.newApi("/api/option/model_pricing/issues", { timeout: 5000 })).data || []; }
      catch (e) { issuesError = String(e?.message || "pricing_issues_unavailable").slice(0, 120); }
    }
    const catalog = ledger.hasTable("models") ? ledger.all("SELECT model_name, description, status FROM models WHERE deleted_at IS NULL ORDER BY model_name LIMIT 200").map((m) => ({ name: m.model_name, description: m.description || "", enabled: m.status === 1 })) : [];
    const std = ledger.conf("pricing.json", {})?.standard || {};
    const peak = num(std.peak?.group_ratio, LOCKED.peakGroupRatio), offPeak = num(std.off_peak?.group_ratio, LOCKED.offPeakGroupRatio);
    const at = (g) => ({ input: round(LOCKED.face.input * g, 6), cache: round(LOCKED.face.cache * g, 6), output: round(LOCKED.face.output * g, 6) });
    const { pool: pool0, unit: unit0 } = upstream.poolUnit();
    const baseUp = channels.find((c) => !c.sourceId && c.state === "active" && c.models.includes(PUBLIC_MODEL))?.mapping[PUBLIC_MODEL] || PUBLIC_MODEL;
    const baseMult = multiplierFor(pool0, baseUp).plan;
    return {
      publicModel: PUBLIC_MODEL,
      base: { label: "DeepSeek V4.1 Flash", cacheFreeNow: Boolean(ledger.conf("site.json", {})?.promo?.cacheHitFree), faceUsd: LOCKED.face, sellUsd: { flat: false, peak: at(peak), offPeak: at(offPeak) }, cost: { plan: baseMult, unitUsd: round(unit0, 4), upstream: baseUp, cashUsd: at(baseMult * unit0) } },
      internal: ledger.ratios().map((r) => ({
        ...r,
        role: r.model === PUBLIC_MODEL ? "public" : "internal",
        locked: r.modelRatio === LOCKED.modelRatio && r.completionRatio === LOCKED.completionRatio,
        channels: channels.filter((c) => c.models.includes(r.model)).map((c) => {
          const up = c.mapping[r.model] || r.model;
          return { id: c.id, name: c.name, state: c.state, upstream: up, multiplier: multiplierFor(pool0, up).plan };
        }),
      })),
      range,
      perf: [...combined.values()].sort((a, b) => b.requests - a.requests).map((m) => {
        const f = money.get(m.model);
        return { ...perfRow(m), label: labels.get(m.model) || m.model, customerRequests: f?.requests || 0, recognizedUsd: f?.recognizedUsd || 0, marginUsd: f?.marginUsd || 0, marginPct: f?.marginPct ?? null,
          routes: m.routes.length > 1 ? m.routes.sort((a, b) => b.requests - a.requests).map((r) => ({ ...perfRow(r), label: r.model === ECO_MODEL ? "Eco 路由" : r.model === PUBLIC_MODEL ? "完整路由" : r.model })) : [] };
      }),
      routing: network.routeMix(days),
      registry: models.view(),
      kimiProbe: network.kimiProbe(),
      settings: models.settings(),
      gateway: await routing.view(),
      channels: channels.filter((c) => !c.sourceId).map((c) => ({ id: c.id, name: c.name, state: c.state, kimi: c.cloneId ? channels.find((k) => k.id === c.cloneId)?.state : null })),
      groups: actions.servedGroups(),
      pools: upstream.state().pools.map((p) => ({ id: p.id, name: p.name })),
      issues, issuesError, catalog, days,
    };
  });
  put("/model-settings", ({ body }) => models.saveSettings(body), live("model.settings", owner()));
  post("/models", ({ body }) => models.save(body, null, {}), own("model.create"));
  put("/models/:id", ({ params, body, session }) => {
    const m = models.list().find((x) => x.id === params.id);
    if (m?.status === "published" && !cfg.writes) throw new HttpError(423, "readonly", "目前為唯讀模式，無法修改已上線模型");
    return models.save(body, params.id, { canPublish: isOwner(session) });
  }, own("model.update", { before: ({ params }) => { const m = models.list().find((x) => x.id === params.id); return m && { name: m.name, upstreamModel: m.upstreamModel, modelRatio: m.modelRatio, completionRatio: m.completionRatio, cacheRatio: m.cacheRatio, costMultiplier: m.costMultiplier, sell: m.sell, groups: m.groups }; } }));
  del("/models/:id", ({ params, session }) => {
    if (models.list().find((x) => x.id === params.id)?.everPublished) needOwner(session, "刪除曾上線的模型需要擁有者權限");
    return models.remove(params.id);
  }, own("model.delete"));
  post("/models/:id/test", ({ params, session }) => {
    const m = models.list().find((x) => x.id === params.id);
    if (m && m.status !== "published" && m.status !== "publishing") needOwner(session, "測試未上線的模型會暫時寫入價格，需要擁有者權限");
    return models.test(params.id, who(session));
  }, live("model.test"));
  post("/models/:id/publish", ({ params, session }) => models.publish(params.id, who(session)), live("model.publish", owner()));
  post("/models/:id/unpublish", ({ params, session }) => models.unpublish(params.id, who(session)), live("model.unpublish", owner()));

  // ---------- network ----------
  get("/network", async ({ q }) => {
    const mem = membership.state();
    return { ...(await network.report(q.get("range") || "24h")), routing: await routing.view(), tierGroups: mem.enabled ? mem.tiers.filter((t) => !t.base).map((t) => t.group) : [] };
  });
  get("/routing", async ({ q }) => {
    const range = q.get("range") || "24h";
    const days = range === "30d" ? 30 : range === "7d" ? 7 : 1;
    const [rtView, mixLive, net] = await Promise.all([
      routing.view(),
      routing.routeMixLive(range === "30d" ? "30d" : range === "7d" ? "7d" : "24h"),
      network.report(range),
    ]);
    const diskMix = network.routeMix(days);
    const liveData = mixLive.ok ? mixLive.data : null;
    const liveReasons = liveData?.jsonl?.by_reason || liveData?.by_reason || {};
    const countReason = (needle) =>
      Object.entries(liveReasons).reduce((s, [k, n]) => (String(k).includes(needle) ? s + (Number(n) || 0) : s), 0);
    const diskReason = (needle) =>
      (diskMix.reasons || []).reduce((s, r) => (String(r.reason).includes(needle) ? s + (Number(r.count) || 0) : s), 0);
    const fallbacks = {
      eco_fallback_1214: liveData ? countReason("eco_fallback_1214") : diskReason("eco_fallback_1214"),
      cross_fallback_kimi: liveData ? countReason("cross_fallback_kimi") : diskReason("cross_fallback_kimi"),
      cross_fallback_deepseek: liveData ? countReason("cross_fallback_deepseek") : diskReason("cross_fallback_deepseek"),
    };
    // Collect recent fallback rows from route-mix JSONL (read-only mount)
    const fallbackEvents = [];
    try {
      for (const { day, rows } of (ledger.mix.recentRows ? ledger.mix.recentRows(days) : [])) {
        for (const r of rows) {
          const rs = String(r.reason || "");
          if (rs.includes("eco_fallback_1214") || rs.includes("cross_fallback_")) {
            fallbackEvents.push({ day, ts: r.ts, pool: r.pool, reason: rs, clientModel: r.client_model, upstream: r.upstream_model, status: r.status });
          }
        }
      }
    } catch { /* optional JSONL events */ }
    const channels = ledger.channels();
    const dsChannels = channels.filter((c) => !c.sourceId && c.models.includes(PUBLIC_MODEL));
    const kimiChannels = channels.filter((c) => c.tag?.startsWith("cd-kimi-") || c.models.includes("kimi-k3.2-flash"));
    const accs = upstream.view().accounts || [];
    return {
      range,
      routing: rtView,
      liveMix: liveData,
      liveMixOk: mixLive.ok,
      liveMixError: mixLive.error,
      diskMix,
      fallbacks,
      fallbackEvents: fallbackEvents.sort((a, b) => String(b.ts).localeCompare(String(a.ts))).slice(0, 40),
      crossFallback: rtView.crossFallback || net.gateway?.crossFallback || null,
      services: net.services,
      detectors: net.detectors,
      gateway: net.gateway,
      policy: net.policy,
      kimiProbe: net.status?.kimi || null,
      channels: {
        deepseek: { total: dsChannels.length, active: dsChannels.filter((c) => c.state === "active").length, disabled: dsChannels.filter((c) => c.state !== "active").length },
        kimi: { total: kimiChannels.length, active: kimiChannels.filter((c) => c.state === "active").length, disabled: kimiChannels.filter((c) => c.state !== "active").length },
      },
      accounts: accs.map((a) => ({
        id: a.id,
        label: a.label,
        tier: a.tier,
        state: a.channel?.state || "unknown",
        remainingPct: a.quota?.live?.remainingPct ?? a.quota?.estimate?.remainingPct ?? null,
        quotaSource: a.quota?.live ? "live" : "estimate",
        kimiState: a.channel?.cloneId ? (channels.find((k) => k.id === a.channel.cloneId)?.state || null) : null,
      })),
    };
  });
  put("/routing", async ({ body }) => (await routing.save(body), routing.view()), live("routing.update", owner({ before: () => routing.read().settings || {} })));
  put("/routing/cross-fallback", async ({ body }) => {
    const patch = {};
    if (body.enabled != null) patch.cross_model_fallback_enabled = Boolean(body.enabled);
    if (body.clampMaxTokens != null) patch.cross_model_clamp_max_tokens = Boolean(body.clampMaxTokens);
    if (body.failureThreshold != null && body.failureThreshold !== "") patch.cross_model_breaker_failures = Math.trunc(amount(body.failureThreshold, { min: 1, max: 20, label: "熔斷門檻" }));
    if (body.cooldownMs != null && body.cooldownMs !== "") patch.cross_model_breaker_cooldown_ms = Math.trunc(amount(body.cooldownMs, { min: 10000, max: 600000, label: "冷卻毫秒" }));
    await routing.save(patch);
    return routing.view();
  }, live("routing.cross_fallback", owner({ before: () => routing.read().settings || {} })));
  post("/routing/cross-fallback/reset", async ({ body }) => routing.resetCrossBreaker(body?.family || "all"), live("routing.cross_fallback_reset", owner()));
  post("/network/probe", async () => {
    const r = await gateway.sidecar("/api/status-history/probe", { method: "POST", body: { force: true, model: "deepseek" }, timeout: 30000 });
    network.invalidate();
    return { sample: r.sample, cached: Boolean(r.cached) };
  }, live("network.probe"));
  post("/network/probe-kimi", async () => {
    const r = await gateway.sidecar("/api/status-history/probe", { method: "POST", body: { force: true, model: "kimi" }, timeout: 30000 });
    network.invalidate();
    return { ok: r.ok !== false, sample: r.sample, error: r.error || null };
  }, live("network.probe_kimi"));
  put("/network/probe-interval", async ({ body }) => {
    const minutes = Number(body?.intervalMinutes);
    if (minutes !== 10 && minutes !== 60) throw bad("interval_invalid", "探測間隔只能是 10 分鐘或 1 小時");
    const r = await gateway.sidecar("/api/status-history/interval", { method: "PUT", body: { intervalMinutes: minutes } });
    network.invalidate();
    return { intervalMinutes: r.interval_minutes || minutes };
  }, live("network.probe_interval", owner()));
  put("/network/policy", ({ body }) => {
    const mem = membership.state();
    const tier = mem.enabled && Object.keys(body.groupLimits || {}).find((g) => mem.tiers.some((t) => !t.base && t.group === g));
    if (tier) throw bad("tier_group", `${tier} 由會員等級管理，請到會員等級設定修改限流`);
    return actions.setPolicy(body);
  }, live("network.policy", owner({ before: () => { const o = ledger.options(); return Object.fromEntries(["RetryTimes", "AutomaticRetryStatusCodes", "AutomaticDisableStatusCodes", "AutomaticDisableChannelEnabled", "AutomaticEnableChannelEnabled", "RegisterEnabled", "ModelRequestRateLimitEnabled", "ModelRequestRateLimitCount", "ModelRequestRateLimitSuccessCount", "ModelRequestRateLimitDurationMinutes", "ModelRequestRateLimitGroup"].map((k) => [k, o[k] ?? null])); } })));
  post("/network/free-card-billing", async () => (await gateway.sidecar("/api/pay/admin/free-card-billing/run", { method: "POST", body: {}, timeout: 60000 })).status, live("network.free_card_billing", owner()));

  // ---------- logs & tokens ----------
  const logFilter = (q) => {
    const w = rangeWindow(q.get("range") || "24h");
    const at = (k) => { const t = Date.parse(q.get(k) || ""); return Number.isFinite(t) ? Math.floor(t / 1000) : null; };
    const opt = (k) => (q.get(k) ? num(q.get(k), null) ?? undefined : undefined);
    const from = at("from"), to = at("to");
    return {
      start: from ?? (to != null ? Math.max(0, to - (w.end - w.start)) : w.start), end: to ?? (from != null ? Math.floor(Date.now() / 1000) + 1 : w.end),
      type: num(q.get("type"), 0) || undefined, userId: num(q.get("user"), 0) || undefined, channel: num(q.get("channel"), 0) || undefined, q: str(q.get("q"), 100), model: str(q.get("model"), 100) || undefined,
      minSec: opt("min"), maxSec: opt("max"), error: str(q.get("error"), 80) || undefined, status: num(q.get("status"), 0) || undefined,
      flag: str(q.get("flag"), 20) || undefined, exclude: q.get("scope") === "customers" ? [...finance.internalSet()] : [],
      sort: q.get("sort") === "slow" ? "slow" : undefined,
    };
  };
  get("/logs", ({ q }) => {
    const pg = page(q);
    const f = logFilter(q);
    const u = f.userId ? ledger.user(f.userId) : null;
    return { ...ledger.logs({ ...pg, ...f }), stats: ledger.logStats(f), user: u && { id: u.id, username: u.username }, page: pg.page, channels: ledger.channels().filter((c) => !c.sourceId).map((c) => ({ id: c.id, name: c.name })), models: finance.publicModels() };
  });
  get("/logs/export", ({ q }) => {
    const { items } = ledger.logs({ ...logFilter(q), limit: 10000 });
    return { file: { name: `logs-${dayKey(Date.now() / 1000)}.csv`, type: "text/csv; charset=utf-8", body: csv([["時間", "at"], ["類型", "type"], ["客戶 ID", "userId"], ["客戶", "username"], ["金鑰", "token"], ["金鑰 ID", "tokenId"], ["模型", "model"], ["上游模型", (r) => r.ecoUse === "eco" ? "Eco 路由" : (r.upstreamModel || "")], ["Eco 使用", (r) => r.ecoUse === "eco" ? "是" : r.ecoUse === "full" ? "否" : r.ecoUse === "unknown" ? "未知" : ""], ["省下計劃額度", (r) => r.planCreditSaved == null ? "" : r.planCreditSaved], ["渠道", "channel"], ["群組", "group"], ["Deep", "deep"], ["輸入", "prompt"], ["快取", "cache"], ["輸出", "completion"], ["秒", "seconds"], ["首字毫秒", "ttftMs"], ["IP", "ip"], ["請求 ID", "requestId"], ["上游請求 ID", "upstreamRequestId"], ["內容", "content"]], items) } };
  }, { role: "operator", audit: "logs.export" });
  get("/tokens", ({ q }) => {
    const pg = page(q);
    const userId = num(q.get("user"), 0) || (q.get("mine") ? cfg.newApiUserId : undefined);
    const r = ledger.tokens({ ...pg, q: str(q.get("q"), 80), userId });
    const denied = new Set(routing.read().denied_tokens || []);
    const modes = new Map(passes.billingModes().filter((m) => m.tokenId).map((m) => [m.tokenId, m.mode]));
    return { ...r, items: r.items.map((t) => ({ ...t, denied: denied.has(t.id), billingMode: modes.get(t.id) || null, groups: actions.tokenGroups(t.userId) })), page: pg.page, serviceUserId: Number(cfg.newApiUserId), groups: actions.tokenGroups(userId || cfg.newApiUserId), models: [PUBLIC_MODEL, ...models.list().filter((m) => ["published", "external"].includes(m.status)).map((m) => m.name)] };
  });
  get("/token-groups", ({ q }) => ({ groups: actions.tokenGroups(num(q.get("user"), 0)) }));
  post("/tokens", ({ body }) => actions.createToken(body), live("token.create", owner({ stepUp: true })));
  const guardToken = (params, session) => {
    if (String(actions.tokenRow(params.id).user_id) === cfg.newApiUserId) needOwner(session, "修改服務帳號的金鑰需要擁有者權限");
  };
  put("/tokens/:id", ({ params, body, session }) => {
    guardToken(params, session);
    if ("group" in body && str(body.group, 40) !== (tokenSnap({ params })?.group || "")) needOwner(session, "修改金鑰的計費群組需要擁有者權限");
    return actions.updateToken(params.id, body);
  }, live("token.update", { before: tokenSnap }));
  post("/tokens/:id/status", ({ params, body, session }) => (guardToken(params, session), actions.tokenStatus(params.id, Boolean(body.enabled))), live("token.status", { before: tokenSnap }));
  post("/tokens/:id/deny", async ({ params, body, session }) => {
    const tid = Number(params.id);
    guardToken(params, session);
    await routing.requireSupport();
    await routing.write((d) => { d.denied_tokens = d.denied_tokens.filter((x) => x !== tid); if (body.denied) d.denied_tokens.push(tid); });
    return { id: tid, denied: Boolean(body.denied) };
  }, live("token.deny"));
  post("/tokens/:id/rotate", ({ params }) => actions.rotateToken(params.id), live("token.rotate", owner({ stepUp: true })));
  del("/tokens/:id", ({ params }) => actions.deleteToken(params.id), live("token.delete", owner({ stepUp: true, before: tokenSnap })));

  // ---------- pricing & promos ----------
  get("/pricing", async ({ session }) => {
    await refreshPacks();
    const pricing = ledger.conf("pricing.json", null);
    const site = ledger.conf("site.json", null);
    const override = ledger.conf("billing-override.json", {});
    const groups = ledger.optionMap("GroupRatio");
    const served = new Set(actions.servedGroups());
    const users = ledger.users();
    const viewer = !roleAtLeast(session.operator.role, "operator");
    const hide = (c) => (viewer ? mask(c) : c);
    const idx = ledger.userIndex();
    const promoUse = new Map();
    for (const [k, v] of Object.entries(ledger.pay("credits.json", {}).creditedKeys || {})) {
      if (!k.startsWith("promo:") || v?.pending) continue;
      const cut = k.lastIndexOf(":");
      const code = k.slice(6, cut), uid = userIdOf(k.slice(cut + 1));
      if (!promoUse.has(code)) promoUse.set(code, []);
      promoUse.get(code).push({ userId: uid, username: idx.get(uid)?.username || "", at: v?.at || v?.createdAt || null });
    }
    const promos = Object.values(ledger.pay("promos.json", {}).promos || {}).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map((p) => ({ ...p, code: hide(p.code), users: (promoUse.get(String(p.code).toUpperCase()) || []).slice(0, 200) }));
    const features = await gateway.knownFeatures();
    const signup = ledger.conf("signup-invites.json", null);
    const ladder = ledger.pay("invite-ladder.json", {});
    const outbox = ledger.pay("invite-outbox.json", {}).events || [];
    const freeApi = ledger.conf("free-api-promo.json", null);
    const relations = Object.values(ladder.relations || {}).map((r) => ({
      inviterId: userIdOf(r.inviter_user_id ?? r.inviter_id ?? r.inviterId),
      inviteeId: userIdOf(r.invitee_user_id ?? r.invitee_id ?? r.inviteeId),
      status: r.status || r.state || "",
      at: r.created_at || r.bound_at || null,
    }));
    const { pool, unit, accounts: unitAccounts } = upstream.poolUnit();
    const active = ledger.channels().filter((c) => !c.sourceId && c.state === "active");
    const flashUp = active.find((c) => c.models.includes(PUBLIC_MODEL))?.mapping[PUBLIC_MODEL] || PUBLIC_MODEL;
    const ecoUp = active.find((c) => c.models.includes(ECO_MODEL))?.mapping[ECO_MODEL] || ECO_MODEL;
    const cash = (up) => { const m = multiplierFor(pool, up).plan; return { upstream: up, multiplier: m, ...Object.fromEntries(Object.entries(LOCKED.face).map(([k, v]) => [k, round(v * m * unit, 6)])) }; };
    const mem = membership.state();
    const tierGroups = new Set(mem.enabled ? mem.tiers.filter((t) => !t.base).map((t) => t.group) : []);
    return {
      pricing,
      site,
      override,
      ratios: ledger.ratios(models.list().filter((m) => ["published", "external"].includes(m.status)).map((m) => m.name)),
      models: models.view().map((m) => ({ id: m.id, name: m.name, label: m.label, status: m.status, upstreamModel: m.upstreamModel, sellUsd: m.sellUsd, faceUsd: m.faceUsd, cost: m.cost, live: m.live, cacheFree: m.cacheFree !== false, cacheFreeNow: m.cacheFreeNow })),
      locked: { modelRatio: LOCKED.modelRatio, completionRatio: LOCKED.completionRatio, cacheRatio: LOCKED.cacheRatio, peak: LOCKED.peakGroupRatio, offPeak: LOCKED.offPeakGroupRatio, face: LOCKED.face },
      groups: Object.entries(groups).map(([name, ratio]) => ({ name, ratio, managed: ["default", "standard", "promo", "pentest"].includes(name) || tierGroups.has(name), tier: tierGroups.has(name), served: served.has(name), users: users.filter((u) => u.group === name).length })),
      packs: finance.packList(),
      costHelper: { multipliers: pool.multipliers, tiers: pool.tiers, monthlyUsd: pool.monthlyUsd, unitUsd: round(unit, 4), accounts: unitAccounts, flash: cash(flashUp), eco: cash(ecoUp) },
      holidays: { ...(pricing?.schedule?.cn_holidays || {}), extra: ledger.conf("cn-holidays.json", {})?.years || {}, gap: holidayGap(), editable: features.includes("holidays") },
      promoExpiry: features.includes("promo_expiry"),
      campaigns: campaigns.list(),
      freeApi: freeApi && { enabled: freeApi.enabled, startsAt: freeApi.starts_at, endsAt: freeApi.ends_at, active: Boolean(override.free_api_active), reason: override.free_api_reason || "" },
      promos,
      redemptions: ledger.redemptions().map((r) => (viewer ? { ...r, code: mask(r.code) } : r)),
      signupInvites: Object.entries(signup?.invites || {}).map(([code, v]) => ({ code: hide(code), deep: v.deep, note: v.note || "" })),
      invite: {
        program: ledger.conf("invite-program.json", null),
        commissions: await gateway.sidecar("/api/pay/admin/invite/commissions?limit=60").catch(() => null),
        codes: Object.keys(ladder.codes || {}).length,
        relations: relations.map((r) => ({ ...r, inviter: idx.get(r.inviterId)?.username || "", invitee: idx.get(r.inviteeId)?.username || "" })),
        rewards: (ladder.ledger || []).slice(0, 50).map((r) => ({ id: r.id, userId: userIdOf(r.user_id), username: idx.get(userIdOf(r.user_id))?.username || "", deep: num(r.amount_deep), reason: r.reason || "", status: r.status || "", at: r.created_at })),
        legacy: users.filter((u) => u.inviterId).map((u) => ({ inviteeId: u.id, invitee: u.username, inviterId: u.inviterId, inviter: idx.get(u.inviterId)?.username || "" })),
        outbox: outbox.slice(-30).reverse().map((e) => {
          const pl = e.payload || {};
          const uid = userIdOf(pl.user_id ?? pl.invitee_id ?? pl.inviter_id);
          return { id: e.id, type: e.type, status: e.status, attempts: e.attempts, error: e.last_error || pl.error_code || null, at: e.updated_at || e.created_at, inviteeId: userIdOf(pl.invitee_id), userId: uid, username: idx.get(uid)?.username || "" };
        }),
      },
    };
  });
  const confirmUnlocked = (peak, offPeak, ok) => {
    const off = (peak != null && peak !== "" && Number(peak) !== LOCKED.peakGroupRatio) || (offPeak != null && offPeak !== "" && Number(offPeak) !== LOCKED.offPeakGroupRatio);
    if (off && !ok) throw new HttpError(409, "unlocked_ratio", `倍率偏離既定的尖峰 ${LOCKED.peakGroupRatio}／離峰 ${LOCKED.offPeakGroupRatio}，請再次確認`);
  };
  put("/pricing", async ({ body }) => { confirmUnlocked(body.peak, body.offPeak, body.confirmUnlocked); const r = await actions.setPricing({ peak: body.peak, offPeak: body.offPeak, promo: body.promo, headline: body.headline }); await runJob("models", () => models.reconcile()); return { ...r, warning: jobs.models.error }; }, live("pricing.update", owner({ before: pricingSnap })));
  post("/pricing/sync", async () => { const r = await gateway.sidecar("/api/pricing/sync", { method: "POST", body: {} }); ledger.invalidate(); return { ok: true, detail: r.billing_sync?.detail }; }, live("pricing.sync"));
  put("/groups/:name", ({ params, body }) => actions.setGroupRatio(params.name, body.ratio, { attach: body.attach !== false }), live("group.ratio", owner({ before: ({ params }) => ({ ratio: ledger.optionMap("GroupRatio")[params.name] ?? null }) })));
  post("/groups/:name/attach", async ({ params }) => ({ attached: await actions.attachGroup(params.name) }), live("group.attach", owner()));
  put("/site", async ({ body, session }) => {
    if (body.cacheHitFree != null || body.welcomeDeep != null) needOwner(session, "修改快取計費或新用戶贈送需要擁有者權限");
    const r = await actions.setSite(body);
    if (body.cacheHitFree != null) { await runJob("models", () => models.reconcile()); return { ...r, warning: jobs.models.error }; }
    return r;
  }, live("site.update", { before: siteSnap }));
  put("/holidays", async ({ body }) => {
    if (!(await gateway.sidecarFeatures()).includes("holidays")) throw new HttpError(409, "unsupported", "付款服務尚未支援假日設定");
    return gateway.sidecar("/api/pay/admin/holidays", { method: "PUT", body: { year: Number(body.year), holiday_ranges: body.ranges || [], makeup_workdays: body.makeup || [], source: str(body.source, 200), remove: Boolean(body.remove) } });
  }, live("holidays.update", owner()));

  const guardCampaign = (session, effects = {}) => {
    const priced = ["peakRatio", "offPeakRatio", "promoRatio", "cacheHitFree", "welcomeDeep"].some((k) => effects?.[k] != null && effects[k] !== "");
    if (priced) needOwner(session, "調整售價或贈送的活動需要擁有者權限");
  };
  const guardExisting = (session, cid) => guardCampaign(session, campaigns.get(cid).effects);
  post("/campaigns", ({ body, session }) => (guardCampaign(session, body.effects), campaigns.create(body, who(session))), own("campaign.create"));
  put("/campaigns/:id", ({ params, body, session }) => {
    guardExisting(session, params.id);
    guardCampaign(session, body.effects);
    return campaigns.update(params.id, body);
  }, own("campaign.update"));
  del("/campaigns/:id", ({ params, session }) => (guardExisting(session, params.id), campaigns.remove(params.id)), own("campaign.delete"));
  post("/campaigns/:id/schedule", ({ params, body, session }) => {
    guardExisting(session, params.id);
    const c = campaigns.get(params.id);
    if (body.on !== false) confirmUnlocked(c.effects.peakRatio, c.effects.offPeakRatio, body.confirmUnlocked);
    return campaigns.schedule(params.id, body.on !== false);
  }, own("campaign.schedule"));
  post("/campaigns/:id/start", ({ params, body, session }) => {
    guardExisting(session, params.id);
    const c = campaigns.get(params.id);
    confirmUnlocked(c.effects.peakRatio, c.effects.offPeakRatio, body.confirmUnlocked);
    return campaigns.start(params.id);
  }, live("campaign.start"));
  post("/campaigns/:id/end", ({ params, session }) => {
    guardExisting(session, params.id);
    const c = campaigns.get(params.id);
    if (["active", "starting", "ending"].includes(c.status) && !cfg.writes) throw new HttpError(423, "readonly", "目前為唯讀模式，無法結束進行中的活動");
    return campaigns.end(params.id);
  }, own("campaign.end"));

  post("/promos", async ({ body, session }) => {
    const deep = amount(body.deep, { label: "Deep" });
    const max = Math.trunc(amount(body.maxUses, { min: 1, max: 1e6, label: "次數上限" }));
    if (!/^[A-Za-z0-9_-]{2,64}$/.test(str(body.code, 64))) throw bad("invalid_code", "優惠碼只能使用 2 至 64 個英文字母、數字、- 或 _");
    let expires;
    if (body.expiresAt) {
      const t = Date.parse(body.expiresAt);
      if (!(t > Date.now())) throw bad("invalid_expiry", "到期時間必須晚於現在");
      if (!(await gateway.sidecarFeatures()).includes("promo_expiry")) throw new HttpError(409, "unsupported", "付款服務尚未支援優惠碼到期時間");
      expires = new Date(t).toISOString();
    }
    return spend(session, "promo", deep * max, () => gateway.sidecar("/api/pay/admin/promos", { method: "POST", body: { code: str(body.code, 64), deep, max_uses: max, name: str(body.name, 64), note: str(body.note, 200), expires_at: expires } }));
  }, live("promo.create", { idem: true }));
  post("/promos/:code/revoke", ({ params }) => gateway.sidecar(`/api/pay/admin/promos/${encodeURIComponent(params.code)}/revoke`, { method: "POST", body: {} }), live("promo.revoke"));
  post("/redemptions", ({ body, session }) => spend(session, "redemption", num(body.deep) * num(body.count, 1), () => actions.createRedemptions(body)), live("redemption.create", { idem: true, idemResult: (out) => ({ codes: [], count: out.codes.length, replayed: true }) }));
  post("/redemptions/:id/revoke", ({ params }) => actions.revokeRedemption(params.id), live("redemption.revoke"));
  post("/signup-invites", ({ body, session }) => {
    const deep = amount(body.deep, { max: 1000, label: "Deep" });
    return spend(session, "signup_invite", deep, () => gateway.sidecar("/api/pay/admin/signup-invites", { method: "POST", body: { code: str(body.code, 64), deep, note: str(body.note, 200) } }));
  }, live("signup_invite.save", owner({ idem: true })));
  del("/signup-invites/:code", ({ params }) => gateway.sidecar(`/api/pay/admin/signup-invites/${encodeURIComponent(params.code)}`, { method: "DELETE" }), live("signup_invite.delete", owner()));
  put("/invite-program", ({ body }) => {
    const p = {};
    for (const k of ["rewardsEnabled", "organicFirstTopupBonusEnabled", "inviteLadderUiEnabled", "rebateIncludePasses"]) if (k in body) p[k] = Boolean(body[k]);
    for (const k of ["perFriendInviterDeep", "perFriendInviteeDeep", "firstTopupBonusDeep", "dailySuccessCapPerInviter", "unusedExpiresDays", "activeWindowDays"]) if (body[k] != null && body[k] !== "") p[k] = amount(body[k], { min: 1, max: 1000, label: k });
    if (body.grayscalePercent != null && body.grayscalePercent !== "") p.grayscalePercent = amount(body.grayscalePercent, { min: 0, max: 100, label: "開放比例" });
    if (body.rebatePercent != null && body.rebatePercent !== "") p.rebatePercent = amount(body.rebatePercent, { min: 0, max: 50, label: "返傭比例" });
    if (body.rebateMinClaimDeep != null && body.rebateMinClaimDeep !== "") p.rebateMinClaimDeep = amount(body.rebateMinClaimDeep, { min: 0.01, max: 1000, label: "最低轉入 Deep" });
    if (body.rebateHoldHours != null && body.rebateHoldHours !== "") p.rebateHoldHours = amount(body.rebateHoldHours, { min: 0, max: 720, label: "結算冷卻小時" });
    if (body.rebateCapPerInviteeDeep != null && body.rebateCapPerInviteeDeep !== "") p.rebateCapPerInviteeDeep = amount(body.rebateCapPerInviteeDeep, { min: 0, max: 100000, label: "單人上限 Deep" });
    if (body.rebateDurationDays != null && body.rebateDurationDays !== "") p.rebateDurationDays = amount(body.rebateDurationDays, { min: 0, max: 3650, label: "有效天數" });
    if (body.rebateInviteeBonusDeep != null && body.rebateInviteeBonusDeep !== "") p.rebateInviteeBonusDeep = amount(body.rebateInviteeBonusDeep, { min: 0, max: 1000, label: "受邀人首充獎勵" });
    if (body.activeType != null) {
      if (!["rebate_commission", "cache_hit_free_3d", "rebate_5"].includes(body.activeType)) throw bad("invalid_type", "獎勵類型無效");
      p.activeType = body.activeType;
    }
    if (body.tiers) {
      p.tiers = { ...(ledger.conf("invite-program.json", {})?.tiers || {}) };
      for (const k of ["3", "5", "10"]) if (body.tiers[k] != null && body.tiers[k] !== "") p.tiers[k] = amount(body.tiers[k], { min: 1, max: 1000, label: `${k} 位好友獎勵` });
    }
    if (p.perFriendInviteeDeep) p.inviteeBonusDeep = p.perFriendInviteeDeep;
    return gateway.sidecar("/api/pay/invite-program", { method: "PUT", body: { program: p } });
  }, live("invite_program.update", owner({ before: () => ledger.conf("invite-program.json", {}) })));
  post("/invite/commissions/:id/reverse", ({ params, body }) =>
    gateway.sidecar(`/api/pay/admin/invite/commissions/${encodeURIComponent(params.id)}/reverse`, {
      method: "POST",
      body: { reason: str(body?.reason || "admin_reverse", 120) },
    }), live("invite_commission.reverse", owner()));

  // ---------- notifications ----------
  get("/notifications", () => ({ items: notify.list(200), rules: notify.rules(), target: notify.target(), unread: notify.unread(), broadcasts: notify.broadcasts(), groups: Object.keys(ledger.optionMap("GroupRatio")) }));
  put("/notifications/rules", ({ body }) => notify.saveRules(body), own("notify.rules", owner({ before: () => notify.rules() })));
  post("/notifications/read", ({ body }) => (notify.markRead(body.id), { ok: true }), { role: "viewer" });
  post("/notifications/test", ({ session }) => notify.push({ key: "test", title: "測試通知", body: `由 ${who(session)} 發送`, mail: true, force: true, link: "#/notifications" }), own("notify.test"));
  post("/notifications/scan", async () => ({ created: await scan() }), own("notify.scan"));
  const mailUsers = () => { const internal = finance.internalSet(); return ledger.users().filter((u) => !internal.has(u.id)); };
  post("/broadcasts/preview", ({ body }) => {
    const to = notify.audience(mailUsers(), body);
    return { total: to.length, sample: to.slice(0, 5).map((u) => u.email.replace(/^(.).*(@.*)$/, "$1•••$2")) };
  }, owner());
  post("/broadcasts", ({ body, session }) => notify.broadcast(mailUsers(), body, who(session)), live("broadcast.send", owner({ idem: true, stepUp: true })));

  // ---------- sidecar feature proxies (tickets, community, changelog, growth) ----------
  const adminHdrs = (session) => ({
    "X-CD-Operator": who(session),
    "X-CD-Admin-Operator": who(session),
    "X-CD-Admin-Role": session.operator.role,
  });
  const sidecarCall = async (p, opts = {}) => {
    try {
      return await gateway.sidecar(p, opts);
    } catch (e) {
      if (e?.extra?.upstreamStatus === 404) throw new HttpError(404, "not_found", e.message || "找不到此介面");
      throw e;
    }
  };
  const queryObj = (q) => Object.fromEntries(q.entries());

  // Tickets & MCP (/admin/api/tickets* -> sidecar /api/pay/admin/tickets*)
  get("/tickets/badge", ({ session }) => sidecarCall("/api/pay/admin/tickets/badge", { extraHeaders: adminHdrs(session) }));
  get("/tickets/settings", ({ session }) => sidecarCall("/api/pay/admin/tickets/settings", { extraHeaders: adminHdrs(session) }));
  put("/tickets/settings", ({ body, session }) => sidecarCall("/api/pay/admin/tickets/settings", { method: "PUT", body, extraHeaders: adminHdrs(session) }), owner({ audit: "tickets.settings", stepUp: true }));
  get("/tickets/audit", ({ q, session }) => sidecarCall("/api/pay/admin/tickets/audit", { query: queryObj(q), extraHeaders: adminHdrs(session) }), { role: "operator" });
  get("/tickets/mcp/tokens", ({ session }) => sidecarCall("/api/pay/admin/tickets/mcp/tokens", { extraHeaders: adminHdrs(session) }), owner());
  post("/tickets/mcp/tokens", ({ body, session }) => sidecarCall("/api/pay/admin/tickets/mcp/tokens", { method: "POST", body, extraHeaders: adminHdrs(session) }), owner({ audit: "tickets.mcp_token_create", stepUp: true }));
  put("/tickets/mcp/tokens/:id", ({ params, body, session }) => sidecarCall(`/api/pay/admin/tickets/mcp/tokens/${encodeURIComponent(params.id)}`, { method: "PUT", body, extraHeaders: adminHdrs(session) }), owner({ audit: "tickets.mcp_token_update", stepUp: true }));
  post("/tickets/mcp/tokens/:id/revoke", ({ params, body, session }) => sidecarCall(`/api/pay/admin/tickets/mcp/tokens/${encodeURIComponent(params.id)}/revoke`, { method: "POST", body, extraHeaders: adminHdrs(session) }), owner({ audit: "tickets.mcp_token_revoke", stepUp: true }));
  del("/tickets/attachments/:id", ({ params, session }) => sidecarCall(`/api/pay/admin/tickets/attachments/${encodeURIComponent(params.id)}`, { method: "DELETE", extraHeaders: adminHdrs(session) }), owner({ audit: "tickets.attachment_delete", stepUp: true }));
  get("/tickets", ({ q, session }) => sidecarCall("/api/pay/admin/tickets", { query: queryObj(q), extraHeaders: adminHdrs(session) }));
  get("/tickets/:publicId/attachments/:id", async ({ params, session }) => {
    const r = await gateway.sidecarRaw(`/api/pay/admin/tickets/${encodeURIComponent(params.publicId)}/attachments/${encodeURIComponent(params.id)}`, { extraHeaders: adminHdrs(session) });
    const disp = r.headers.get("content-disposition") || `attachment; filename="attachment-${params.id}"`;
    const m = /filename="([^"]+)"/.exec(disp);
    return {
      file: {
        name: m ? m[1] : `attachment-${params.id}`,
        type: r.headers.get("content-type") || "application/octet-stream",
        body: r.body,
        cacheControl: "private, no-store",
        headers: {
          "Content-Disposition": disp,
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": r.headers.get("content-security-policy") || "sandbox; default-src 'none'",
        },
      },
    };
  });
  get("/tickets/:publicId", ({ params, session }) => sidecarCall(`/api/pay/admin/tickets/${encodeURIComponent(params.publicId)}`, { extraHeaders: adminHdrs(session) }));
  put("/tickets/:publicId", ({ params, body, session }) => sidecarCall(`/api/pay/admin/tickets/${encodeURIComponent(params.publicId)}`, { method: "PUT", body, extraHeaders: adminHdrs(session) }), own("tickets.triage"));
  post("/tickets/:publicId/reply", ({ params, body, session }) => sidecarCall(`/api/pay/admin/tickets/${encodeURIComponent(params.publicId)}/reply`, { method: "POST", body, extraHeaders: adminHdrs(session) }), own("tickets.reply"));
  post("/tickets/:publicId/note", ({ params, body, session }) => sidecarCall(`/api/pay/admin/tickets/${encodeURIComponent(params.publicId)}/note`, { method: "POST", body, extraHeaders: adminHdrs(session) }), own("tickets.note"));
  post("/tickets/:publicId/drafts/:msgId/approve", ({ params, body, session }) => sidecarCall(`/api/pay/admin/tickets/${encodeURIComponent(params.publicId)}/drafts/${encodeURIComponent(params.msgId)}/approve`, { method: "POST", body, extraHeaders: adminHdrs(session) }), own("tickets.draft_approve"));
  post("/tickets/:publicId/drafts/:msgId/reject", ({ params, body, session }) => sidecarCall(`/api/pay/admin/tickets/${encodeURIComponent(params.publicId)}/drafts/${encodeURIComponent(params.msgId)}/reject`, { method: "POST", body, extraHeaders: adminHdrs(session) }), own("tickets.draft_reject"));

  // Community Forum (/admin/api/community* -> sidecar /api/pay/admin/community*)
  get("/community/overview", ({ session }) => sidecarCall("/api/pay/admin/community/overview", { extraHeaders: adminHdrs(session) }));
  get("/community/reports", ({ q, session }) => sidecarCall("/api/pay/admin/community/reports", { query: queryObj(q), extraHeaders: adminHdrs(session) }));
  get("/community/threads", ({ q, session }) => sidecarCall("/api/pay/admin/community/threads", { query: queryObj(q), extraHeaders: adminHdrs(session) }));
  get("/community/points/ledger", ({ q, session }) => sidecarCall("/api/pay/admin/community/points/ledger", { query: queryObj(q), extraHeaders: adminHdrs(session) }));
  get("/community/mod-log", ({ q, session }) => sidecarCall("/api/pay/admin/community/mod-log", { query: queryObj(q), extraHeaders: adminHdrs(session) }));
  post("/community/reports/:id/resolve", ({ params, body, session }) => sidecarCall(`/api/pay/admin/community/reports/${encodeURIComponent(params.id)}/resolve`, { method: "POST", body, extraHeaders: adminHdrs(session) }), own("community.report_resolve"));
  post("/community/threads/:id/moderate", async ({ params, body, session }) => {
    if (["remove", "delete"].includes(String(body?.action || ""))) {
      needOwner(session, "永久移除討論串需要擁有者權限");
      await auth.stepUp(session.operator.id, body);
    }
    return sidecarCall(`/api/pay/admin/community/threads/${encodeURIComponent(params.id)}/moderate`, { method: "POST", body, extraHeaders: adminHdrs(session) });
  }, own("community.thread_mod"));
  post("/community/posts/:id/moderate", async ({ params, body, session }) => {
    if (["remove", "delete"].includes(String(body?.action || ""))) {
      needOwner(session, "永久移除回覆需要擁有者權限");
      await auth.stepUp(session.operator.id, body);
    }
    return sidecarCall(`/api/pay/admin/community/posts/${encodeURIComponent(params.id)}/moderate`, { method: "POST", body, extraHeaders: adminHdrs(session) });
  }, own("community.post_mod"));
  post("/community/users/:publicId/mute", ({ params, body, session }) => sidecarCall(`/api/pay/admin/community/users/${encodeURIComponent(params.publicId)}/mute`, { method: "POST", body, extraHeaders: adminHdrs(session) }), own("community.user_mute"));
  post("/community/points/adjust", ({ body, session }) => sidecarCall("/api/pay/admin/community/points/adjust", { method: "POST", body, extraHeaders: adminHdrs(session) }), owner({ audit: "community.points_adjust", stepUp: true }));
  put("/community/settings", ({ body, session }) => sidecarCall("/api/pay/admin/community/settings", { method: "PUT", body, extraHeaders: adminHdrs(session) }), owner({ audit: "community.settings", stepUp: true }));

  // Changelog Publisher (/admin/api/changelog* -> sidecar /api/pay/admin/changelog*)
  get("/changelog/audit", ({ q, session }) => sidecarCall("/api/pay/admin/changelog/audit", { query: queryObj(q), extraHeaders: adminHdrs(session) }));
  get("/changelog", ({ q, session }) => sidecarCall("/api/pay/admin/changelog", { query: queryObj(q), extraHeaders: adminHdrs(session) }));
  get("/changelog/:id", ({ params, session }) => sidecarCall(`/api/pay/admin/changelog/${encodeURIComponent(params.id)}`, { extraHeaders: adminHdrs(session) }));
  post("/changelog", ({ body, session }) => sidecarCall("/api/pay/admin/changelog", { method: "POST", body, extraHeaders: adminHdrs(session) }), own("changelog.create"));
  put("/changelog/:id", ({ params, body, session }) => sidecarCall(`/api/pay/admin/changelog/${encodeURIComponent(params.id)}`, { method: "PUT", body, extraHeaders: adminHdrs(session) }), own("changelog.update"));
  post("/changelog/:id/status", ({ params, body, session }) => sidecarCall(`/api/pay/admin/changelog/${encodeURIComponent(params.id)}/status`, { method: "POST", body, extraHeaders: adminHdrs(session) }), own("changelog.status"));
  del("/changelog/:id", ({ params, session }) => sidecarCall(`/api/pay/admin/changelog/${encodeURIComponent(params.id)}`, { method: "DELETE", extraHeaders: adminHdrs(session) }), owner({ audit: "changelog.delete", stepUp: true }));
  post("/changelog/:id/notify", ({ params, body, session }) => sidecarCall(`/api/pay/admin/changelog/${encodeURIComponent(params.id)}/notify`, { method: "POST", body, extraHeaders: adminHdrs(session) }), owner({ audit: "changelog.notify", stepUp: (b) => b?.preview !== true }));

  // Check-in (/admin/api/checkin* -> sidecar /api/pay/admin/checkin*)
  get("/checkin/config", ({ session }) => sidecarCall("/api/pay/admin/checkin/config", { extraHeaders: adminHdrs(session) }));
  get("/checkin/stats", ({ q, session }) => sidecarCall("/api/pay/admin/checkin/stats", { query: queryObj(q), extraHeaders: adminHdrs(session) }));
  put("/checkin/config", ({ body, session }) => sidecarCall("/api/pay/admin/checkin/config", { method: "PUT", body, extraHeaders: adminHdrs(session) }), owner({ audit: "checkin.config", stepUp: true }));
  post("/checkin/ban", ({ body, session }) => {
    const uid = Number(body?.userId);
    if (!(uid > 0)) throw bad("invalid_user_id", "請輸入有效的客戶 ID");
    return sidecarCall(`/api/pay/admin/checkin/user/${encodeURIComponent(uid)}/ban`, { method: "POST", body: { banned: Boolean(body.banned), reason: body.reason }, extraHeaders: adminHdrs(session) });
  }, owner({ audit: "checkin.ban", stepUp: true }));
  post("/checkin/user/:id/ban", ({ params, body, session }) => sidecarCall(`/api/pay/admin/checkin/user/${encodeURIComponent(params.id)}/ban`, { method: "POST", body, extraHeaders: adminHdrs(session) }), owner({ audit: "checkin.ban", stepUp: true }));

  // Stripe Fee Config (/admin/api/stripe-config -> sidecar /api/pay/admin/stripe-config)
  get("/stripe-config", ({ session }) => sidecarCall("/api/pay/admin/stripe-config", { extraHeaders: adminHdrs(session) }));
  put("/stripe-config", ({ body, session }) => sidecarCall("/api/pay/admin/stripe-config", { method: "PUT", body, extraHeaders: adminHdrs(session) }), owner({ audit: "stripe.config", stepUp: true }));

  // Email Engine (/admin/api/email* -> sidecar /api/pay/admin/email*)
  get("/email/overview", ({ q, session }) => sidecarCall("/api/pay/admin/email/overview", { query: queryObj(q), extraHeaders: adminHdrs(session) }));
  get("/email/suppressions", ({ q, session }) => sidecarCall("/api/pay/admin/email/suppressions", { query: queryObj(q), extraHeaders: adminHdrs(session) }));
  get("/email/templates", ({ q, session }) => sidecarCall("/api/pay/admin/email/templates", { query: queryObj(q), extraHeaders: adminHdrs(session) }));
  put("/email/settings", ({ body, session }) => sidecarCall("/api/pay/admin/email/settings", { method: "PUT", body, extraHeaders: adminHdrs(session) }), owner({ audit: "email.settings", stepUp: true }));
  post("/email/campaigns/preview", ({ body, session }) => sidecarCall("/api/pay/admin/email/campaigns/preview", { method: "POST", body, extraHeaders: adminHdrs(session) }), owner());
  post("/email/campaigns", ({ body, session }) => sidecarCall("/api/pay/admin/email/campaigns", { method: "POST", body, extraHeaders: adminHdrs(session) }), owner({ audit: "email.campaign_create", stepUp: true }));
  post("/email/campaigns/:id/pause", ({ params, body, session }) => sidecarCall(`/api/pay/admin/email/campaigns/${encodeURIComponent(params.id)}/pause`, { method: "POST", body, extraHeaders: adminHdrs(session) }), owner({ audit: "email.campaign_pause", stepUp: true }));
  post("/email/campaigns/:id/resume", ({ params, body, session }) => sidecarCall(`/api/pay/admin/email/campaigns/${encodeURIComponent(params.id)}/resume`, { method: "POST", body, extraHeaders: adminHdrs(session) }), owner({ audit: "email.campaign_resume", stepUp: true }));
  post("/email/campaigns/:id/cancel", ({ params, body, session }) => sidecarCall(`/api/pay/admin/email/campaigns/${encodeURIComponent(params.id)}/cancel`, { method: "POST", body, extraHeaders: adminHdrs(session) }), owner({ audit: "email.campaign_cancel", stepUp: true }));
  post("/email/triggers/run", ({ body, session }) => sidecarCall("/api/pay/admin/email/triggers/run", { method: "POST", body, extraHeaders: adminHdrs(session) }), owner({ audit: "email.triggers_run", stepUp: (b) => b?.dryRun !== true }));
  post("/email/suppressions", ({ body, session }) => sidecarCall("/api/pay/admin/email/suppressions", { method: "POST", body, extraHeaders: adminHdrs(session) }), owner({ audit: "email.suppression_add", stepUp: true }));
  del("/email/suppressions", ({ body, session }) => sidecarCall("/api/pay/admin/email/suppressions", { method: "DELETE", body, extraHeaders: adminHdrs(session) }), owner({ audit: "email.suppression_delete", stepUp: true }));
  put("/email/templates", ({ body, session }) => sidecarCall("/api/pay/admin/email/templates", { method: "PUT", body, extraHeaders: adminHdrs(session) }), owner({ audit: "email.template_update", stepUp: true }));

  // Analytics Funnel (/admin/api/analytics/funnel -> sidecar /api/pay/admin/analytics/funnel)
  get("/analytics/funnel", ({ q, session }) => sidecarCall("/api/pay/admin/analytics/funnel", { query: queryObj(q), extraHeaders: adminHdrs(session) }));

  async function scan() {
    const r = notify.rules();
    const before = notify.list(1)[0]?.id || 0;
    const active = [];
    const add = (n) => active.push({ level: "critical", ...n });
    const up = upstream.view();
    for (const a of up.accounts) {
      if (a.archived) continue;
      for (const al of a.estimate.alerts) {
        const rule = al.code === "channel_missing" || al.code === "channel_down" || al.code === "kimi_down" ? "channel_down" : al.code === "od_credential" ? "od_credential" : al.code === "low_confidence" || al.code === "od_quota" ? "stale" : "low";
        if ((al.level === "critical" || al.code === "low_confidence" || al.code === "od_quota" || al.code === "od_credential" || (al.code === "kimi_down" && a.kimiChannel?.state === "auto_disabled")) && r[rule]) add({ key: `${al.code}:${a.id}`, level: al.level, ...(al.code === "low_confidence" ? { mail: false, cooldownHours: 168 } : al.code === "od_quota" ? { mail: false, cooldownHours: 24 } : al.code === "od_credential" ? { cooldownHours: 24 } : {}), title: `${a.label}：${al.text}`, body: `帳號池 ${a.poolName}，渠道 ${a.channelId ?? "未綁定"}${a.quota.resetsAt ? `，預計重置 ${new Date(Date.parse(a.quota.resetsAt) + 8 * 36e5).toISOString().slice(0, 16).replace("T", " ")}` : ""}`, link: `#/upstream?account=${a.id}` });
      }
    }
    if (r.channel_down) for (const c of up.channels) if (c.state === "auto_disabled" && up.unlinkedChannels.includes(c.id)) add({ key: `chan:${c.id}`, title: `渠道 ${c.name} 被自動停用`, body: c.reason, link: "#/upstream?tab=channels" });
    const svc = await network.services();
    if (r.service_down) for (const s of svc.list) if (!s.ok) add({ key: `svc:${s.key}`, title: `${s.label} 無法連線`, body: `回應 ${s.status || s.error}`, link: "#/network" });
    const st = network.status();
    if (r.probe && (st.state === "down" || st.state === "stale")) add({ key: "probe", title: st.state === "down" ? "服務探測失敗" : "服務探測已停止更新", body: st.latest?.error || `最後一次探測在 ${st.ageSec ?? "?"} 秒前`, link: "#/network" });
    if (r.probe && st.state === "degraded" && st.recent.slice(-5).filter((p) => p.state !== "ok").length >= 3) add({ key: "probe:degraded", level: "warning", title: "服務品質下降", body: st.latest?.error || "", link: "#/network" });
    if (r.probe && st.kimi && st.kimi.state !== "ok") add({ key: "probe:kimi", level: st.kimi.state === "down" ? "critical" : "warning", title: { down: "Kimi 探測失敗", degraded: "Kimi 服務品質下降", stale: "Kimi 探測已停止更新" }[st.kimi.state] || "Kimi 狀態異常", body: st.kimi.error || `最後一次探測 ${st.kimi.at}`, link: "#/models" });
    const nowSec = Math.floor(Date.now() / 1000);
    if (r.errors || r.latency) {
      const l = network.latency({ range: "1h", start: nowSec - 3600, end: nowSec + 1 });
      if (r.errors && l.requests + l.serverErrors >= 20 && l.serverErrorRate >= r.errorRate) add({ key: "errors", title: `近一小時錯誤率 ${(l.serverErrorRate * 100).toFixed(1)}%`, body: l.errorGroups.find((g) => !g.client)?.sample || "", link: "#/logs?type=5&range=24h" });
      if (r.latency && l.requests >= 20 && l.p95 >= r.latencySeconds) add({ key: "latency", level: "warning", title: `近一小時 P95 延遲 ${l.p95} 秒`, body: `P50 ${l.p50} 秒`, link: "#/network?tab=speed" });
    }
    const host = ledger.instance();
    if (r.host && host?.disk >= 90) add({ key: "disk", title: `磁碟已使用 ${Math.round(host.disk)}%`, body: `剩餘 ${host.diskFreeGb?.toFixed(1) ?? "?"} GB`, link: "#/network" });
    if (r.host && host?.memory >= 92) add({ key: "memory", level: "warning", title: `記憶體已使用 ${Math.round(host.memory)}%`, link: "#/network" });
    const cc = network.concurrency(svc.routing?.inflight);
    if (r.concurrency && cc.level === "at_cap") add({ key: "concurrency", level: "warning", title: `並行請求已達上限 ${cc.active}/${cc.limit}`, body: `排隊 ${cc.waiting}`, link: "#/network?tab=policy" });
    if (r.payments) {
      const pay = await network.payments();
      if (pay && pay.ok === false && svc.list.find((s) => s.key === "sidecar")?.ok) add({ key: "paystatus", level: "warning", title: "無法讀取付款服務狀態", body: pay.error, link: "#/network" });
      if (pay?.free_cards && !pay.free_cards.admin_token_present) add({ key: "paytoken", title: "付款服務缺少 New API 管理權杖", link: "#/network" });
      for (const [oid, rf] of stuckRefunds()) add({ key: `refund:${oid}`, title: rf.status === "needs_review" ? "退款需要人工確認" : "退款處理中斷", body: oid, link: `#/orders?q=${encodeURIComponent(oid)}&status=all` });
      const settled = pay?.settle_recover?.last_run;
      if (settled?.settled > 0 && store.doc("settle_seen", "") !== settled.at) {
        store.putDoc("settle_seen", settled.at);
        await notify.push({ key: `settle:${settled.at}`, title: `付款補單完成 ${settled.settled} 筆`, body: `檢查 ${settled.checked} 筆`, force: true, link: "#/orders" });
      }
    }
    const gap = holidayGap();
    if (r.holidays && gap) await notify.push({ key: `holiday:${gap}`, level: "warning", title: `尚未設定 ${gap} 年中國假日`, body: "假日會影響離峰計價", link: "#/pricing?tab=holidays" });
    if (r.heal) {
      const seen = store.doc("heal_seen", null);
      const events = [...network.healLog(cfg.selfHealLog, "heal").events, ...network.healLog(cfg.reaperLog, "reaper").events.filter((e) => e.level !== "warning" || !e.channel)].filter((e) => e.at);
      const latest = events.reduce((m, e) => (e.at > m ? e.at : m), seen || "");
      if (seen != null) for (const e of events.filter((x) => x.at > seen).slice(0, 5)) await notify.push({ key: `heal:${e.at}:${e.text}`, level: e.level, title: `自動修復：${e.text}`, mail: e.level === "critical", link: "#/network?tab=heal" });
      store.putDoc("heal_seen", latest || new Date().toISOString());
    }
    await notify.conditions(active);
    return store.db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE id > ?").get(before).n;
  }

  // ---------- http ----------
  function send(res, status, body) {
    const payload = JSON.stringify(body);
    res.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(payload);
  }

  function readBody(req, max = 256 * 1024) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on("data", (c) => {
        size += c.length;
        if (size > max) { reject(new HttpError(413, "too_large", "請求內容過大")); req.destroy(); return; }
        chunks.push(c);
      });
      req.on("end", () => {
        if (!size) return resolve({});
        try {
          const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          resolve(v && typeof v === "object" && !Array.isArray(v) ? v : {});
        } catch { reject(bad("invalid_json", "請求格式錯誤")); }
      });
      req.on("error", reject);
    });
  }

  function clientIp(req) {
    const fwd = cfg.trustProxy ? req.headers["x-cd-client-ip"] : "";
    return String(fwd || req.socket.remoteAddress || "").slice(0, 64);
  }

  function sameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    try { return new URL(origin).host === req.headers.host; } catch { return false; }
  }

  function serveStatic(req, res, rel) {
    const file = rel === "" || rel === "/" || rel === "/index.html" ? path.join(publicDir, "index.html") : path.join(publicDir, rel);
    if (!file.startsWith(publicDir + path.sep) || !MIME[path.extname(file)]) return false;
    let data;
    try { data = fs.readFileSync(file); } catch { return false; }
    res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": MIME[path.extname(file)], "Cache-Control": "no-cache" });
    res.end(req.method === "HEAD" ? undefined : data);
    return true;
  }

  async function handle(req, res) {
    const url = new URL(req.url, "http://local");
    const p = url.pathname;
    if (p === "/healthz") return send(res, 200, { ok: true });
    if (p === "/readyz") {
      try { ledger.one("SELECT 1 AS ok FROM users LIMIT 1"); return send(res, 200, { ok: true }); } catch { return send(res, 503, { ok: false, error: "ledger_unavailable" }); }
    }
    if (cfg.allowedHost && String(req.headers.host || "").toLowerCase().split(":")[0] !== cfg.allowedHost) return send(res, 404, { error: "not_found" });
    if (p === cfg.basePath) { res.writeHead(308, { Location: `${cfg.basePath}/`, ...SECURITY_HEADERS }); return res.end(); }
    if (!p.startsWith(`${cfg.basePath}/`)) return send(res, 404, { error: "not_found" });
    const rel = p.slice(cfg.basePath.length);
    if (!rel.startsWith("/api/")) {
      if ((req.method === "GET" || req.method === "HEAD") && serveStatic(req, res, decodeURIComponent(rel))) return;
      return send(res, 404, { error: "not_found" });
    }
    const api = rel.slice(4);
    const ip = clientIp(req);
    const mutating = req.method !== "GET";
    if (mutating && !sameOrigin(req)) throw new HttpError(403, "bad_origin", "來源不符");

    if (api === "/login" && req.method === "POST") {
      const body = await readBody(req, 8192);
      const r = await auth.login(body, { ip, userAgent: req.headers["user-agent"] });
      res.setHeader("Set-Cookie", auth.cookie(r.token, Math.round(cfg.sessionHours * 3600)));
      return send(res, 200, { operator: r.operator, csrf: r.csrf });
    }
    if (api === "/login/email/start" && req.method === "POST") {
      const body = await readBody(req, 8192);
      return send(res, 200, await auth.startEmailLogin(body, { ip }));
    }
    if (api === "/login/email/verify" && req.method === "POST") {
      const body = await readBody(req, 8192);
      const r = await auth.verifyEmailLogin(body, { ip });
      res.setHeader("Set-Cookie", auth.emailSetupCookie(r.setup, 600));
      return send(res, 200, { username: r.username, totpRequired: r.totpRequired, totpEnroll: r.totpEnroll });
    }
    if (api === "/login/email/password" && req.method === "POST") {
      const body = await readBody(req, 8192);
      const r = await auth.setPasswordFromEmail(readCookie(req.headers.cookie, EMAIL_SETUP_COOKIE), body.password, { ip });
      res.setHeader("Set-Cookie", r.totpEnroll ? auth.emailSetupCookie(r.setup, r.cookieMaxAge) : auth.emailSetupCookie("", 0));
      return send(res, 200, { username: r.username, totpRequired: r.totpRequired, totpEnroll: r.totpEnroll });
    }
    if (api === "/login/email/totp/begin" && req.method === "POST") {
      return send(res, 200, auth.beginEmailTotp(readCookie(req.headers.cookie, EMAIL_SETUP_COOKIE), { ip }));
    }
    if (api === "/login/email/totp/enable" && req.method === "POST") {
      const body = await readBody(req, 8192);
      const r = auth.enableEmailTotp(readCookie(req.headers.cookie, EMAIL_SETUP_COOKIE), body.code, { ip, userAgent: req.headers["user-agent"] });
      res.setHeader("Set-Cookie", [auth.cookie(r.token, Math.round(cfg.sessionHours * 3600)), auth.emailSetupCookie("", 0)]);
      return send(res, 200, { operator: r.operator, csrf: r.csrf });
    }
    if (api === "/bootstrap" && req.method === "GET") return send(res, 200, { ready: auth.hasOperators(), emailLogin: true });

    const session = auth.session(readCookie(req.headers.cookie), { background: !mutating && req.headers["x-cd-background"] === "1" });
    if (!session) throw new HttpError(401, "unauthenticated", "請先登入營運台");
    if (mutating && !csrfOk(session.csrf, req.headers["x-csrf-token"])) throw new HttpError(403, "bad_csrf", "頁面已過期，請重新整理");

    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(api);
      if (!m) continue;
      if (!roleAtLeast(session.operator.role, r.role)) throw new HttpError(403, "forbidden", "權限不足");
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      let body = mutating ? await readBody(req, r.maxBody) : {};
      // Routes with a fixed field list drop everything else before it can reach the audit log.
      if (r.fields) {
        const raw = body || {};
        body = Object.fromEntries(Object.entries(r.fields).filter(([k, ok]) => ok(raw[k])).map(([k]) => [k, raw[k]]));
        for (const k of ["totp", "confirmPassword"]) if (typeof raw[k] === "string") body[k] = raw[k];
      }
      const target = Object.values(params).join("/");
      if (session.needsTotp && !r.setup) throw new HttpError(403, "totp_setup_required", "請先設定兩步驗證");
      if (r.live && !cfg.writes) throw new HttpError(423, "readonly", "目前為唯讀模式，尚未開放寫入正式環境");
      const ctx = { req, res, q: url.searchParams, params, body, session, ip };
      const operator = session.operator.username;
      const idem = r.idem && body.idempotencyKey ? `${operator}:${api}:${str(body.idempotencyKey, 80)}` : null;
      if (idem) {
        const prev = store.db.prepare("SELECT status, result FROM idempotency WHERE key = ?").get(idem);
        if (prev?.status === "done") return send(res, 200, JSON.parse(prev.result));
        if (prev) throw new HttpError(409, "in_progress", "相同的操作正在處理或結果未確認，請重新整理後檢查");
      }
      let snap = null;
      try {
        if (typeof r.stepUp === "function" ? r.stepUp(body) : r.stepUp) await auth.stepUp(session.operator.id, body);
        if (idem) {
          store.db.prepare("DELETE FROM idempotency WHERE at < ?").run(Date.now() - 7 * 864e5);
          store.db.prepare("INSERT INTO idempotency(key, at, status) VALUES (?, ?, 'running')").run(idem, Date.now());
        }
        if (r.before) { try { snap = structuredClone(r.before(ctx) ?? null); } catch {} }
        const out = await r.handler(ctx);
        if (idem) store.db.prepare("UPDATE idempotency SET status = 'done', result = ? WHERE key = ?").run(JSON.stringify(r.idemResult ? r.idemResult(out) : out ?? { ok: true }), idem);
        if (r.audit) {
          let after = null;
          if (r.before) { try { after = r.before(ctx) ?? null; } catch {} }
          store.audit({ operator, action: r.audit, target: target || auditTarget(r.audit, body, out), ip, detail: r.before ? { input: body, before: snap, after } : body });
        }
        if (out?.file) {
          res.writeHead(200, {
            ...SECURITY_HEADERS,
            "Content-Type": out.file.type,
            "Content-Disposition": `attachment; filename="${String(out.file.name).replace(/["\r\n]/g, "_")}"`,
            "Cache-Control": out.file.cacheControl || "no-store",
            ...(out.file.headers || {}),
          });
          return res.end(out.file.body);
        }
        return send(res, 200, out ?? { ok: true });
      } catch (e) {
        if (idem && e.status && e.status < 500 && e.code !== "step_up_required" && e.code !== "invalid_totp" && e.code !== "confirm_failed") store.db.prepare("DELETE FROM idempotency WHERE key = ? AND status = 'running'").run(idem);
        if (r.audit && !["step_up_required", "last_channel", "pass_hold", "unlocked_ratio", "workspace_shared"].includes(e.code)) store.audit({ operator, action: r.audit, target: target || auditTarget(r.audit, body), ip, ok: false, detail: { ...body, error: e.message } });
        throw e;
      }
    }
    throw new HttpError(404, "not_found", "找不到此介面");
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (res.headersSent) return res.end();
      if (e instanceof HttpError) return send(res, e.status, { error: e.code, message: e.message, ...e.extra });
      if (e instanceof URIError) return send(res, 400, { error: "bad_request", message: "請求格式錯誤" });
      console.error(JSON.stringify({ level: "error", path: req.url, error: redact(e.stack || e.message) }));
      send(res, 500, { error: "internal", message: "伺服器發生錯誤" });
    });
  });
  server.requestTimeout = 120000;

  const timers = [];
  function startJobs() {
    routing.init();
    setTimeout(() => { try { ledger.usage.refresh(true); } catch {} }, 50).unref();
    if (!cfg.jobs) return;
    const every = (name, ms, fn) => {
      const run = () => runJob(name, fn);
      const t = setInterval(run, ms);
      t.unref();
      timers.push(t);
      setTimeout(run, 5000).unref();
    };
    every("scan", 5 * 60000, scan);
    every("campaigns", 30000, () => campaigns.tick());
    every("membership", 60000, () => membership.tick());
    every("quota", 60000, () => upstream.quota.scan());
    if (upstream.odQuota.enabled) every("od_quota", 60000, () => upstream.odQuota.tick());
    every("models", 60000, () => { models.adoptExternal(); return cfg.writes ? models.reconcile() : null; });
    every("passes", 15 * 60000, async () => {
      if (!cfg.writes) return null;
      const accounts = upstream.view().accounts;
      await passes.syncResets(accounts);
      return passes.syncChannels(accounts);
    });
    every("backup", 6 * 3600e3, () => store.backup());
  }

  return {
    server, store, auth, ledger, campaigns, membership, models, upstream, finance, scan, startJobs, runJob, jobs,
    close() {
      timers.forEach(clearInterval);
      upstream.odQuota.close();
      server.closeAllConnections?.();
      server.close();
      ledger.close();
      store.close();
    },
  };
}
