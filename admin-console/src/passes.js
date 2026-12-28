import fs from "node:fs";
import path from "node:path";
import { HttpError, bad, jsonlReader, num, str, userIdOf } from "./util.js";

const CARD_ORDER = { active: 0, queued: 1, unused: 2, expired: 3, refunded: 4 };

/** Optional pass operations, available when the pay sidecar ships the pass engine. */
export function createPasses({ cfg, ledger, gateway }) {
  const usage = jsonlReader(path.join(cfg.payDataDir, "pass-usage.jsonl"));
  let detected = { at: 0, value: false };

  const engineFile = () => ledger.conf("pass-engine.json", null) || ledger.pay("pass-engine.json", null);
  const filesPresent = () => Boolean(engineFile()) || fs.existsSync(path.join(cfg.payDataDir, "passes.json")) || fs.existsSync(path.join(cfg.payDataDir, "pass-entitlements.json"));

  async function available() {
    if (Date.now() - detected.at < 60000) return detected.value;
    let value = filesPresent();
    if (!value && gateway.configured) {
      try { value = (await gateway.sidecar("/api/pay/admin/passes/summary", { timeout: 4000 }))?.today != null; } catch { value = false; }
    }
    detected = { at: Date.now(), value };
    return value;
  }

  const holds = () => ledger.pay("pass-wallet-holds.json", {}).holds || {};
  const receipts = () => ledger.pay("pass-wallet-refunds.json", {}).credits || {};

  function waivedLogIds() {
    const ids = new Set();
    for (const h of Object.values(holds())) for (const id of h?.claimed_log_ids || []) ids.add(Number(id));
    for (const k of Object.keys(receipts())) {
      const id = Number(k.slice(k.lastIndexOf(":") + 1));
      if (id > 0) ids.add(id);
    }
    return ids;
  }
  const adjustLogIds = () => new Set(Object.values(receipts()).map((r) => String(r?.adjust_log_id || "")).filter(Boolean));
  const signature = () => `${Object.keys(receipts()).length}:${Object.keys(holds()).length}`;

  function usageRows() {
    const by = new Map();
    const loose = [];
    for (const r of usage()) { if (r?.leaseId) by.set(r.leaseId, r); else if (r) loose.push(r); }
    return [...loose, ...by.values()];
  }

  function usageBetween(start, end) {
    const t = { requests: 0, faceUsd: 0, credits: 0 };
    for (const r of usageRows()) {
      const at = Date.parse(r.at) / 1000;
      if (!(at >= start && at < end)) continue;
      t.requests += 1; t.faceUsd += num(r.official_micro_usd) / 1e6; t.credits += num(r.upstream_micro_usd) / 1e6;
    }
    return t;
  }

  const openHold = (uid) => Object.values(holds()).some((h) => h && !h.settled && (Number(h.apiId) === Number(uid) || userIdOf(h.userId) === Number(uid)));

  /** Same choice as the sidecar's latestEntitlement: queued windows are skipped, the latest end wins. */
  function currentId(rows, now) {
    let best = null;
    for (const e of rows) {
      if (e.revoked || (e.queued && Date.parse(e.validFrom || "") > now)) continue;
      if (!best || Date.parse(e.validUntil || 0) >= Date.parse(best.validUntil || 0)) best = e;
    }
    return best?.id || null;
  }

  function entitlements() {
    const by = ledger.pay("pass-entitlements.json", {}).byUser || {};
    const idx = ledger.userIndex();
    const now = Date.now();
    return Object.entries(by).flatMap(([uid, rows]) => {
      const list = Array.isArray(rows) ? rows : [];
      const current = currentId(list, now);
      const id = userIdOf(uid);
      return list.map((e) => {
        const from = Date.parse(e.validFrom || 0);
        const until = Date.parse(e.validUntil || 0);
        return {
          id: e.id, userId: id, username: idx.get(id)?.username || "", planId: e.planId || "", name: e.displayName || e.planId || "", cardId: e.cardId || null,
          from: e.validFrom || null, until: e.validUntil || null, used: num(e.usageUsed), cap: e.usageCap ?? null, source: e.source || "purchase",
          current: e.id === current,
          status: e.revoked ? "revoked" : e.paused ? "paused" : from > now ? "queued" : until > now ? "active" : "expired",
        };
      });
    }).sort((a, b) => String(b.until).localeCompare(String(a.until)));
  }

  /** Every card in every customer's 卡包, with the state the customer sees. */
  function cards() {
    const raw = ledger.pay("pass-cards.json", { cards: [] }).cards || [];
    const ents = ledger.pay("pass-entitlements.json", {}).byUser || {};
    const idx = ledger.userIndex();
    const now = Date.now();
    return raw.map((c) => {
      const list = Array.isArray(ents[c.userId]) ? ents[c.userId] : [];
      const ent = list.find((e) => e.cardId === c.id) || (c.consumeKey ? list.find((e) => e.redeemKey === c.consumeKey) : null) || null;
      let status = "unused";
      if (c.state === "refunded") status = "refunded";
      else if (ent) status = ent.revoked || !(Date.parse(ent.validUntil || "") > now) ? "expired" : Date.parse(ent.validFrom || "") > now ? "queued" : "active";
      else if (c.state === "activated") status = "expired";
      const uid = userIdOf(c.userId);
      return {
        id: c.id, userId: uid, username: idx.get(uid)?.username || "", passId: c.passId || null, name: c.displayName || c.planId || "", planId: ent?.planId || c.planId || "",
        kind: c.kind || "day", paidAt: c.paidAt || null, activatedAt: c.activatedAt || ent?.createdAt || null,
        from: ent?.validFrom || c.legacyFrom || null, until: ent?.validUntil || c.legacyUntil || null, status,
        activating: c.state === "activating" && !ent, refundable: c.state === "unused" && !ent,
        refundedAt: c.refundedAt || null, refundReason: c.refundReason || null,
      };
    }).sort((a, b) => (CARD_ORDER[a.status] - CARD_ORDER[b.status]) || String(b.paidAt).localeCompare(String(a.paidAt)));
  }

  function billingModes() {
    const by = ledger.pay("pass-billing-modes.json", {}).byKey || {};
    const entries = Object.entries(by);
    if (!entries.length) return [];
    const fps = ledger.tokenFingerprints();
    const idx = ledger.userIndex();
    return entries.map(([fp, r]) => {
      const uid = userIdOf(r.userId);
      return { tokenId: fps.get(fp) || null, userId: uid, username: idx.get(uid)?.username || "", mode: r.mode || "auto", at: r.updatedAt || null };
    });
  }

  async function require() {
    if (!(await available())) throw new HttpError(404, "passes_unavailable", "付款服務尚未提供通行證功能");
  }

  // The engine endpoint rescans a week of logs through New API, so reuse it briefly.
  let engineCache = { at: 0, value: null };
  function loadEngine() {
    if (engineCache.value && Date.now() - engineCache.at < 120000) return engineCache.value;
    const value = gateway.sidecar("/api/pay/admin/passes/engine", { timeout: 60000 });
    engineCache = { at: Date.now(), value };
    value.catch(() => { if (engineCache.value === value) engineCache = { at: 0, value: null }; });
    return value;
  }
  const dropEngine = () => { engineCache = { at: 0, value: null }; };

  async function view(q) {
    if (!(await available())) return { available: false };
    const [summary, list, engine] = await Promise.all([
      gateway.sidecar("/api/pay/admin/passes/summary"),
      gateway.sidecar("/api/pay/admin/passes", { query: { status: q.get("status") || "", sku: q.get("sku") || "", user: q.get("q") || "" } }),
      loadEngine(),
    ]);
    const idx = ledger.userIndex();
    return {
      available: true,
      summary,
      passes: (list.passes || []).map((p) => ({ ...p, uid: userIdOf(p.user_id), username: idx.get(userIdOf(p.user_id))?.username || "" })),
      cards: cards(),
      entitlements: entitlements(),
      engine: { config: engine.config, pool: engine.pool, audit: engine.audit || [], resetCards: engine.reset_cards || [], pilot: engine.pilot || {}, liveOptions: engine.live_options ?? null },
      billingModes: billingModes(),
      openHolds: Object.values(holds()).filter((h) => h && !h.settled).length,
    };
  }

  async function detail(pid) {
    await require();
    return (await gateway.sidecar(`/api/pay/admin/passes/${encodeURIComponent(pid)}`, { timeout: 60000 })).pass;
  }

  const uidOf = (v) => {
    const uid = userIdOf(v);
    if (!uid || !ledger.user(uid)) throw bad("invalid_user", "找不到此客戶");
    return `cd_uid_${uid}`;
  };

  async function act(action, body, by) {
    await require();
    const send = async (b) => { try { return await gateway.sidecar(`/api/pay/admin/passes/${action}`, { method: "POST", body: { ...b, by } }); } finally { if (action === "reset-card") dropEngine(); } };
    if (action === "grant") return send({ user_id: uidOf(body.userId), plan_id: str(body.planId, 60) });
    if (action === "pause") return send({ user_id: uidOf(body.userId), paused: body.paused !== false });
    if (action === "extend") {
      const hours = Number(body.hours);
      if (!(hours > 0 && hours <= 24 * 366)) throw bad("invalid_hours", "延長時數無效");
      return send({ user_id: uidOf(body.userId), hours });
    }
    if (action === "revoke") return send({ user_id: uidOf(body.userId) });
    if (action === "reset-card") return send({ owner: str(body.owner, 80), note: str(body.note, 200) });
    if (action === "refund-card") {
      const reason = str(body.reason, 200);
      if (!reason) throw bad("reason_required", "請填寫退款原因");
      const cardId = str(body.cardId, 80);
      if (!cards().some((c) => c.id === cardId)) throw new HttpError(404, "card_not_found", "卡包內找不到此卡");
      try { return await send({ user_id: uidOf(body.userId), card_id: cardId, reason }); } catch (e) {
        throw cardError(e);
      }
    }
    throw bad("invalid_action", "不支援的操作");
  }

  const CARD_ERRORS = { card_not_refundable: "已啟用的卡片不可退款", card_activating: "此卡正在啟用，確認結果前不能退款", card_not_found: "卡包內找不到此卡" };
  function cardError(e) {
    const code = Object.keys(CARD_ERRORS).find((k) => String(e.message || "").includes(k) || e.extra?.upstreamStatus === 409 && String(e.message).includes(k));
    return code ? new HttpError(409, code, CARD_ERRORS[code]) : e;
  }

  /** The card a pass order paid for, from the sidecar. */
  async function orderCard(orderId) {
    await require();
    return gateway.sidecar(`/api/pay/admin/passes/order-card/${encodeURIComponent(orderId)}`);
  }

  async function saveEngine(config, by) {
    await require();
    if (!config || typeof config !== "object" || !Array.isArray(config.plans)) throw bad("invalid_config", "通行證設定格式無效");
    try { return (await gateway.sidecar("/api/pay/admin/passes/engine", { method: "PUT", body: { config, by } })).config; } finally { dropEngine(); }
  }

  /** Mirrors console reset times into the legacy provider list the pass engine reads. */
  async function syncResets(accounts) {
    if (!cfg.writes || !(await available())) return;
    const legacy = ledger.conf("providers.json", {})?.accounts || [];
    const next = accounts.filter((a) => !a.archived && a.estimate.resetsAt && Date.parse(a.estimate.resetsAt) > Date.now()).map((a) => {
      const pid = a.channel?.tag || (a.channelId === 1 ? "od-plus-1" : a.id);
      const prev = legacy.find((x) => x.id === pid) || {};
      return { ...prev, id: pid, label: a.label, plan: a.tierLabel, monthlyUsdCost: a.monthlyUsd, codingRemainPct: a.estimate.weeklyPct ?? 0, windowResetsAt: a.estimate.resetsAt, windowBudgetCodingUsd: a.weeklyCredits };
    });
    if (!next.length) return;
    const same = next.length === legacy.length && next.every((n) => legacy.some((l) => l.id === n.id && l.windowResetsAt === n.windowResetsAt && Math.abs(num(l.codingRemainPct) - n.codingRemainPct) < 1 && l.monthlyUsdCost === n.monthlyUsdCost && l.windowBudgetCodingUsd === n.windowBudgetCodingUsd));
    if (same) return;
    await gateway.sidecar("/api/providers", { method: "PUT", body: { accounts: next, force: true } });
    dropEngine();
  }

  /**
   * Copies each linked account's tier and credits into the engine's channel map, the one
   * source the pool budget reads. Writes only when something changed.
   */
  async function syncChannels(accounts) {
    if (!cfg.writes || !(await available())) return null;
    const config = engineFile() || (await loadEngine()).config;
    const channels = { ...(config.pool?.channels || {}) };
    let changed = false;
    for (const a of accounts) {
      if (!a.channelId || a.archived) continue;
      const plus = a.tier !== "go";
      const next = { tier: a.tier || "go", credits_7d: num(a.weeklyCredits) || (plus ? 20 : 15), credits_5h: a.fiveHourCredits == null ? null : num(a.fiveHourCredits) };
      const prev = channels[String(a.channelId)];
      if (prev && prev.tier === next.tier && num(prev.credits_7d) === next.credits_7d && (prev.credits_5h ?? null) === next.credits_5h) continue;
      channels[String(a.channelId)] = next;
      changed = true;
    }
    if (!changed) return null;
    return saveEngine({ ...config, pool: { ...config.pool, channels } }, "console-sync");
  }

  return { available, view, engine: loadEngine, detail, act, orderCard, saveEngine, waivedLogIds, adjustLogIds, signature, usageBetween, openHold, entitlements, cards, billingModes, engineFile, syncResets, syncChannels };
}
