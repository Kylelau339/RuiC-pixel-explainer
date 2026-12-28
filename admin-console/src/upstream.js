import { DEFAULT_MULTIPLIERS, DEFAULT_TIERS, ECO_MODEL, INTERNAL_MODELS, LOCKED, PUBLIC_MODEL, UPSTREAM_1214 } from "./config.js";
import { createOdQuota } from "./od-quota.js";
import { createQuota } from "./quota.js";
import { HttpError, bad, id, iso, num, round, str } from "./util.js";

const DOC = "upstream";
const VERSION = 5;
const EMPTY = { pools: [], accounts: [], seeded: false };
const SEED_TIERS = { 1: "plus", 2: "plus", 4: "go", 5: "go", 6: "go" };

/** Accepts only https upstream URLs on an allowlisted host. */
export function upstreamUrl(cfg, v) {
  const raw = str(v, 300);
  let u;
  try { u = new URL(raw); } catch { throw bad("invalid_url", "上游網址無效"); }
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) throw bad("invalid_url", "上游網址需為 https:// 網址");
  if (!cfg.upstreamHosts.includes(u.host.toLowerCase())) throw bad("upstream_host_not_allowed", `上游主機 ${u.host} 不在允許清單（CD_ADMIN_UPSTREAM_HOSTS）內`);
  return raw;
}

export function parseCountdown(text, now = Date.now()) {
  const raw = String(text || "");
  const d = /(\d+)\s*(?:d|天|日)/i.exec(raw);
  const h = /(\d+)\s*(?:h|hr|hours?|小时|小時)/i.exec(raw);
  const m = /(\d+)\s*(?:m|min|minutes?|分|分钟|分鐘)(?!\s*s)/i.exec(raw);
  const ms = (d ? +d[1] * 864e5 : 0) + (h ? +h[1] * 36e5 : 0) + (m ? +m[1] * 6e4 : 0);
  return ms > 0 ? new Date(now + ms).toISOString() : null;
}

function pct(v) {
  const n = Number(v);
  if (v === "" || v == null || !Number.isFinite(n) || n < 0 || n > 100) throw bad("invalid_pct", "剩餘百分比需介於 0 到 100");
  return n;
}

function positive(v, fallback, label, max = 1e6) {
  if (v == null || v === "") return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) throw bad("invalid_number", `${label}數值無效`);
  return n;
}

const clone = (v) => structuredClone(v);

export function multiplierFor(pool, model) {
  const table = pool?.multipliers || DEFAULT_MULTIPLIERS;
  if (table[model]) return { ...table[model], known: true };
  // Unknown models are costed at full price or the highest known rate until one is set.
  const all = Object.values(table);
  return { plan: Math.max(1, ...all.map((m) => m.plan || 0)), wallet: Math.max(1, ...all.map((m) => m.wallet || 0)), known: false };
}

export function creditsOf(bucket, pool) {
  return bucket.face * multiplierFor(pool, bucket.upstream).plan;
}

export function tierOf(pool, tier) {
  const tiers = pool?.tiers || DEFAULT_TIERS;
  return tiers[tier] || tiers.plus || DEFAULT_TIERS.plus;
}

export function feeOf(pool, tier) {
  return tierOf(pool, tier).feeUsd ?? pool?.monthlyUsd ?? LOCKED.newAccountMonthlyUsd;
}

/** The cost inputs in effect at unix second `t`. History entries hold the values that applied before `until`. */
export function at(obj, t) {
  const h = obj?.costHistory;
  if (!h?.length || t == null) return obj;
  const e = h.find((x) => t < x.until);
  return e ? { ...obj, ...e.values } : obj;
}

function recordChange(prev, next, keys, effectiveAt) {
  const history = [...(prev.costHistory || [])];
  if (keys.every((k) => JSON.stringify(prev[k]) === JSON.stringify(next[k]))) return history;
  const until = Math.floor(effectiveAt / 1000);
  const kept = history.filter((x) => x.until < until);
  const values = Object.fromEntries(keys.map((k) => [k, clone(at(prev, until)[k] ?? null)]));
  if (values.multipliers) {
    // A multiplier set for the first time applies to that model's earlier usage too.
    const added = Object.fromEntries(Object.entries(next.multipliers).filter(([m]) => !prev.multipliers[m]));
    for (const h of kept) h.values.multipliers = { ...added, ...h.values.multipliers };
    if (Object.keys(prev.multipliers).every((m) => JSON.stringify(prev.multipliers[m]) === JSON.stringify(next.multipliers[m]))) return kept;
    values.multipliers = { ...added, ...values.multipliers };
  }
  kept.push({ until, values });
  return kept;
}
const ACC_COST = ["poolId", "tier", "weeklyCredits", "fiveHourCredits", "monthlyUsd"];

