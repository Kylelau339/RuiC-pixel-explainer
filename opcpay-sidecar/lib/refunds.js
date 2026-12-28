/**
 * Refund records kept beside orders.json. orders.json itself stays unchanged so
 * settlement idempotency keeps working; readers overlay refund state.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { findRelatedPaidOrder } from "./admin-orders-enrich.js";
import { dataDir } from "./env.js";
import { debitNewApiDeep, getUserById, QUOTA_PER_DEEP } from "./newapi.js";
import { openPassHoldForUser } from "./pass-wallet.js";

const file = () => path.join(dataDir(), "refunds.json");
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Reads refunds for writing. A missing file is empty; an unreadable one throws. */
export function loadRefunds() {
  let raw;
  try { raw = fs.readFileSync(file(), "utf8"); } catch (e) {
    if (e.code === "ENOENT") return {};
    throw e;
  }
  const refunds = JSON.parse(raw)?.refunds;
  if (!refunds || typeof refunds !== "object" || Array.isArray(refunds)) throw new Error("refunds_unreadable");
  return refunds;
}

export function readRefunds() {
  try {
    return loadRefunds();
  } catch (e) {
    console.error("[refunds] cannot read refunds.json:", e.message);
    return {};
  }
}

function save(record) {
  const refunds = loadRefunds();
  refunds[record.orderId] = { ...record, updatedAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = `${file()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ refunds, updatedAt: new Date().toISOString() }, null, 2));
  fs.renameSync(tmp, file());
  return refunds[record.orderId];
}

/** Deep already taken back from an order by completed refunds. */
export function refundedDeep(order, refunds = readRefunds()) {
  const r = refunds[order?.id];
  if (!r || r.status === "cancelled") return 0;
  const deep = Number(order.deep) || 0;
  const gross = Number(order.gross) || 0;
  if (!(gross > 0)) return 0;
  return round2(deep * Math.min(1, (Number(r.amount) || 0) / gross));
}

export function fullyRefunded(order, refunds) {
  const r = refunds[order?.id];
  return Boolean(r && r.status === "refunded" && r.full);
}

const fail = (status, error) => ({ ok: false, status, error });
const locks = new Map();
function serial(id, fn) {
  const prev = locks.get(id) || Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => {});
  locks.set(id, tail);
  tail.then(() => { if (locks.get(id) === tail) locks.delete(id); });
  return run;
}

/** Whether anyone this refund would debit has an open pass hold on their wallet. */
export function refundHoldsOpen(orders, order, body = {}) {
  const users = new Set();
  if (body.debit && Number(order.deep) > 0) users.add(order.userId);
  if (body.reverseBonus) for (const o of orders) if (relatedTo(o, orders) === order.id && Number(o.deep) > 0 && String(o.status).toLowerCase() === "paid") users.add(o.userId);
  return [...users].some((u) => openPassHoldForUser(u));
}

async function balanceDeep(userId) {
  const u = await getUserById(userId);
  if (!u) throw new Error("user_not_found");
  return (Number(u.quota) || 0) / QUOTA_PER_DEEP;
}

/** Only a definite 4xx rejection proves that Stripe created no refund. */
export function uncertainStripeError(e) {
  const code = Number(e?.statusCode);
  if (code === 409 || code === 429 || e?.code === "idempotency_key_in_use") return true;
  return !(code >= 400 && code < 500);
}

export function relatedTo(bonus, orders) {
  if (bonus.relatedOrderId) return bonus.relatedOrderId;
  if (!["first_topup_bonus", "invitee_first_topup"].includes(String(bonus.rail || "").toLowerCase())) return null;
  return findRelatedPaidOrder(bonus, orders)?.id || null;
}

async function stripeRefund(order, amount, key) {
  const { getStripeClient } = await import("./stripe.js");
  const stripe = getStripeClient();
  if (!stripe) return { ok: false, error: "stripe_not_configured" };
  if (!order.checkoutSessionId) return { ok: false, error: "stripe_session_missing" };
  let intent;
  try {
    const session = await stripe.checkout.sessions.retrieve(order.checkoutSessionId);
    intent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  } catch (e) {
    return { ok: false, error: String(e?.message || "stripe_session_failed").slice(0, 200) };
  }
  if (!intent) return { ok: false, error: "stripe_payment_intent_missing" };
  try {
    const refund = await stripe.refunds.create(
      { payment_intent: intent, amount: Math.round(amount * 100), metadata: { order_id: order.id } },
      { idempotencyKey: `refund_${key}` },
    );
    if (refund.status === "failed" || refund.status === "canceled") return { ok: false, error: `stripe_refund_${refund.status}` };
    return { ok: true, id: refund.id, status: refund.status };
  } catch (e) {
    return { ok: false, error: String(e?.message || "stripe_refund_failed").slice(0, 200), unknown: uncertainStripeError(e) };
  }
}

/**
 * body: { amount, debit, reverseBonus, viaStripe, providerRefundId, note, by, idempotencyKey }
 */
export function createRefund(orders, orderId, body = {}) {
  return serial(orderId, async () => {
    const order = orders.find((o) => o.id === orderId);
    if (!order) return fail(404, "order_not_found");
    if (String(order.status || "").toLowerCase() !== "paid") return fail(409, "order_not_paid");
    const rail = String(order.rail || "").toLowerCase();
    if (rail !== "opcpay" && rail !== "stripe") return fail(400, "not_a_payment");
    const gross = Number(order.gross) || 0;
    const amount = round2(body.amount == null || body.amount === "" ? gross : body.amount);
    if (!(amount > 0) || amount > gross) return fail(400, "invalid_amount");

    if (body.viaStripe && rail !== "stripe") return fail(400, "not_stripe");
    let prev;
    try { prev = loadRefunds()[orderId]; } catch { return fail(500, "refunds_unreadable"); }
    if (prev && prev.status !== "cancelled") {
      if (body.idempotencyKey && prev.idempotencyKey === body.idempotencyKey) return { ok: true, refund: prev, replayed: true };
      return fail(409, "refund_exists");
    }
    // A pass request holds temporary quota on the wallet; a debit now would take that quota back.
    if (refundHoldsOpen(orders, order, body)) return fail(409, "pass_hold");
    if (prev?.debits?.some((d) => d.state !== "skipped")) return fail(409, "refund_already_debited");

    const share = amount / gross;
    const debits = [];
    if (body.debit && Number(order.deep) > 0) {
      debits.push({ orderId, userId: order.userId, deep: round2(Number(order.deep) * share), kind: "order", state: "pending" });
    }
    if (body.reverseBonus) {
      for (const o of orders) {
        if (relatedTo(o, orders) === orderId && Number(o.deep) > 0 && String(o.status).toLowerCase() === "paid") {
          debits.push({ orderId: o.id, userId: o.userId, deep: round2(Number(o.deep)), kind: "bonus", state: "pending" });
        }
      }
    }
    const need = new Map();
    for (const d of debits) need.set(d.userId, (need.get(d.userId) || 0) + d.deep);
    for (const [uid, deep] of need) {
      let have;
      try { have = await balanceDeep(uid); } catch { return fail(502, "balance_unreadable"); }
      if (have + 1e-6 < deep) return fail(409, "insufficient_balance");
    }

    const id = randomUUID();
    let rec = save({
      id, orderId, rail, currency: order.currency, gross, amount, full: amount >= gross,
      status: "processing", providerRefundId: String(body.providerRefundId || "").slice(0, 120) || null,
      note: String(body.note || "").slice(0, 300), by: String(body.by || "").slice(0, 80),
      idempotencyKey: body.idempotencyKey || null, debits, createdAt: new Date().toISOString(),
    });

    if (body.viaStripe) {
      rec = save({ ...rec, status: "provider_pending" });
      const out = await stripeRefund(order, amount, id);
      if (!out.ok) {
        rec = save({ ...rec, status: out.unknown ? "needs_review" : "cancelled", error: out.error, debits: out.unknown ? debits : [] });
        return { ...fail(502, out.error), refund: rec };
      }
      rec = save({ ...rec, providerRefundId: out.id, providerStatus: out.status, status: "processing" });
    }

    for (let i = 0; i < rec.debits.length; i++) {
      const debitsNow = rec.debits.map((d, j) => (j === i ? { ...d, state: "debiting" } : d));
      rec = save({ ...rec, status: "debiting", debits: debitsNow });
      const d = rec.debits[i];
      const out = await debitNewApiDeep(d.userId, d.deep, `refund ${orderId}`);
      const state = out.ok ? "done" : out.status && out.status < 500 ? "failed" : "unknown";
      rec = save({ ...rec, debits: rec.debits.map((x, j) => (j === i ? { ...x, state, error: out.ok ? undefined : out.error } : x)) });
      if (!out.ok) {
        rec = save({ ...rec, status: "needs_review", error: out.error });
        return { ok: true, refund: rec };
      }
    }
    rec = save({ ...rec, status: "refunded", refundedAt: new Date().toISOString() });
    return { ok: true, refund: rec };
  });
}

/** Resolve a stuck refund or cancel one that moved no money. */
export function updateRefund(orderId, body = {}) {
  return serial(orderId, async () => {
    let rec;
    try { rec = loadRefunds()[orderId]; } catch { return fail(500, "refunds_unreadable"); }
    if (!rec || rec.status === "cancelled") return fail(404, "refund_not_found");
    if (body.action === "cancel") {
      if (rec.debits?.some((d) => d.state !== "pending" && d.state !== "failed") || rec.providerStatus || rec.status === "provider_pending" || rec.status === "needs_review") {
        return fail(409, "refund_cannot_be_cancelled");
      }
      return { ok: true, refund: save({ ...rec, status: "cancelled", cancelledBy: String(body.by || "") }) };
    }
    if (body.action === "resolve") {
      if (rec.status === "refunded") return fail(409, "refund_already_done");
      const debits = (rec.debits || []).map((d) => (d.state === "debiting" || d.state === "unknown" ? { ...d, state: body.debitApplied ? "done" : "failed" } : d.state === "pending" ? { ...d, state: "skipped" } : d));
      return { ok: true, refund: save({ ...rec, debits, status: "refunded", refundedAt: new Date().toISOString(), resolvedBy: String(body.by || ""), providerRefundId: rec.providerStatus ? rec.providerRefundId : String(body.providerRefundId || rec.providerRefundId || "").slice(0, 120) || null }) };
    }
    if (body.action === "note") {
      return { ok: true, refund: save({ ...rec, note: String(body.note ?? rec.note).slice(0, 300), providerRefundId: rec.providerStatus ? rec.providerRefundId : String(body.providerRefundId ?? rec.providerRefundId ?? "").slice(0, 120) || null }) };
    }
    return fail(400, "invalid_action");
  });
}
