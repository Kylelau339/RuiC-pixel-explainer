import { routeOf, DEFAULT_INTERNAL_USERS, LOCKED, PACKS, PUBLIC_MODEL, QUOTA_PER_DEEP } from "./config.js";
import { createFunding } from "./funding.js";
import { amortizedSubscription, unitOf } from "./upstream.js";
import { bad, dayKey, iso, num, rangeWindow, round, startOfDay, userIdOf } from "./util.js";

export const CNY_PER_USD = LOCKED.financeCnyPerUsd;

export function toUsd(amount, currency, cny = CNY_PER_USD) {
  const a = num(amount);
  const c = String(currency || "USD").toUpperCase();
  if (c === "CNY") return a / cny;
  if (c === "HKD") return a / LOCKED.hkdPerUsd;
  if (c === "USD") return a;
  return 0;
}

export const isPaidRail = (rail) => rail === "opcpay" || rail === "stripe";

export function orderMoney(o, cny = CNY_PER_USD) {
  const currency = String(o.currency || (o.rail === "stripe" ? "HKD" : "CNY")).toUpperCase();
  const gross = num(o.gross);
  const rate = o.rail === "stripe" ? LOCKED.stripeFee : o.rail === "opcpay" ? LOCKED.opcpayFee : 0;
  const fee = gross * rate;
  return { currency, gross, fee, feeRate: rate, grossUsd: toUsd(gross, currency, cny), feeUsd: toUsd(fee, currency, cny) };
}

const SETTINGS = { cnyPerUsd: CNY_PER_USD, internalUserIds: [...DEFAULT_INTERNAL_USERS], confirmed: false, confirmedBy: null };