export function capacityOf(acc) {
  return 4 * (acc.weeklyCredits || 0);
}

export function unitOf(acc) {
  const cap = acc ? capacityOf(acc) : 0;
  return cap > 0 ? (acc.monthlyUsd || 0) / cap : 0;
}

export function allocatedCost(bucket, acc, pool) {
  return creditsOf(bucket, pool) * unitOf(acc);
}

export function sumUsage(buckets, coster) {
  const t = { requests: 0, prompt: 0, completion: 0, cache: 0, face: 0, flashFace: 0, ecoFace: 0, otherFace: 0, credits: 0, cost: 0, sell: 0, forgone: 0, estimated: 0 };
  for (const b of buckets) {
    t.requests += b.requests;
    t.prompt += b.prompt;
    t.completion += b.completion;
    t.cache += b.cache;
    t.face += b.face;
    if (b.route === "eco") t.ecoFace += b.face; else if (b.model !== PUBLIC_MODEL) t.otherFace += b.face; else t.flashFace += b.face;
    const c = coster(b);
    t.credits += c.credits;
    t.cost += c.cost;
    t.sell += b.sellUsd;
    t.forgone += b.forgoneUsd;
    t.estimated += b.estimated || 0;
  }
  t.requests = Math.round(t.requests);
  return t;
}

const MONTH = 30 * 86400;
/** Subscription cost amortized over [start, end) in unix seconds. */
export function amortizedSubscription(acc, start, end) {
  const begin = Date.parse(acc.billingStart || acc.createdAt || 0) / 1000 || 0;
  let stop = Infinity;
  if (acc.archived && acc.archivedAt) stop = Date.parse(acc.archivedAt) / 1000;
  if (acc.expiresAt && !acc.autoRenew) stop = Math.min(stop, Date.parse(acc.expiresAt) / 1000);
  let from = Math.max(start, begin);
  const to = Math.min(end, stop);
  let total = 0;
  for (const h of acc.costHistory || []) {
    if (h.until <= from) continue;
    const cut = Math.min(to, h.until);
    if (cut > from) { total += ((h.values.monthlyUsd || 0) * (cut - from)) / MONTH; from = cut; }
    if (from >= to) return total;
  }
  return to > from ? total + ((acc.monthlyUsd || 0) * (to - from)) / MONTH : total;
}

function defaultProfile(channel) {
  const od = !channel || /open-design/.test(channel.baseUrl || "");
  return {
    type: channel?.type || 58,
    baseUrl: channel?.baseUrl || "https://amr-link.open-design.ai",
    groups: channel?.groups?.length ? [...channel.groups] : ["default", "pentest", "vip", "svip"],
    models: channel?.models?.length ? channel.models.filter((m) => INTERNAL_MODELS.includes(m)) : [PUBLIC_MODEL, ECO_MODEL],
    mapping: channel ? Object.fromEntries(Object.entries(channel.mapping || {}).filter(([k]) => INTERNAL_MODELS.includes(k))) : od ? { [PUBLIC_MODEL]: UPSTREAM_1214, [ECO_MODEL]: UPSTREAM_1214 } : {},
    setting: channel?.setting || "",
    settings: channel?.settings || "",
    testModel: channel?.testModel || PUBLIC_MODEL,
  };
}

function list(v) {
  return [...new Set((Array.isArray(v) ? v : String(v || "").split(",")).map((x) => str(x, 120)).filter(Boolean))];
}

export function jsonObject(v, label) {
  if (v == null || v === "") return "";
  const text = typeof v === "string" ? v : JSON.stringify(v);
  try {
    const o = JSON.parse(text);
    if (!o || typeof o !== "object" || Array.isArray(o)) throw 0;
    return JSON.stringify(o);
  } catch { throw bad("invalid_json_field", `${label}需為 JSON 物件`); }
}

