import { amount } from "./actions.js";
import { HttpError, bad, id, iso, num, parseJson, round, str } from "./util.js";

const DOC = "membership";
const RESERVED = new Set(["default", "standard", "promo", "pentest", "auto"]);

const DEFAULTS = {
  enabled: false,
  tiers: [
    { id: "tier_base", name: "一般", rank: 0, group: "default", minPaidDeep: 0, minUsedDeep: 0, match: "any", discountPct: 0, rpmTotal: null, rpmSuccess: null, perks: "", base: true },
    { id: "tier_silver", name: "銀卡", rank: 1, group: "tier_silver", minPaidDeep: 100, minUsedDeep: 0, match: "any", discountPct: 5, rpmTotal: 240, rpmSuccess: 120, perks: "" },
    { id: "tier_gold", name: "金卡", rank: 2, group: "tier_gold", minPaidDeep: 500, minUsedDeep: 0, match: "any", discountPct: 10, rpmTotal: 360, rpmSuccess: 180, perks: "" },
  ],
  assignments: {},
  managed: {},
  origin: {},
  lastSync: null,
};

/**
 * Membership tiers. Each tier above the base maps to a New API group whose
 * ratio follows the standard price minus the tier discount.
 */
export function createMembership({ cfg, store, ledger, gateway, actions, finance }) {
  const state = () => ({ ...structuredClone(DEFAULTS), ...store.doc(DOC, {}) });
  const save = (s) => store.putDoc(DOC, s);
  const sorted = (s) => [...s.tiers].sort((a, b) => a.rank - b.rank);

  let chain = Promise.resolve();
  const serial = (fn) => (...args) => {
    const run = chain.then(() => fn(...args));
    chain = run.catch(() => {});
    return run;
  };

  function paidByUser() {
    const paid = new Map();
    const rf = finance.refunds();
    for (const o of finance.paidOrders()) paid.set(o.uid, (paid.get(o.uid) || 0) + num(o.deep) * (1 - finance.refundShare(o, rf[o.id])));
    return paid;
  }

  function qualifies(t, paid, used) {
    if (t.base) return true;
    const checks = [];
    if (t.minPaidDeep > 0) checks.push(paid >= t.minPaidDeep);
    if (t.minUsedDeep > 0) checks.push(used >= t.minUsedDeep);
    if (!checks.length) return false;
    return t.match === "all" ? checks.every(Boolean) : checks.some(Boolean);
  }

  function resolver(s = state(), paid = paidByUser(), now = Date.now()) {
    const tiers = sorted(s);
    const byId = new Map(tiers.map((t) => [t.id, t]));
    const groups = new Set(tiers.map((t) => t.group));
    return (u) => {
      const a = s.assignments[u.id];
      const manual = a && byId.has(a.tierId) && (!a.expiresAt || Date.parse(a.expiresAt) > now) ? a : null;
      const p = paid.get(u.id) || 0;
      const earned = [...tiers].reverse().find((t) => qualifies(t, p, u.usedDeep)) || tiers[0];
      const t = manual ? byId.get(manual.tierId) : earned;
      const eligible = u.role < 10 && (groups.has(u.group) || Boolean(s.managed[u.id]) || Boolean(manual));
      return {
        tierId: t.id, name: t.name, rank: t.rank, group: t.group, earnedId: earned.id,
        source: manual ? "manual" : "auto", expiresAt: manual?.expiresAt || null, note: manual?.note || "",
        eligible, applied: u.group === (!manual && t.group === "default" && s.origin[u.id] ? s.origin[u.id] : t.group),
      };
    };
  }

  function ratioFor(t, base) {
    return round(base * (1 - t.discountPct / 100), 4);
  }

  function view() {
    const s = state();
    const resolve = resolver(s);
    const ratios = ledger.optionMap("GroupRatio");
    const limits = parseJson(ledger.options().ModelRequestRateLimitGroup, {});
    const counts = {}, applied = {};
    let pending = 0, excluded = 0;
    for (const u of ledger.users()) {
      const r = resolve(u);
      if (!r.eligible || (u.status !== "active" && !s.managed[u.id])) { excluded += 1; continue; }
      counts[r.tierId] = (counts[r.tierId] || 0) + 1;
      if (r.applied) applied[r.tierId] = (applied[r.tierId] || 0) + 1; else pending += 1;
    }
    const base = num(ratios.default, 0);
    return {
      enabled: s.enabled,
      lastSync: s.lastSync,
      baseRatio: base,
      pending,
      excluded,
      tiers: sorted(s).map((t) => ({
        ...t,
        members: counts[t.id] || 0,
        appliedMembers: applied[t.id] || 0,
        targetRatio: ratioFor(t, base),
        liveRatio: ratios[t.group] ?? null,
        liveLimit: limits[t.group] || null,
      })),
    };
  }

  function normalizeTier(input, prev, s) {
    const name = str(input.name ?? prev.name, 40);
    if (!name) throw bad("name_required", "請填寫等級名稱");
    const pick = (k, d) => (input[k] ?? prev[k] ?? d);
    const opt = (k) => {
      const v = k in input ? input[k] : prev[k];
      return v == null || v === "" ? null : Math.trunc(amount(v, { min: k === "rpmTotal" ? 0 : 1, max: 100000, label: "限流" }));
    };
    if (prev.base) return { ...prev, name, perks: str(pick("perks", ""), 300) };
    const group = str(pick("group", ""), 40) || `tier_${id("g").slice(2, 8)}`;
    if (!/^[a-z0-9_-]{2,32}$/.test(group) || RESERVED.has(group)) throw bad("invalid_group", "群組名稱無效或已被保留");
    if (s.tiers.some((t) => t.group === group && t.id !== prev.id)) throw bad("group_taken", "此群組已用於其他等級");
    if (prev.group && group !== prev.group && Object.values(s.managed).includes(prev.group)) throw bad("group_in_use", "已有會員使用此群組，不能更改群組名稱");
    if (!prev.group || group !== prev.group) {
      if (ledger.users().some((u) => u.group === group)) throw bad("group_in_use", "此群組已有客戶，請使用新的群組名稱");
    }
    const rank = Math.trunc(amount(pick("rank", s.tiers.length), { min: 1, max: 100, label: "排序" }));
    if (s.tiers.some((t) => t.rank === rank && t.id !== prev.id)) throw bad("rank_taken", "此排序已被使用");
    const rpmTotal = opt("rpmTotal"), rpmSuccess = opt("rpmSuccess");
    if ((rpmTotal == null) !== (rpmSuccess == null)) throw bad("invalid_limit", "總請求與成功請求上限需同時填寫");
    return {
      id: prev.id || id("tier"),
      name, rank, group,
      minPaidDeep: amount(pick("minPaidDeep", 0), { min: 0, max: 1e7, label: "累計付款門檻" }),
      minUsedDeep: amount(pick("minUsedDeep", 0), { min: 0, max: 1e7, label: "累計消耗門檻" }),
      match: pick("match", "any") === "all" ? "all" : "any",
      discountPct: amount(pick("discountPct", 0), { min: 0, max: 90, label: "折扣" }),
      rpmTotal, rpmSuccess,
      perks: str(pick("perks", ""), 300),
    };
  }

  async function saveTier(input, tid) {
    const s = state();
    const prev = tid ? s.tiers.find((t) => t.id === tid) : {};
    if (!prev) throw new HttpError(404, "not_found", "找不到等級");
    const t = normalizeTier(input, prev, s);
    s.tiers = tid ? s.tiers.map((x) => (x.id === tid ? t : x)) : [...s.tiers, t];
    save(s);
    if (s.enabled && cfg.writes) await syncNow();
    return t;
  }

  async function removeTier(tid) {
    const s = state();
    const t = s.tiers.find((x) => x.id === tid);
    if (!t) throw new HttpError(404, "not_found", "找不到等級");
    if (t.base) throw bad("base_tier", "不能刪除基本等級");
    const inUse = Object.values(s.managed).includes(t.group);
    if (inUse && !cfg.writes) throw new HttpError(423, "readonly", "目前為唯讀模式，無法移除使用中的等級");
    s.tiers = s.tiers.filter((x) => x.id !== tid);
    for (const [uid, a] of Object.entries(s.assignments)) if (a.tierId === tid) delete s.assignments[uid];
    save(s);
    if (inUse || (s.enabled && cfg.writes)) await syncNow();
    return { ok: true };
  }

  async function assign(uid, input, by) {
    const u = ledger.user(uid);
    if (!u) throw new HttpError(404, "not_found", "找不到客戶");
    const s = state();
    if (!input.tierId) delete s.assignments[u.id];
    else {
      if (!s.tiers.some((t) => t.id === input.tierId)) throw bad("invalid_tier", "找不到等級");
      if (u.role >= 10) throw bad("protected_user", "不能為管理員帳號指派等級");
      const expiresAt = input.expiresAt ? iso(input.expiresAt) : null;
      if (input.expiresAt && (!expiresAt || Date.parse(expiresAt) <= Date.now())) throw bad("invalid_expiry", "到期時間必須在未來");
      s.assignments[u.id] = { tierId: input.tierId, expiresAt, note: str(input.note, 200), by, at: new Date().toISOString() };
    }
    save(s);
    if (s.enabled && cfg.writes) await syncNow({ only: u.id });
    return resolver()(ledger.user(u.id));
  }

  /** Hands tier discounts to the sidecar so they move in the same GroupRatio write as default. */
  async function pushTiers(tiers) {
    if (!(await gateway.sidecarFeatures()).includes("tier_ratio")) return false;
    const want = Object.fromEntries(tiers.map((t) => [t.group, t.discountPct]));
    const key = (m) => JSON.stringify(Object.entries(m || {}).sort(([a], [b]) => a.localeCompare(b)));
    const have = ledger.conf("console-tiers.json", {})?.tiers || {};
    let stale = key(have) !== key(want);
    if (!stale && tiers.length) {
      const ratios = ledger.optionMap("GroupRatio");
      stale = tiers.some((t) => ratios[t.group] !== ratioFor(t, num(ratios.default, 0)));
    }
    if (stale) await gateway.sidecar("/api/pay/admin/group-ratio/tiers", { method: "PUT", body: { tiers: want } });
    return true;
  }

  async function ensureGroups(s) {
    const tiers = s.tiers.filter((t) => !t.base);
    const managed = await pushTiers(tiers);
    if (!tiers.length) return;
    if (!managed) {
      const ratios = parseJson(await gateway.getOption("GroupRatio"), {});
      const base = num(ratios.default, 0);
      const patch = {};
      for (const t of tiers) {
        const want = ratioFor(t, base);
        if (ratios[t.group] !== want) patch[t.group] = want;
      }
      if (Object.keys(patch).length) await gateway.patchOptionMap("GroupRatio", patch);
    }

    const limits = parseJson(await gateway.getOption("ModelRequestRateLimitGroup"), {});
    const nextLimits = { ...limits };
    for (const t of tiers) {
      const want = t.rpmSuccess != null ? [t.rpmTotal, t.rpmSuccess] : limits.default;
      if (want) nextLimits[t.group] = want;
      else delete nextLimits[t.group];
    }
    if (JSON.stringify(nextLimits) !== JSON.stringify(limits)) await gateway.setOption("ModelRequestRateLimitGroup", nextLimits);

    for (const c of ledger.channels()) {
      if (c.sourceId || !c.groups.includes("default")) continue;
      const missing = tiers.map((t) => t.group).filter((g) => !c.groups.includes(g));
      if (missing.length) await actions.patchChannelLists(c.id, (x) => ({ ...x, groups: [...new Set([...x.groups, ...missing])] }));
    }
    ledger.invalidate();
  }

  async function moveUser(u, group) {
    await actions.updateUser(u.id, { group });
  }

  async function syncNow({ only } = {}) {
    if (!cfg.writes) throw new HttpError(423, "readonly", "目前為唯讀模式，尚未開放寫入正式環境");
    const s = state();
    const now = Date.now();
    for (const [uid, a] of Object.entries(s.assignments)) if (a.expiresAt && Date.parse(a.expiresAt) <= now) delete s.assignments[uid];
    if (s.enabled) await ensureGroups(s);
    const resolve = resolver(s, paidByUser(), now);
    let moved = 0;
    const errors = [];
    const users = ledger.users();
    const present = new Set(users.map((u) => String(u.id)));
    for (const m of [s.managed, s.origin, s.assignments]) for (const uid of Object.keys(m)) if (!present.has(uid)) delete m[uid];
    for (const u of users) {
      if (only && u.id !== only) continue;
      const managed = s.managed[u.id];
      if (managed && u.group !== managed) { delete s.managed[u.id]; delete s.origin[u.id]; continue; }
      const r = resolve(u);
      const home = s.origin[u.id] || (managed || s.tiers.some((t) => t.group === u.group) ? "default" : u.group);
      let target = null;
      if (!s.enabled) target = managed ? home : null;
      else if (r.eligible) target = r.group === "default" && r.source === "auto" ? home : r.group;
      if (!target || target === u.group) continue;
      if (u.status !== "active" && !managed) continue;
      try {
        await moveUser(u, target);
        if (target === home) { delete s.managed[u.id]; delete s.origin[u.id]; }
        else { s.managed[u.id] = target; s.origin[u.id] = home; }
        moved += 1;
      } catch (e) {
        errors.push({ userId: u.id, error: e.message });
      }
    }
    if (!s.enabled && !Object.keys(s.managed).length && Object.keys(ledger.conf("console-tiers.json", {})?.tiers || {}).length) await pushTiers([]);
    s.lastSync = { at: new Date().toISOString(), moved, errors: errors.slice(0, 10) };
    save(s);
    ledger.invalidate();
    return s.lastSync;
  }

  async function setEnabled(enabled) {
    const s = state();
    const prev = s.enabled;
    s.enabled = Boolean(enabled);
    save(s);
    try {
      return await syncNow();
    } catch (e) {
      const cur = state();
      cur.enabled = prev;
      save(cur);
      throw e;
    }
  }

  async function tick() {
    if (!cfg.writes) return;
    const s = state();
    if (!s.enabled && !Object.keys(s.managed).length && !Object.keys(ledger.conf("console-tiers.json", {})?.tiers || {}).length) return;
    const r = await syncNow();
    if (r.moved || r.errors.length) store.audit({ action: "membership.sync", ok: !r.errors.length, detail: r });
  }

  return {
    view, resolver, state,
    saveTier: serial(saveTier), removeTier: serial(removeTier), assign: serial(assign),
    setEnabled: serial(setEnabled), sync: serial(syncNow), tick: serial(tick),
  };
}