export function createFinance({ cfg, ledger, store, upstream, passes }) {
  const settings = () => ({ ...SETTINGS, ...store.doc("finance_settings", {}) });
  const fx = () => settings().cnyPerUsd;
  const money = (o) => orderMoney(o, fx());

  function saveSettings(input, by) {
    const cur = settings();
    const next = { ...cur };
    if (input.cnyPerUsd != null && input.cnyPerUsd !== "") {
      const v = Number(input.cnyPerUsd);
      if (!(v >= 1 && v <= 20)) throw bad("invalid_fx", "匯率需介於 1 到 20");
      next.cnyPerUsd = v;
    }
    if (input.internalUserIds != null) {
      const list = (Array.isArray(input.internalUserIds) ? input.internalUserIds : String(input.internalUserIds).split(/[\s,]+/)).filter((x) => x !== "").map(Number);
      if (list.some((n) => !Number.isInteger(n) || n <= 0)) throw bad("invalid_user", "內部帳號需為客戶 ID");
      next.internalUserIds = [...new Set(list)].sort((a, b) => a - b);
    }
    if (input.confirmed != null) { next.confirmed = Boolean(input.confirmed); next.confirmedBy = next.confirmed ? by : null; }
    return store.putDoc("finance_settings", next);
  }

  function internalSet() {
    const set = new Set(settings().internalUserIds);
    for (const u of ledger.users()) if (u.role >= 10) set.add(u.id);
    return set;
  }

  function refunds() {
    const local = store.doc("refunds", {});
    const remote = ledger.payRefunds();
    const out = {};
    for (const [k, r] of Object.entries({ ...local, ...remote })) {
      if (!r || r.status === "cancelled") continue;
      out[k] = r;
    }
    return out;
  }
  const refundShare = (o, r) => {
    if (!r || r.status === "requested") return 0;
    const g = num(o.gross);
    if (r.amount == null) return r.status === "refunded" ? 1 : 0;
    return g > 0 ? Math.min(1, num(r.amount) / g) : 0;
  };

  function paidOrders() {
    const rf = refunds();
    return ledger.orders().filter((o) => isPaidRail(o.rail) && o.status === "paid" && refundShare(o, rf[o.id]) < 1);
  }

  const funding = createFunding({ ledger, store, money, refunds, passes });
  let packs = PACKS.map((p) => ({ ...p }));
  const setPacks = (list) => { if (Array.isArray(list) && list.length) packs = list.map((p) => ({ id: p.id, deep: num(p.deep), cny: num(p.cny), stripeHkd: num(p.hkd) || undefined })); };
  const packList = () => packs.map((p) => ({ ...p, stripeHkd: p.stripeHkd || round(round(p.deep * LOCKED.usdPerDeep * LOCKED.stripeMarkup, 2) * LOCKED.hkdPerUsd, 2) }));

  function compute(w) {
    const internal = internalSet();
    const rf = refunds();
    const cny = fx();
    const hourly = w.range === "today" || w.range === "24h";
    const step = hourly ? 3600 : 86400;
    const slot = (t) => (hourly ? Math.floor(t / 3600) * 3600 : startOfDay(t));
    const series = new Map();
    const at = (t) => {
      const k = slot(t);
      let d = series.get(k);
      if (!d) { d = { t: k, revenue: 0, fees: 0, cost: 0, recognized: 0, customerCost: 0, internalCost: 0, requests: 0, prompt: 0, cache: 0 }; series.set(k, d); }
      return d;
    };
    const inRange = (t) => t >= w.start && t < w.end;
    const rails = {
      opcpay: { rail: "opcpay", currency: "CNY", orders: 0, deep: 0, gross: 0, fee: 0, grossUsd: 0, feeUsd: 0, refundUsd: 0, feeRate: LOCKED.opcpayFee },
      stripe: { rail: "stripe", currency: "HKD", orders: 0, deep: 0, gross: 0, fee: 0, grossUsd: 0, feeUsd: 0, refundUsd: 0, feeRate: LOCKED.stripeFee },
    };
    const pass = { orders: 0, revenueUsd: 0, feesUsd: 0, costUsd: 0, requests: 0, waivedUsd: 0 };
    const mix = new Map();
    let refundUsd = 0;
    for (const o of ledger.orders()) {
      if (!isPaidRail(o.rail) || o.status !== "paid" || internal.has(o.uid)) continue;
      const t = Date.parse(o.createdAt) / 1000;
      if (!inRange(t)) continue;
      const m = orderMoney(o, cny);
      const back = refundShare(o, rf[o.id]);
      // Payment processors keep their fee on refunds.
      const gross = m.grossUsd * (1 - back);
      refundUsd += m.grossUsd * back;
      const r = rails[o.rail];
      r.orders += 1;
      r.deep += num(o.deep) * (1 - back);
      const native = (r.currency === m.currency ? m.gross : m.grossUsd * (r.currency === "HKD" ? LOCKED.hkdPerUsd : cny));
      r.gross += native * (1 - back);
      r.fee += native * r.feeRate;
      r.grossUsd += gross;
      r.feeUsd += m.feeUsd;
      r.refundUsd += m.grossUsd * back;
      if (o.product === "pass") { pass.orders += 1; pass.revenueUsd += gross; pass.feesUsd += m.feeUsd; }
      const pk = o.packId || o.packLabel || "other";
      const pm = mix.get(pk) || { pack: pk, label: o.packLabel || pk, orders: 0, deep: 0, usd: 0 };
      pm.orders += 1; pm.deep += num(o.deep) * (1 - back); pm.usd += gross; mix.set(pk, pm);
      const d = at(t);
      d.revenue += gross;
      d.fees += m.feeUsd;
    }

    const fund = funding.replay();
    const waived = passes.waivedLogIds();
    const cost = upstream.coster();
    const cust = { requests: 0, tokens: 0, prompt: 0, cache: 0, face: 0, credits: 0, cost: 0, paidCost: 0, recognized: 0, sell: 0, forgone: 0, ecoFace: 0, flashFace: 0, otherFace: 0 };
    const intl = { requests: 0, tokens: 0, face: 0, credits: 0, cost: 0, sell: 0 };
    const promo = { free: {}, cacheFree: 0, zeroPrice: 0, trial: 0 };
    const byChannel = new Map();
    const byModel = new Map();
    const byUser = new Map();
    const byPublic = new Map(publicModels().filter((m) => m.listed).map((m) => [m.name, publicRow(m.name)]));
    let wallet = 0, allocated = 0, credits = 0, estimated = 0, total = 0;
    for (const r of ledger.usage.range(w.start, w.end)) {
      const face = ledger.usage.face(r);
      const hour = Math.floor(r.t / 3600) * 3600;
      let c = 0, cr = 0, cacheCost = 0;
      const cacheFace = (r.hit * ledger.usage.faceTable(r).cache) / 1e6;
      let pm = byPublic.get(r.model);
      if (!pm) byPublic.set(r.model, (pm = publicRow(r.model)));
      for (const [up, share] of ledger.usage.parts(r)) {
        const x = cost({ channel: r.channel, hour, t: r.t, model: r.model, upstream: up, face: face * share });
        c += x.cost; cr += x.credits; wallet += x.wallet; at(r.t).cost += x.wallet;
        if (r.cacheFree && r.hit) cacheCost += cacheFace * share * x.multiplier * x.unit;
        pm.upstreams.add(up);
        const mm = byModel.get(up) || { model: up, requests: 0, face: 0, credits: 0, cost: 0, multiplier: x.multiplier, known: x.known };
        mm.requests += share; mm.face += face * share; mm.credits += x.credits; mm.cost += x.cost; byModel.set(up, mm);
        if (!internal.has(r.user) && !r.trial && !waived.has(r.id)) { const rt = r.route || routeOf(up); cust[r.model !== PUBLIC_MODEL ? "otherFace" : rt === "eco" ? "ecoFace" : "flashFace"] += face * share; }
      }
      total += 1;
      if (!r.upstream && !r.route && r.model === PUBLIC_MODEL) estimated += 1;
      allocated += c; credits += cr;
      const ch = byChannel.get(r.channel) || { channel: r.channel, requests: 0, face: 0, credits: 0, cost: 0, internal: 0 };
      ch.requests += 1; ch.face += face; ch.credits += cr; ch.cost += c; byChannel.set(r.channel, ch);
      const sell = r.quota / LOCKED.quotaPerUsd;
      const d = at(r.t);
      if (r.trial) { promo.trial += c; continue; }
      if (internal.has(r.user)) {
        intl.requests += 1; intl.tokens += r.prompt + r.out; intl.face += face; intl.credits += cr; intl.cost += c; intl.sell += sell;
        ch.internal += c; d.internalCost += c;
        pm.internalCostUsd += c; pm.internalRequests += 1;
        const u = byUser.get(r.user) || { id: r.user, requests: 0, cost: 0, credits: 0 };
        u.requests += 1; u.cost += c; u.credits += cr; byUser.set(r.user, u);
        continue;
      }
      if (waived.has(r.id)) { pass.costUsd += c; pass.requests += 1; pass.waivedUsd += sell; continue; }
      pm.requests += 1; pm.tokens += r.prompt + r.out; pm.faceUsd += face; pm.credits += cr; pm.costUsd += c; pm.sellUsd += sell;
      cust.requests += 1; cust.tokens += r.prompt + r.out; cust.prompt += r.prompt; cust.cache += r.hit;
      cust.face += face; cust.credits += cr; cust.cost += c; cust.sell += sell;
      if (r.cacheFree) { const f = ledger.usage.forgone(r); cust.forgone += f; pm.forgoneUsd += f; }
      d.customerCost += c; d.requests += 1; d.prompt += r.prompt; d.cache += r.hit;
      if (r.zero) { promo.zeroPrice += c; continue; }
      const s = fund.splits.get(r.id);
      if (!s) continue;
      cust.recognized += s.revenue; d.recognized += s.revenue; pm.recognizedUsd += s.revenue;
      cust.paidCost += c * s.paid;
      promo.cacheFree += cacheCost * s.paid;
      for (const [src, share] of Object.entries(s.free)) promo.free[src] = (promo.free[src] || 0) + c * share;
    }

    const st = upstream.state();
    let start = w.start;
    if (!start) {
      const first = ledger.usage.refresh()[0]?.t || w.end - 86400;
      start = startOfDay(first);
    }
    const subscription = st.accounts.reduce((t, a) => t + amortizedSubscription(a, start, w.end), 0);
    for (let t = slot(start); t < w.end; t += step) {
      const d = at(t);
      const a = Math.max(t, start), b = Math.min(t + step, w.end);
      d.cost += st.accounts.reduce((s, acc) => s + amortizedSubscription(acc, a, b), 0);
    }
    const payments = st.accounts.flatMap((a) => (a.payments || []).filter((p) => inRange(Date.parse(p.at) / 1000)).map((p) => ({ ...p, account: a.label })));
    const grants = {};
    for (const [uid, list] of fund.events) {
      if (internal.has(uid)) continue;
      for (const e of list) {
        if (e.quota <= 0 || e.source === "paid" || !inRange(e.at)) continue;
        const g = (grants[e.source] ||= { source: e.source, count: 0, deep: 0, costUsd: 0 });
        g.count += 1; g.deep += e.quota / QUOTA_PER_DEEP;
      }
    }
    for (const [src, v] of Object.entries(promo.free)) (grants[src] ||= { source: src, count: 0, deep: 0, costUsd: 0 }).costUsd = v;
    const freeCost = Object.values(promo.free).reduce((a, b) => a + b, 0);
    const revenue = rails.opcpay.grossUsd + rails.stripe.grossUsd;
    const fees = rails.opcpay.feeUsd + rails.stripe.feeUsd;
    const amortized = subscription + wallet;
    return { rails, pass, mix, refundUsd, cust, intl, promo, byChannel, byModel, byPublic, byUser, wallet, allocated, credits, estimated, total, subscription, amortized, revenue, fees, payments, grants, freeCost, series, hourly, start, fund, internal, st };
  }

  const r4 = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "number" && !Number.isInteger(v) ? round(v) : v]));

  function report(range) {
    const w = rangeWindow(range);
    const x = compute(w);
    const names = new Map(ledger.channels().map((c) => [c.id, c.name]));
    const users = ledger.users();
    const idx = ledger.userIndex();
    let liability = 0, paidLiability = 0, internalBalance = 0;
    for (const u of users) {
      const b = Math.max(0, u.balanceUsd);
      if (x.internal.has(u.id)) { internalBalance += b; continue; }
      liability += b;
      paidLiability += Math.min(b, x.fund.paidBalance.get(u.id) || 0);
    }
    let previous = null;
    if (w.start > 0) {
      const shift = { today: 86400, "24h": 86400, "7d": 7 * 86400, "30d": 30 * 86400 }[w.range] || w.end - w.start;
      let prev = { start: w.start - shift, end: w.end - shift };
      if (w.range === "mtd") {
        const [y, m] = dayKey(w.start).split("-").map(Number);
        const ps = Date.parse(`${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, "0")}-01T00:00:00+08:00`) / 1000;
        prev = { start: ps, end: Math.min(w.start, ps + (w.end - w.start)) };
      }
      const p = compute({ range: w.range, ...prev });
      previous = { revenueUsd: round(p.revenue), feesUsd: round(p.fees), costUsd: round(p.amortized), profitUsd: round(p.revenue - p.fees - p.amortized), recognizedUsd: round(p.cust.recognized), marginUsd: round(p.cust.recognized - p.cust.cost) };
    }
    const passUsage = passes.usageBetween(w.start, w.end);
    const promoTotal = x.freeCost + x.promo.cacheFree + x.promo.zeroPrice + x.promo.trial;
    const s = settings();
    return {
      range: w.range,
      start: iso(x.start),
      end: iso(w.end),
      revenueUsd: round(x.revenue),
      feesUsd: round(x.fees),
      costUsd: round(x.amortized),
      profitUsd: round(x.revenue - x.fees - x.amortized),
      previous,
      cash: r4({
        revenueUsd: x.revenue, refundUsd: x.refundUsd, feesUsd: x.fees, subscriptionUsd: x.subscription, walletUsd: x.wallet,
        amortizedUsd: x.amortized, profitUsd: x.revenue - x.fees - x.amortized,
        paidOutUsd: x.payments.reduce((t, p) => t + p.usd, 0),
        monthlyUsd: x.st.accounts.filter((a) => !a.archived).reduce((t, a) => t + a.monthlyUsd, 0),
      }),
      payments: x.payments,
      customer: r4({
        requests: x.cust.requests, tokens: x.cust.tokens, cacheHitRate: x.cust.prompt ? x.cust.cache / x.cust.prompt : 0,
        faceUsd: x.cust.face, flashFaceUsd: x.cust.flashFace, ecoFaceUsd: x.cust.ecoFace, otherFaceUsd: x.cust.otherFace, credits: x.cust.credits,
        sellUsd: x.cust.sell, recognizedUsd: x.cust.recognized, costUsd: x.cust.cost, marginUsd: x.cust.recognized - x.cust.cost,
        paidCostUsd: x.cust.paidCost, paidMarginUsd: x.cust.recognized - x.cust.paidCost, forgoneUsd: x.cust.forgone,
      }),
      internal: {
        ...r4({ requests: x.intl.requests, tokens: x.intl.tokens, faceUsd: x.intl.face, credits: x.intl.credits, costUsd: x.intl.cost, sellUsd: x.intl.sell, balanceUsd: internalBalance }),
        users: [...x.byUser.values()].sort((a, b) => b.cost - a.cost).map((u) => ({ ...r4(u), username: idx.get(u.id)?.username || "" })),
      },
      promo: r4({ freeCreditUsd: x.freeCost, cacheFreeUsd: x.promo.cacheFree, zeroPriceUsd: x.promo.zeroPrice, trialUsd: x.promo.trial, totalUsd: promoTotal }),
      capacity: r4({ credits: x.credits, allocatedUsd: x.allocated, idleUsd: x.amortized - x.allocated, realizedUnitUsd: x.credits ? x.amortized / x.credits : 0, estimatedSplitShare: x.total ? x.estimated / x.total : 0 }),
      pass: x.pass.orders || x.pass.requests || passUsage.requests ? r4({ ...x.pass, faceUsd: passUsage.faceUsd, credits: passUsage.credits }) : null,
      rails: Object.values(x.rails).map(r4),
      packMix: [...x.mix.values()].sort((a, b) => b.usd - a.usd).map(r4),
      grants: Object.values(x.grants).map(r4).sort((a, b) => b.costUsd - a.costUsd),
      liabilityUsd: round(liability, 2),
      paidLiabilityUsd: round(paidLiability, 2),
      channels: [...x.byChannel.values()].sort((a, b) => b.cost - a.cost).map((c) => {
        const acc = x.st.accounts.find((a) => a.channelId === c.channel) || x.st.accounts.find((a) => a.pastChannels?.includes(c.channel));
        return { ...r4(c), name: acc?.label || names.get(c.channel) || `渠道 ${c.channel}`, unitUsd: round(unitOf(acc)) };
      }),
      publicModels: publicList(x.byPublic),
      models: [...x.byModel.values()].sort((a, b) => b.credits - a.credits).map((m) => ({ ...r4(m), requests: Math.round(m.requests) })),
      bucket: x.hourly ? "hour" : "day",
      daily: [...x.series.values()].sort((a, b) => a.t - b.t).map((d) => ({
        day: dayKey(d.t), at: iso(d.t), revenue: round(d.revenue), fees: round(d.fees), cost: round(d.cost), profit: round(d.revenue - d.fees - d.cost),
        recognized: round(d.recognized), customerCost: round(d.customerCost), internalCost: round(d.internalCost), requests: d.requests,
        cacheHitRate: d.prompt ? round(d.cache / d.prompt, 4) : null,
      })),
      fx: { cnyPerUsd: s.cnyPerUsd, hkdPerUsd: LOCKED.hkdPerUsd, usdPerDeep: LOCKED.usdPerDeep },
      settings: { ...s, admins: users.filter((u) => u.role >= 10).map((u) => u.id) },
      unconfirmedAccounts: x.st.accounts.filter((a) => !a.archived && !a.confirmed).length,
    };
  }

  function publicModels() {
    const live = store.doc("models", []);
    const names = new Set(live.map((m) => m.name));
    const reg = [...live, ...store.doc("models_archived", []).filter((m) => !names.has(m.name)).map((m) => ({ ...m, status: "deleted" }))];
    return [{ name: PUBLIC_MODEL, label: "DeepSeek V4.1 Flash", status: "published", listed: true }, ...reg.map((m) => ({ name: m.name, label: m.label || m.name, status: m.status, listed: Boolean(m.preset) || ["published", "publishing", "external"].includes(m.status) }))];
  }
  const publicRow = (model) => ({ model, requests: 0, tokens: 0, faceUsd: 0, credits: 0, sellUsd: 0, recognizedUsd: 0, costUsd: 0, forgoneUsd: 0, internalCostUsd: 0, internalRequests: 0, upstreams: new Set() });
  function publicList(map) {
    const labels = new Map(publicModels().map((m) => [m.name, m]));
    return [...map.values()].map((m) => ({ ...r4({ ...m, marginUsd: m.recognizedUsd - m.costUsd }), marginPct: m.recognizedUsd > 0 ? round((m.recognizedUsd - m.costUsd) / m.recognizedUsd, 4) : null, label: labels.get(m.model)?.label || m.model, status: labels.get(m.model)?.status || "", upstreams: [...m.upstreams].sort() }));
  }

  function customerMargin(uid, w) {
    const fund = funding.replay();
    const cost = upstream.coster();
    const waived = passes.waivedLogIds();
    let recognized = 0, c = 0, credits = 0, sell = 0;
    const byPublic = new Map();
    for (const r of ledger.usage.range(w.start, w.end)) {
      if (r.user !== uid) continue;
      const face = ledger.usage.face(r);
      const hour = Math.floor(r.t / 3600) * 3600;
      let pm = byPublic.get(r.model);
      if (!pm) byPublic.set(r.model, (pm = publicRow(r.model)));
      for (const [up, share] of ledger.usage.parts(r)) {
        const x = cost({ channel: r.channel, hour, t: r.t, model: r.model, upstream: up, face: face * share });
        c += x.cost; credits += x.credits;
        pm.costUsd += x.cost; pm.credits += x.credits; pm.upstreams.add(up);
      }
      const s = waived.has(r.id) ? 0 : r.quota / LOCKED.quotaPerUsd;
      const rec = fund.splits.get(r.id)?.revenue || 0;
      sell += s; recognized += rec;
      pm.requests += 1; pm.tokens += r.prompt + r.out; pm.faceUsd += face; pm.sellUsd += s; pm.recognizedUsd += rec; if (r.cacheFree) pm.forgoneUsd += ledger.usage.forgone(r);
    }
    return { ...r4({ recognizedUsd: recognized, costUsd: c, credits, sellUsd: sell, marginUsd: recognized - c }), models: publicList(byPublic) };
  }

  function fundingOf(uid) {
    return (funding.replay().events.get(uid) || []).map((e) => ({ source: e.source, deep: round(e.quota / QUOTA_PER_DEEP, 2), at: iso(e.at), key: e.key || e.orderId || "", note: e.note || "" })).reverse();
  }

  function orderList() {
    const users = ledger.userIndex();
    const rf = refunds();
    const cny = fx();
    const internal = internalSet();
    const who = (uid) => ({ userId: uid, username: users.get(uid)?.username || "", email: users.get(uid)?.email || "", internal: internal.has(uid), balanceDeep: users.has(uid) ? round(users.get(uid).balanceDeep, 2) : null });
    const reversed = new Set();
    for (const r of Object.values(rf)) for (const d of r.debits || []) if (d.kind === "bonus" && d.state === "done") reversed.add(d.orderId);
    const settled = new Set();
    const orders = ledger.orders();
    const related = new Map();
    for (const o of orders) if (o.relatedOrderId) related.set(o.relatedOrderId, [...(related.get(o.relatedOrderId) || []), { id: o.id, label: o.packLabel || o.rail, deep: num(o.deep), userId: o.uid, username: users.get(o.uid)?.username || "", balanceDeep: users.has(o.uid) ? round(users.get(o.uid).balanceDeep, 2) : null, paid: o.status === "paid", reversed: reversed.has(o.id) }]);
    const rows = orders.map((o) => {
      if (o.idempotencyKey) settled.add(`${o.userId}::${o.idempotencyKey}`);
      const paid = isPaidRail(o.rail);
      const m = paid ? orderMoney(o, cny) : { currency: o.currency || "USD", gross: 0, fee: 0, grossUsd: 0, feeUsd: 0 };
      const r = rf[o.id];
      const back = refundShare(o, r);
      let status = o.status;
      if (!paid && status === "paid") status = reversed.has(o.id) ? "reversed" : "granted";
      if (r) status = r.status === "refunded" ? (back < 1 ? "partially_refunded" : "refunded") : r.status === "requested" ? "refund_requested" : "refund_review";
      return {
        id: o.id,
        at: o.createdAt,
        rail: o.rail,
        kind: o.product === "pass" ? "pass" : paid ? "payment" : o.rail === "redeem" ? "redeem" : "bonus",
        status,
        refundable: paid && o.status === "paid" && !r,
        refund: r || null,
        label: o.packLabel || "",
        deep: num(o.deep),
        currency: m.currency,
        gross: m.gross,
        fee: round(m.fee, 2),
        grossUsd: round(m.grossUsd),
        netUsd: round(m.grossUsd * (1 - back)),
        reference: o.tradeNo || o.checkoutSessionId || o.redeemCode || "",
        note: o.note || "",
        relatedOrderId: o.relatedOrderId || null,
        related: related.get(o.id) || [],
        ...who(o.uid),
      };
    });
    const ttl = (cfg?.intentTtlHours || 24) * 36e5;
    for (const i of ledger.intents()) {
      if (settled.has(`${i.userId}::${i.idempotencyKey}`)) continue;
      const rail = i.rail || "opcpay";
      const voided = i.status === "VOID_RETURNED";
      const expired = !i.settled && Date.now() - Date.parse(i.createdAt) > ttl;
      const currency = i.currency || i.chargingOption?.currency || (rail === "stripe" ? (num(i.gross) < num(i.deep) * 0.2 ? "USD" : "HKD") : "CNY");
      rows.push({
        id: i.idempotencyKey,
        at: i.createdAt,
        rail,
        kind: "payment",
        status: voided ? "refunded" : i.settled ? "paid" : expired ? "expired" : "pending",
        refund: voided ? { status: "refunded", at: i.voidedAt, note: i.voidReason || "", source: "ledger" } : null,
        label: `${i.deep} Deep`,
        deep: num(i.deep),
        currency: String(currency).toUpperCase(),
        gross: num(i.gross),
        fee: 0,
        grossUsd: round(toUsd(i.gross, currency, cny)),
        reference: i.checkoutSessionId || i.skuId || "",
        note: "",
        intentStatus: i.status || "",
        intent: true,
        ...who(userIdOf(i.userId)),
      });
    }
    return rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }

  const modelReport = (range) => publicList(compute(rangeWindow(range)).byPublic);
  return { report, modelReport, orderList, paidOrders, refunds, refundShare, money, settings, saveSettings, internalSet, customerMargin, publicModels, fundingOf, setPacks, packList };
}
