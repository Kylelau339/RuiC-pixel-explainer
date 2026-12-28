import { LOCKED, QUOTA_PER_DEEP } from "./config.js";
import { num, parseJson, userIdOf } from "./util.js";

const sec = (v) => Math.floor(Date.parse(v || 0) / 1000) || 0;

export function creditSource(key) {
  const k = String(key || "");
  if (k.startsWith("welcome:")) return "welcome";
  if (k.startsWith("promo:")) return "promo";
  if (k.startsWith("first_topup_bonus")) return "first_topup";
  if (k.startsWith("redeem")) return "redeem";
  if (/invite/.test(k)) return "invite";
  if (k.startsWith("purchase_") || k.startsWith("cs_")) return "paid";
  return "manual";
}

/** Replays each customer's wallet as FIFO funding lots. */
export function createFunding({ ledger, store, money, refunds, passes }) {
  let cache = { key: "", value: null };

  function known() {
    const out = [];
    const seen = new Set();
    const rf = refunds();
    const orders = ledger.orders();
    const byKey = new Map();
    for (const o of orders) {
      if (o.idempotencyKey) byKey.set(`${o.uid}|${o.idempotencyKey}`, o);
      if (o.checkoutSessionId) byKey.set(`${o.uid}|${o.checkoutSessionId}`, o);
    }
    const signup = Object.values(ledger.conf("signup-invites.json", {})?.invites || {}).map((v) => num(v.deep));
    const welcome = num(ledger.conf("site.json", {})?.welcome_deep, 1);
    const push = (uid, at, quota, source, extra = {}) => { if (uid && quota > 0) out.push({ uid, at, quota: Math.round(quota), source, net: 0, ...extra }); };
    const fromOrder = (o) => {
      const paid = o.rail === "opcpay" || o.rail === "stripe";
      const quota = num(o.quota) || num(o.deep) * QUOTA_PER_DEEP;
      if (paid) {
        const m = money(o);
        const r = rf[o.id];
        const back = r && r.status !== "cancelled" && r.status !== "requested" && m.gross > 0 ? Math.min(1, num(r.amount, m.gross) / m.gross) : 0;
        const value = (m.grossUsd - m.feeUsd) * (1 - back);
        push(o.uid, sec(o.createdAt), quota, "paid", { net: value / (quota / LOCKED.quotaPerUsd), orderId: o.id, ...(back > 0 ? { value } : {}) });
      } else {
        push(o.uid, sec(o.createdAt), quota, o.rail === "redeem" ? "redeem" : o.rail === "first_topup_bonus" ? "first_topup" : /invite/.test(o.rail) ? "invite" : "manual", { orderId: o.id });
      }
    };
    for (const o of orders) {
      if (o.status !== "paid" || o.product === "pass") continue;
      fromOrder(o);
      seen.add(o.id);
    }
    for (const [key, v] of Object.entries(ledger.pay("credits.json", {}).creditedKeys || {})) {
      if (v.pending) continue;
      const uid = userIdOf(v.userId);
      const o = byKey.get(`${uid}|${key}`);
      if (o && seen.has(o.id)) continue;
      let source = creditSource(key);
      if (source === "paid") source = "manual";
      if (source === "welcome" && num(v.deep) !== welcome && signup.includes(num(v.deep))) source = "signup_invite";
      push(uid, sec(v.at), num(v.deep) * QUOTA_PER_DEEP, source, { key });
    }
    for (const r of ledger.pay("invite-ladder.json", {}).ledger || []) {
      if (r.status !== "posted") continue;
      const uid = userIdOf(r.user_id);
      if (byKey.has(`${uid}|${r.idempotency_key}`)) continue;
      push(uid, sec(r.created_at), num(r.amount_deep) * QUOTA_PER_DEEP, "invite", { key: r.idempotency_key });
    }
    const fc = ledger.pay("free-cards.json", {});
    for (const r of Object.values(fc.rebatesApplied || {})) if (r.status === "credited") push(userIdOf(r.userId), sec(r.at), num(r.hitQuota), "rebate");
    for (const r of fc.rebates || []) push(userIdOf(r.inviterUserId), sec(r.grantedAt), num(r.rebateDeep) * QUOTA_PER_DEEP, "invite");
    for (const m of store.doc("manual_credits", [])) {
      if (m.deep > 0) push(m.userId, sec(m.at), m.deep * QUOTA_PER_DEEP, "manual", { note: m.note, by: m.by });
    }
    return out;
  }

  const orders0 = (oid) => ledger.orders().find((o) => o.id === oid)?.uid;

  function lots() {
    const users = new Map([...ledger.users(), ...ledger.deletedUsers()].map((u) => [u.id, u]));
    const refundDebits = [];
    for (const r of Object.values(refunds())) {
      const at = sec(r.createdAt || r.at || r.refundedAt);
      for (const d of r.debits || (r.debited ? [{ orderId: r.orderId, deep: r.debited, state: "done", userId: orders0(r.orderId) }] : [])) {
        if (["done", "debiting", "unknown"].includes(d.state)) refundDebits.push({ uid: userIdOf(d.userId), quota: num(d.deep) * QUOTA_PER_DEEP, at, orderId: d.orderId });
      }
    }
    const pending = new Map();
    for (const k of known()) {
      if (!users.has(k.uid)) continue;
      if (!pending.has(k.uid)) pending.set(k.uid, []);
      pending.get(k.uid).push(k);
    }
    const passAdjust = passes.adjustLogIds();
    const events = new Map();
    const add = (uid, e) => { if (!events.has(uid)) events.set(uid, []); events.get(uid).push(e); };
    for (const l of ledger.all("SELECT id, user_id, created_at, content, other FROM logs WHERE type = 1 ORDER BY id")) {
      const o = parseJson(l.other, {});
      const op = o.op || {};
      const p = op.params || {};
      const uid = Number(p.target_user_id || l.user_id);
      const u = users.get(uid);
      if (!u || passAdjust.has(String(l.id))) continue;
      let delta = 0;
      let source = null;
      if (op.action === "user.quota_add") delta = num(p.quota);
      else if (op.action === "user.quota_subtract") delta = -num(p.quota);
      else if (op.action === "user.quota_override") delta = num(p.to) - num(p.from);
      else if (/redemption code/.test(l.content || "")) {
        const m = /([0-9.]+)/.exec(String(o.content_parts?.[0]?.params?.quota || l.content));
        delta = Math.round(num(m?.[1]) * LOCKED.quotaPerUsd);
        source = "redeem";
      }
      if (!delta) continue;
      if (delta < 0) {
        const i = refundDebits.findIndex((d) => d.uid === uid && Math.abs(d.quota + delta) <= QUOTA_PER_DEEP / 100 && Math.abs(d.at - l.created_at) <= 3600);
        const hit = i >= 0 ? refundDebits.splice(i, 1)[0] : null;
        add(uid, { at: l.created_at, quota: delta, source: "debit", orderId: hit?.orderId });
        continue;
      }
      const list = pending.get(uid) || [];
      let best = -1, gap = Infinity;
      list.forEach((k, i) => {
        if (Math.abs(k.quota - delta) > 1) return;
        if (source && k.source !== source) return;
        const g = Math.abs(k.at - l.created_at);
        if (g <= 900 && g < gap) { gap = g; best = i; }
      });
      let lot;
      if (best >= 0) lot = { ...list.splice(best, 1)[0], at: l.created_at };
      else {
        const born = sec(u.createdAt);
        const first = !events.has(uid) && Math.abs(l.created_at - born) <= 3600 && num(p.from) === 0;
        lot = { uid, at: l.created_at, quota: delta, source: source || (first ? "welcome" : "manual"), net: 0 };
      }
      add(uid, lot);
    }
    for (const [uid, list] of pending) for (const k of list) add(uid, k);
    for (const list of events.values()) list.sort((a, b) => a.at - b.at);
    return events;
  }

  /** Returns per-row funding splits for every consume log. */
  function replay() {
    const rows = ledger.usage.refresh();
    const lastAdj = ledger.one("SELECT MAX(id) AS m FROM logs WHERE type = 1").m || 0;
    const key = `${rows.length}|${lastAdj}|${JSON.stringify(refunds())}|${store.doc("manual_credits", []).length}|${store.doc("finance_settings", {}).cnyPerUsd || ""}|${passes.signature()}|${ledger.payStamp(["orders.json", "credits.json", "invite-ladder.json", "free-cards.json"])}`;
    if (cache.key === key) return cache.value;
    const events = lots();
    const waived = passes.waivedLogIds();
    const wallets = new Map();
    const splits = new Map();
    const refunded = [];
    const wallet = (uid) => {
      let w = wallets.get(uid);
      if (!w) { w = { ev: events.get(uid) || [], i: 0, lots: [], debt: [] }; wallets.set(uid, w); }
      return w;
    };
    const take = (w, amount) => {
      const parts = [];
      let left = amount;
      while (left > 0 && w.lots.length) {
        const lot = w.lots[0];
        const x = Math.min(left, lot.left);
        lot.left -= x; left -= x;
        parts.push({ lot, x });
        if (lot.left <= 1e-9) w.lots.shift();
      }
      return { parts, left };
    };
    const credit = (s, lot, x, quota) => {
      const share = x / quota;
      if (lot.source === "paid") {
        s.paid += share;
        if (lot.uses) lot.uses.push({ s, x });
        else s.revenue += (x / LOCKED.quotaPerUsd) * lot.net;
      }
      else s.free[lot.source] = (s.free[lot.source] || 0) + share;
    };
    const advance = (w, t) => {
      while (w.i < w.ev.length && w.ev[w.i].at <= t) {
        const e = w.ev[w.i++];
        if (e.quota < 0) {
          let left = -e.quota;
          const own = e.orderId ? w.lots.find((l) => l.orderId === e.orderId) : null;
          if (own) {
            const x = Math.min(left, own.left);
            own.left -= x; left -= x;
            own.removed += x;
            if (own.left <= 1e-9) w.lots.splice(w.lots.indexOf(own), 1);
          }
          if (left > 0) take(w, left);
          continue;
        }
        const lot = { ...e, left: e.quota, removed: 0 };
        if (e.value != null) { lot.uses = []; refunded.push(lot); }
        // A later lot pays off earlier overdraft usage.
        while (w.debt.length && lot.left > 0) {
          const d = w.debt[0];
          const x = Math.min(d.left, lot.left);
          d.left -= x; lot.left -= x;
          d.s.free.unfunded -= x / d.quota;
          if (d.s.free.unfunded <= 1e-9) delete d.s.free.unfunded;
          credit(d.s, lot, x, d.quota);
          if (d.left <= 1e-9) w.debt.shift();
        }
        if (lot.left > 0) w.lots.push(lot);
      }
    };
    for (const r of rows) {
      if (waived.has(r.id) || r.quota <= 0) continue;
      const w = wallet(r.user);
      advance(w, r.t);
      const { parts, left } = take(w, r.quota);
      const s = { paid: 0, revenue: 0, free: {} };
      for (const { lot, x } of parts) credit(s, lot, x, r.quota);
      if (left > 0) { w.debt.push({ s, left, quota: r.quota }); s.free.unfunded = (s.free.unfunded || 0) + left / r.quota; }
      splits.set(r.id, s);
    }
    const balances = new Map();
    for (const uid of events.keys()) {
      const w = wallet(uid);
      advance(w, Infinity);
      balances.set(uid, w.lots.reduce((t, l) => t + (l.source === "paid" ? l.left : 0), 0) / LOCKED.quotaPerUsd);
    }
    // Spread the cash kept after a refund over the quota that debit did not remove from this lot.
    for (const lot of refunded) {
      const kept = lot.quota - lot.removed;
      if (kept <= 1e-9) continue;
      for (const { s, x } of lot.uses) s.revenue += (lot.value * x) / kept;
    }
    const value = { events, splits, paidBalance: balances };
    cache = { key, value };
    store.putDoc("funding_summary", { at: new Date().toISOString(), rows: rows.length, users: events.size });
    return value;
  }

  return { replay };
}