export function createUpstream({ cfg, ledger, store }) {
  function migrate(s) {
    const channels = ledger.channels();
    // A Kimi clone shares its source channel's upstream account.
    for (const a of [...s.accounts]) {
      const src = channels.find((c) => c.id === a.channelId)?.sourceId;
      if (!src) continue;
      const home = s.accounts.find((x) => x.channelId === src);
      if (!home) { a.channelId = src; continue; }
      home.payments = [...(home.payments || []), ...(a.payments || [])];
      if (!home.snapshot && a.snapshot) { home.snapshot = a.snapshot; home.history = a.history || []; }
      s.accounts = s.accounts.filter((x) => x !== a);
    }
    for (const p of s.pools) {
      p.multipliers ||= clone(DEFAULT_MULTIPLIERS);
      for (const [m, v] of Object.entries(DEFAULT_MULTIPLIERS)) if (m.startsWith("kimi-") && !p.multipliers[m]) p.multipliers[m] = clone(v);
      p.tiers ||= clone(DEFAULT_TIERS);
      for (const [k, t] of Object.entries(p.tiers)) t.feeUsd ??= p.id === "pool_od" ? DEFAULT_TIERS[k]?.feeUsd ?? p.monthlyUsd : p.monthlyUsd;
      p.defaultTier ||= "plus";
      const member = s.accounts.find((a) => a.poolId === p.id && a.channelId);
      p.profile ||= defaultProfile(channels.find((c) => c.id === member?.channelId));
      delete p.flashMultiplier; delete p.ecoMultiplier; delete p.windowBudgetUsd;
    }
    for (const a of s.accounts) {
      const p = s.pools.find((x) => x.id === a.poolId) || s.pools[0];
      a.tier ||= (p.id === "pool_od" && SEED_TIERS[a.channelId]) || p.defaultTier;
      const t = tierOf(p, a.tier);
      a.weeklyCredits ??= t.weekly;
      a.fiveHourCredits ??= t.fiveHour;
      a.billingStart ??= a.createdAt;
      a.autoRenew ??= true;
      a.payments ||= [];
      a.confirmed ??= false;
      a.bonusCredits ??= 0;
      if ((s.version || 0) < 5 && !a.confirmed && p.id === "pool_od") {
        if (a.monthlyUsd === LOCKED.newAccountMonthlyUsd) a.monthlyUsd = feeOf(p, a.tier);
        if (a.expiresAt && Date.parse(a.expiresAt) < Date.now() && a.autoRenew) a.expiresAt = null;
      }
      if (a.resetAnchor && !a.resetAnchorAt) a.resetAnchorAt = a.createdAt;
      delete a.windowBudgetUsd;
    }
    s.version = VERSION;
    return store.putDoc(DOC, s);
  }

  function state() {
    const s = store.doc(DOC, EMPTY);
    if (s.seeded) return s.version === VERSION ? s : migrate(s);
    const legacy = ledger.conf("providers.json", {}) || {};
    const channels = ledger.channels().filter((c) => !c.sourceId);
    const pool = {
      id: "pool_od",
      name: "OpenDesign",
      provider: "OpenDesign",
      windowDays: 7,
      monthlyUsd: LOCKED.newAccountMonthlyUsd,
      concurrency: LOCKED.odConcurrency,
      notes: "",
      createdAt: new Date().toISOString(),
    };
    const legacyAccounts = Array.isArray(legacy.accounts) ? legacy.accounts : [];
    const accounts = channels.map((c, i) => {
      const match = legacyAccounts.find((a) => a.id === c.tag) || (i === 0 && !c.tag ? legacyAccounts.find((a) => a.id === "od-plus-1") : null);
      const acc = {
        id: `acc_ch${c.id}`,
        poolId: pool.id,
        channelId: c.id,
        label: match?.label || c.name,
        plan: match?.plan || "Go Plus",
        tier: SEED_TIERS[c.id] || "plus",
        monthlyUsd: DEFAULT_TIERS[SEED_TIERS[c.id] || "plus"].feeUsd,
        expiresAt: Date.parse(match?.periodEndsAt) > Date.now() ? iso(match.periodEndsAt) : null,
        notes: match?.notes || "",
        archived: false,
        snapshot: null,
        history: [],
        createdAt: c.createdAt || new Date().toISOString(),
      };
      if (match) {
        acc.snapshot = {
          at: iso(match.codingSnapshotAt || match.updatedAt),
          remainingPct: num(match.codingRemainPctBaseline ?? match.codingRemainPct),
          windowResetsAt: iso(match.windowResetsAt),
          paygUsd: num(match.paygUsd),
          resetCards: num(match.resetCards),
          source: "legacy",
          by: "舊後台",
        };
        acc.history = [acc.snapshot];
      }
      return acc;
    });
    return migrate({ pools: [pool], accounts, seeded: true });
  }

  function resolver() {
    const s = state();
    const pools = new Map(s.pools.map((p) => [p.id, p]));
    const byChannel = new Map();
    for (const a of s.accounts) for (const cid of a.pastChannels || []) byChannel.set(cid, a);
    for (const a of s.accounts) if (a.channelId) byChannel.set(a.channelId, a);
    const fallback = s.accounts.find((a) => !a.archived) || s.accounts[0] || null;
    const clones = ledger.cloneMap();
    return (channelId) => {
      const cid = clones.get(channelId) || channelId;
      const acc = byChannel.get(cid) || fallback;
      return { acc, pool: pools.get(acc?.poolId) || s.pools[0], linked: byChannel.has(cid) };
    };
  }

  /** Credits and allocated cash cost for a usage bucket. */
  function coster() {
    const resolve = resolver();
    const overflow = quota.overflowIndex();
    const pools = new Map(state().pools.map((p) => [p.id, p]));
    return (b) => {
      const r = resolve(b.channel);
      const t = b.t ?? b.hour;
      const acc = at(r.acc, t);
      const pool = at(pools.get(acc?.poolId) || r.pool, t);
      const custom = b.model !== PUBLIC_MODEL ? at(ledger.usage.modelPricing(b.model), t) : null;
      const table = multiplierFor(pool, b.upstream);
      const m = custom && !table.known ? { plan: custom.multiplier, wallet: custom.multiplier, known: true } : table;
      const credits = b.face * m.plan;
      const share = overflow(b.channel, b.hour);
      const wallet = b.face * m.wallet * share;
      const unit = unitOf(acc);
      return { credits, cost: credits * (1 - share) * unit + wallet, wallet, unit, multiplier: m.plan, known: m.known, acc, pool };
    };
  }

  const quota = createQuota({ cfg, ledger, store, state, multiplierFor });
  const odQuota = createOdQuota({ cfg, store, ledger, state, quota });

  function view() {
    quota.scan();
    const s = state();
    const channels = ledger.channels();
    const chMap = new Map(channels.map((c) => [c.id, c]));
    const pools = new Map(s.pools.map((p) => [p.id, p]));
    const nowSec = Math.floor(Date.now() / 1000);
    const cost = coster();
    const week = new Map();
    for (const b of ledger.usageBuckets(nowSec - 7 * 86400 - (nowSec % 3600), nowSec + 1)) {
      const w = week.get(b.channel) || { credits: 0, cost: 0, sell: 0, requests: 0 };
      const c = cost(b);
      w.credits += c.credits; w.cost += c.cost; w.sell += b.sellUsd; w.requests += b.requests;
      week.set(b.channel, w);
    }
    const accounts = s.accounts.filter((a) => !a.deleted).map((a) => {
      const pool = pools.get(a.poolId) || s.pools[0];
      const channel = chMap.get(a.channelId) || null;
      const estimate = quota.estimate(a, pool, channel);
      const w = week.get(a.channelId) || { credits: 0, cost: 0, sell: 0, requests: 0 };
      estimate.week = { credits: round(w.credits), costUsd: round(w.cost), sellUsd: round(w.sell), requests: Math.round(w.requests) };
      const kimiChannel = channel?.cloneId ? chMap.get(channel.cloneId) || null : null;
      if (kimiChannel && channel.state === "active" && kimiChannel.state !== "active") {
        estimate.alerts.push({ code: "kimi_down", level: "warning", text: kimiChannel.state === "auto_disabled" ? "Kimi 渠道被自動停用" : "Kimi 渠道已手動停用" });
      }
      return { ...a, history: (a.history || []).slice(0, 10), poolName: pool?.name, tierLabel: tierOf(pool, a.tier).label, unitUsd: round(unitOf(a), 4), channel, kimiChannel, estimate };
    });
    odQuota.decorate(accounts);
    const linked = new Set(s.accounts.map((a) => a.channelId));
    const unmapped = new Set();
    for (const c of channels) {
      const acc = s.accounts.find((a) => a.channelId === (c.sourceId || c.id));
      const pool = pools.get(acc?.poolId) || s.pools[0];
      for (const m of c.models) {
        const up = c.mapping[m] || m;
        if (!pool.multipliers[up] && !ledger.usage.modelPricing(m)) unmapped.add(up);
      }
    }
    return {
      pools: s.pools.map((p) => {
        const members = accounts.filter((a) => a.poolId === p.id && !a.archived);
        const known = members.filter((a) => a.estimate.remainingCredits != null);
        return {
          ...p,
          accountCount: members.length,
          inUse: poolInUse(s, p.id),
          activeCount: members.filter((a) => a.channel?.state === "active").length,
          monthlyUsdTotal: round(members.reduce((t, a) => t + a.monthlyUsd, 0), 2),
          remainingCredits: known.length ? round(known.reduce((t, a) => t + a.estimate.remainingCredits, 0)) : null,
          capacityCredits: round(members.reduce((t, a) => t + a.weeklyCredits, 0)),
          weekCredits: round(members.reduce((t, a) => t + a.estimate.week.credits, 0)),
          weekCostUsd: round(members.reduce((t, a) => t + a.estimate.week.costUsd, 0)),
        };
      }),
      accounts,
      channels,
      unlinkedChannels: channels.filter((c) => !c.sourceId && !linked.has(c.id)).map((c) => c.id),
      unmappedModels: [...unmapped],
      unconfirmed: accounts.filter((a) => !a.archived && !a.confirmed).length,
      rules: { lowPct: LOCKED.lowRemainingPct, face: LOCKED.face },
    };
  }

  function parseMultipliers(input, prev) {
    if (input == null) return prev;
    const out = {};
    for (const [model, v] of Object.entries(input)) {
      const m = str(model, 120);
      if (!/^[\w.:/-]+$/.test(m)) throw bad("invalid_model", `模型 ID 格式無效：${m}`);
      out[m] = { plan: positive(v?.plan, null, "點數倍率", 20), wallet: positive(v?.wallet, null, "錢包倍率", 20) };
      if (out[m].plan == null || out[m].wallet == null) throw bad("invalid_number", `請填寫 ${m} 的倍率`);
    }
    if (!Object.keys(out).length) throw bad("multipliers_required", "至少需要一個模型倍率");
    return out;
  }

  function parseTiers(input, prev) {
    if (input == null) return prev;
    const out = {};
    for (const [k, v] of Object.entries(input)) {
      const key = str(k, 20).toLowerCase();
      if (!/^[a-z0-9_-]+$/.test(key)) throw bad("invalid_tier", "方案代號無效");
      const weekly = positive(v?.weekly, 0, "每週點數");
      if (!weekly) throw bad("invalid_tier", "每週點數需大於 0");
      out[key] = { label: str(v.label, 30) || key, weekly, fiveHour: positive(v.fiveHour, null, "5 小時點數") || null, monthly: weekly * 4, feeUsd: positive(v.feeUsd, prev?.[key]?.feeUsd ?? DEFAULT_TIERS[key]?.feeUsd ?? null, "方案月費") };
    }
    if (!Object.keys(out).length) throw bad("invalid_tier", "至少需要一個方案");
    return out;
  }

  function parseProfile(input, prev) {
    if (input == null) return prev;
    const baseUrl = upstreamUrl(cfg, input.baseUrl ?? prev.baseUrl);
    const models = input.models == null ? prev.models : list(input.models);
    if (!models.length || models.some((m) => !/^[\w.:/-]+$/.test(m))) throw bad("invalid_model", "渠道模型清單無效");
    const groups = input.groups == null ? prev.groups : list(input.groups);
    if (!groups.includes("default")) throw bad("default_group_required", "渠道必須保留 default 群組");
    const mapping = {};
    for (const [k, v] of Object.entries(input.mapping ?? prev.mapping)) {
      const t = str(v, 120);
      if (!t) continue;
      if (!models.includes(k) || !/^[\w.:/-]+$/.test(t)) throw bad("invalid_mapping", `模型對應無效：${k}`);
      mapping[k] = t;
    }
    const testModel = str(input.testModel ?? prev.testModel, 120) || models[0];
    if (!models.includes(testModel)) throw bad("invalid_model", "測試模型需在模型清單內");
    return {
      type: Math.trunc(positive(input.type, prev.type, "渠道類型", 1000)) || prev.type,
      baseUrl, groups, models, mapping, testModel,
      setting: input.setting == null ? prev.setting : jsonObject(input.setting, "setting"),
      settings: input.settings == null ? prev.settings : jsonObject(input.settings, "settings"),
    };
  }

  const effective = (input) => (input.effectiveAt ? Date.parse(iso(input.effectiveAt) || "") || Date.now() : Date.now());

  function savePool(input, poolId) {
    const s = state();
    const prev = poolId ? s.pools.find((p) => p.id === poolId) : null;
    if (poolId && !prev) throw new HttpError(404, "not_found", "找不到帳號池");
    const name = str(input.name ?? prev?.name, 80);
    if (!name) throw bad("name_required", "請填寫帳號池名稱");
    const tiers = parseTiers(input.tiers, prev?.tiers || clone(DEFAULT_TIERS));
    const kept = prev && s.accounts.find((a) => a.poolId === prev.id && !a.deleted && prev.tiers[a.tier] && !tiers[a.tier]);
    if (kept) throw bad("tier_in_use", `「${kept.label}」仍使用 ${prev.tiers[kept.tier].label || kept.tier} 方案，請先更改該帳號的方案`);
    const defaultTier = str(input.defaultTier ?? prev?.defaultTier ?? "plus", 20);
    const pool = {
      id: prev?.id || id("pool"),
      name,
      provider: str(input.provider ?? prev?.provider, 80),
      multipliers: parseMultipliers(input.multipliers, prev?.multipliers || clone(DEFAULT_MULTIPLIERS)),
      tiers,
      defaultTier: tiers[defaultTier] ? defaultTier : Object.keys(tiers)[0],
      profile: parseProfile(input.profile, prev?.profile || defaultProfile(null)),
      windowDays: positive(input.windowDays, prev?.windowDays ?? 7, "視窗天數", 365) || 7,
      monthlyUsd: positive(input.monthlyUsd, prev?.monthlyUsd ?? LOCKED.newAccountMonthlyUsd, "月費"),
      concurrency: positive(input.concurrency, prev?.concurrency ?? LOCKED.odConcurrency, "並行上限", 10000),
      notes: str(input.notes ?? prev?.notes, 1000),
      createdAt: prev?.createdAt || new Date().toISOString(),
    };
    pool.costHistory = prev ? recordChange(prev, pool, ["multipliers"], effective(input)) : [];
    if (prev) Object.assign(prev, pool); else s.pools.push(pool);
    store.putDoc(DOC, s);
    return pool;
  }

  function poolInUse(s, poolId) {
    return s.accounts.some((a) => a.poolId === poolId || (a.costHistory || []).some((h) => h.values.poolId === poolId));
  }

  function deletePool(poolId) {
    const s = state();
    if (poolInUse(s, poolId)) throw bad("pool_in_use", "此帳號池仍有帳號或歷史成本紀錄，不能刪除");
    if (s.pools.length <= 1) throw bad("last_pool", "至少保留一個帳號池");
    s.pools = s.pools.filter((p) => p.id !== poolId);
    store.putDoc(DOC, s);
  }

  function saveAccount(input, accId, by = "") {
    const s = state();
    const prev = accId ? s.accounts.find((a) => a.id === accId) : null;
    if (accId && (!prev || prev.deleted)) throw new HttpError(404, "not_found", "找不到上游帳號");
    const pool = s.pools.find((p) => p.id === (input.poolId ?? prev?.poolId)) || s.pools[0];
    const label = str(input.label ?? prev?.label, 120);
    if (!label) throw bad("label_required", "請填寫帳號名稱");
    const channelId = input.channelId === undefined ? prev?.channelId ?? null : input.channelId ? Number(input.channelId) : null;
    if (channelId) {
      const ch = ledger.channels().find((c) => c.id === channelId);
      if (!ch) throw bad("invalid_channel", "找不到此渠道");
      if (ch.sourceId) throw bad("clone_channel", `此渠道是 Kimi 分身，請綁定來源渠道 #${ch.sourceId}`);
      if (s.accounts.some((a) => a.channelId === channelId && a.id !== prev?.id)) throw bad("channel_taken", "此渠道已綁定其他帳號");
    }
    const tier = str(input.tier ?? prev?.tier ?? pool.defaultTier, 20);
    if (!pool.tiers[tier]) throw bad("invalid_tier", "此帳號池沒有這個方案");
    const t = pool.tiers[tier];
    const retier = !prev || prev.tier !== tier || prev.poolId !== pool.id;
    const archived = input.archived === undefined ? Boolean(prev?.archived) : Boolean(input.archived);
    const confirmed = input.confirmed === undefined ? Boolean(prev?.confirmed) : Boolean(input.confirmed);
    const acc = {
      id: prev?.id || id("acc"),
      poolId: pool.id,
      channelId,
      label,
      plan: str(input.plan ?? prev?.plan ?? t.label, 64),
      tier,
      weeklyCredits: positive(input.weeklyCredits, retier ? t.weekly : prev.weeklyCredits, "每週點數") || t.weekly,
      fiveHourCredits: input.fiveHourCredits === undefined ? (retier ? t.fiveHour : prev.fiveHourCredits) : positive(input.fiveHourCredits, null, "5 小時點數") || null,
      monthlyUsd: positive(input.monthlyUsd, retier ? feeOf(pool, tier) : prev.monthlyUsd, "月費"),
      billingStart: input.billingStart === undefined ? prev?.billingStart ?? new Date().toISOString() : iso(input.billingStart) || prev?.billingStart || new Date().toISOString(),
      autoRenew: input.autoRenew === undefined ? prev?.autoRenew ?? true : Boolean(input.autoRenew),
      resetAnchor: input.resetAnchor === undefined ? prev?.resetAnchor ?? null : iso(input.resetAnchor),
      bonusCredits: positive(input.bonusCredits, prev?.bonusCredits ?? 0, "贈送點數"),
      expiresAt: input.expiresAt === undefined ? prev?.expiresAt ?? null : iso(input.expiresAt),
      notes: str(input.notes ?? prev?.notes, 2000),
      archived,
      archivedAt: archived ? prev?.archivedAt || new Date().toISOString() : null,
      confirmed,
      confirmedBy: confirmed ? (prev?.confirmed ? prev.confirmedBy : by) : null,
      payments: prev?.payments || [],
      snapshot: prev?.snapshot ?? null,
      history: prev?.history ?? [],
      createdAt: prev?.createdAt || new Date().toISOString(),
    };
    const stamp = new Date().toISOString();
    acc.resetAnchorAt = !acc.resetAnchor ? null : acc.resetAnchor === prev?.resetAnchor ? prev.resetAnchorAt || stamp : stamp;
    acc.bonusAt = !acc.bonusCredits ? null : acc.bonusCredits === prev?.bonusCredits ? prev.bonusAt || stamp : stamp;
    acc.pastChannels = [...new Set([...(prev?.pastChannels || []), ...(prev?.channelId && prev.channelId !== channelId ? [prev.channelId] : [])])].filter((c) => c !== channelId);
    // Confirming a seeded account corrects its original values, so that first edit applies to its history.
    acc.costHistory = prev ? (prev.confirmed ? recordChange(prev, acc, ACC_COST, effective(input)) : prev.costHistory || []) : [];
    if (prev) Object.assign(prev, acc); else s.accounts.push(acc);
    store.putDoc(DOC, s);
    return acc;
  }

  function deleteAccount(accId) {
    const s = state();
    const a = s.accounts.find((x) => x.id === accId && !x.deleted);
    if (!a) throw new HttpError(404, "not_found", "找不到上游帳號");
    if (a.channelId || a.pastChannels?.length || a.payments?.length) {
      // Keep the cost inputs so past usage stays costed with this account.
      if (a.channelId) a.pastChannels = [...new Set([...(a.pastChannels || []), a.channelId])];
      Object.assign(a, { channelId: null, archived: true, archivedAt: a.archivedAt || new Date().toISOString(), deleted: true });
    } else s.accounts = s.accounts.filter((x) => x !== a);
    store.putDoc(DOC, s);
    odQuota.disconnect(accId).catch(() => {});
  }

  function retireChannel(cid) {
    const s = state();
    const a = s.accounts.find((x) => x.channelId === cid);
    if (!a) return;
    a.pastChannels = [...new Set([...(a.pastChannels || []), cid])];
    Object.assign(a, { channelId: null, archived: true, archivedAt: a.archivedAt || new Date().toISOString() });
    store.putDoc(DOC, s);
  }

  /** Cash cost per credit across a pool's active accounts, weighted by capacity. */
  function poolUnit(poolId) {
    const s = state();
    const pool = s.pools.find((p) => p.id === poolId) || s.pools[0];
    const members = s.accounts.filter((a) => a.poolId === pool.id && !a.archived && capacityOf(a) > 0);
    const cap = members.reduce((t, a) => t + capacityOf(a), 0);
    const unit = cap > 0 ? members.reduce((t, a) => t + (a.monthlyUsd || 0), 0) / cap : unitOf({ monthlyUsd: feeOf(pool, pool.defaultTier), weeklyCredits: tierOf(pool, pool.defaultTier).weekly });
    return { pool, unit, accounts: members.length };
  }

  function addPayment(accId, input, by) {
    const s = state();
    const acc = s.accounts.find((a) => a.id === accId);
    if (!acc) throw new HttpError(404, "not_found", "找不到上游帳號");
    const usd = positive(input.usd, 0, "金額");
    if (!usd) throw bad("invalid_number", "請填寫金額");
    const p = { id: id("pay"), at: iso(input.at) || new Date().toISOString(), kind: input.kind === "wallet" ? "wallet" : "subscription", usd, note: str(input.note, 200), by };
    acc.payments = [p, ...(acc.payments || [])].slice(0, 200);
    store.putDoc(DOC, s);
    return p;
  }

  function removePayment(accId, pid) {
    const s = state();
    const acc = s.accounts.find((a) => a.id === accId);
    if (!acc) throw new HttpError(404, "not_found", "找不到上游帳號");
    acc.payments = (acc.payments || []).filter((p) => p.id !== pid);
    store.putDoc(DOC, s);
  }

  function snapshot(accId, input, by) {
    const s = state();
    const acc = s.accounts.find((a) => a.id === accId);
    if (!acc) throw new HttpError(404, "not_found", "找不到上游帳號");
    const now = Date.now();
    let resets = iso(input.windowResetsAt);
    if (!resets && input.countdown) {
      resets = parseCountdown(input.countdown, now);
      if (!resets) throw bad("invalid_countdown", "無法解析重置倒數，例如 6d 1h");
    }
    if (resets && Date.parse(resets) <= now) throw bad("window_past", "重置時間必須在未來");
    const snap = {
      at: new Date(now).toISOString(),
      remainingPct: pct(input.remainingPct),
      windowResetsAt: resets,
      paygUsd: positive(input.paygUsd, 0, "PAYG"),
      resetCards: Math.floor(positive(input.resetCards, 0, "重置卡", 1000)),
      source: input.source === "screenshot" ? "screenshot" : "manual",
      by,
    };
    acc.snapshot = snap;
    acc.history = [snap, ...(acc.history || [])].slice(0, 30);
    if (input.expiresAt) acc.expiresAt = iso(input.expiresAt);
    store.putDoc(DOC, s);
    quota.calibrateSnapshot(acc);
    return acc;
  }

  return { state, view, resolver, coster, quota, odQuota, savePool, deletePool, saveAccount, deleteAccount, retireChannel, poolUnit, snapshot, addPayment, removePayment };
}

const VISION_PROMPT = `Read this OpenDesign billing / Coding Plan screenshot and answer with JSON only:
{"plan":string|null,"remainingPct":number|null,"countdown":string|null,"paygUsd":number|null,"resetCards":number|null,"expiresAt":string|null}
remainingPct is the remaining Coding Plan percent 0-100. countdown is the weekly/7-day reset countdown as shown, e.g. "6d 1h". expiresAt is the plan end date as YYYY-MM-DD if visible. Use null when unreadable.`;

export async function readScreenshot(cfg, dataUrl) {
  if (!cfg.visionKey) throw new HttpError(503, "vision_unavailable", "未設定截圖辨識用的 API 金鑰，請手動填寫");
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!m) throw bad("invalid_image", "請上傳 PNG、JPEG 或 WebP 截圖");
  let res;
  try {
    res = await fetch(`${cfg.routingBase}/v1/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.visionKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "deepseek-v4.1-flash",
        temperature: 0,
        max_tokens: 800,
        messages: [{ role: "user", content: [{ type: "text", text: VISION_PROMPT }, { type: "image_url", image_url: { url: dataUrl } }] }],
      }),
      signal: AbortSignal.timeout(90000),
    });
  } catch (e) {
    throw new HttpError(502, "vision_failed", `截圖辨識失敗：${e.message}`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, "vision_failed", `截圖辨識失敗（HTTP ${res.status}）`);
  const text = String(data?.choices?.[0]?.message?.content || "");
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  let parsed;
  try { parsed = JSON.parse(text.slice(a, b + 1)); } catch { throw new HttpError(422, "vision_unreadable", "無法從截圖讀出額度，請手動填寫"); }
  const n = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    plan: parsed.plan ? str(parsed.plan, 64) : null,
    remainingPct: n(parsed.remainingPct),
    countdown: parsed.countdown ? str(parsed.countdown, 60) : null,
    windowResetsAt: parsed.countdown ? parseCountdown(parsed.countdown) : null,
    paygUsd: n(parsed.paygUsd),
    resetCards: n(parsed.resetCards),
    expiresAt: iso(parsed.expiresAt),
  };
}
