import { HttpError, bad, id, num, round, str } from "./util.js";

const ERRORS = {
  order_not_found: "找不到訂單",
  order_not_paid: "只有已付款的訂單可以退款",
  not_a_payment: "此訂單不是付款訂單",
  invalid_amount: "退款金額無效",
  refund_exists: "此訂單已有退款紀錄",
  refund_already_debited: "此訂單已扣回過 Deep",
  insufficient_balance: "客戶餘額不足以扣回",
  balance_unreadable: "讀不到客戶餘額",
  not_stripe: "只有 Stripe 訂單可以線上退款",
  stripe_not_configured: "Stripe 尚未設定",
  refund_cannot_be_cancelled: "已移動資金的退款不能取消",
  refund_not_found: "找不到退款紀錄",
  refund_already_done: "退款已完成",
  refunds_unreadable: "退款紀錄檔無法讀取，已停止寫入",
  pass_hold: "此客戶目前有進行中的通行證額度暫扣，請稍後再扣回 Deep",
};

export function createRefunds({ store, ledger, gateway, actions, passes }) {
  const locks = new Map();
  const serial = (key, fn) => {
    const prev = locks.get(key) || Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => {});
    locks.set(key, tail);
    tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
    return run;
  };
  const remote = async () => (await gateway.sidecarFeatures()).includes("refunds");
  const wrap = async (fn) => {
    try { return await fn(); } catch (e) {
      if (ERRORS[e.message]) throw new HttpError(e.status === 502 ? 502 : 409, e.message, ERRORS[e.message]);
      throw e;
    }
  };
  const saveLocal = (rec) => { store.updateDoc("refunds", {}, (d) => { d[rec.orderId] = { ...rec, updatedAt: new Date().toISOString() }; }); return rec; };

  async function local(o, input) {
    const shared = ledger.payRefunds()[o.id];
    if (shared && shared.status !== "cancelled") throw new HttpError(409, "refund_exists", ERRORS.refund_exists);
    const prev = store.doc("refunds", {})[o.id];
    if (prev && prev.status !== "cancelled") {
      if (input.idempotencyKey && prev.idempotencyKey === input.idempotencyKey) return prev;
      throw new HttpError(409, "refund_exists", ERRORS.refund_exists);
    }
    if (input.viaStripe) throw bad("stripe_unavailable", "付款服務尚未支援線上 Stripe 退款");
    const gross = num(o.gross);
    const share = input.amount / gross;
    const debits = [];
    if (input.debit && num(o.deep) > 0) debits.push({ orderId: o.id, userId: o.uid, deep: round(num(o.deep) * share, 2), kind: "order", state: "pending" });
    if (input.reverseBonus) for (const b of ledger.orders()) if (b.relatedOrderId === o.id && num(b.deep) > 0 && b.status === "paid") debits.push({ orderId: b.id, userId: b.uid, deep: num(b.deep), kind: "bonus", state: "pending" });
    const need = new Map();
    for (const d of debits) need.set(d.userId, (need.get(d.userId) || 0) + d.deep);
    for (const [uid, deep] of need) if ((ledger.user(uid)?.balanceDeep ?? 0) + 1e-6 < deep) throw new HttpError(409, "insufficient_balance", ERRORS.insufficient_balance);
    for (const uid of need.keys()) if (passes.openHold(uid)) throw new HttpError(409, "pass_hold", ERRORS.pass_hold);
    let rec = saveLocal({ id: id("rf"), orderId: o.id, rail: o.rail, currency: o.currency, gross, amount: input.amount, full: input.amount >= gross, status: "processing", providerRefundId: input.providerRefundId || null, note: input.note, by: input.by, idempotencyKey: input.idempotencyKey || null, debits, createdAt: new Date().toISOString(), source: "console" });
    for (let i = 0; i < debits.length; i++) {
      rec.debits[i].state = "debiting";
      rec = saveLocal({ ...rec, status: "debiting" });
      try {
        await actions.adjustBalance(rec.debits[i].userId, -rec.debits[i].deep, `refund ${o.id}`);
        rec.debits[i].state = "done";
      } catch (e) {
        rec.debits[i].state = e.status === 502 ? "unknown" : "failed";
        return saveLocal({ ...rec, status: "needs_review", error: e.message });
      }
      rec = saveLocal(rec);
    }
    return saveLocal({ ...rec, status: "refunded", refundedAt: new Date().toISOString() });
  }

  function create(orderId, body, by) {
    return serial(orderId, async () => {
      ledger.payRefunds();
      const o = ledger.orders().find((x) => x.id === orderId);
      if (!o || !["opcpay", "stripe"].includes(o.rail)) throw new HttpError(404, "not_found", "找不到可退款的付款訂單");
      if (o.status !== "paid") throw new HttpError(409, "order_not_paid", ERRORS.order_not_paid);
      const note = str(body.note, 300);
      if (!note) throw bad("note_required", "請填寫退款說明");
      const gross = num(o.gross);
      const amount = round(body.amount == null || body.amount === "" ? gross : Number(body.amount), 2);
      if (!(amount > 0 && amount <= gross)) throw bad("invalid_amount", ERRORS.invalid_amount);
      const isPass = o.product === "pass";
      const input = { amount, debit: !isPass && Boolean(body.debit), reverseBonus: !isPass && Boolean(body.reverseBonus), viaStripe: Boolean(body.viaStripe), providerRefundId: str(body.providerRefundId, 120), note, by, idempotencyKey: str(body.idempotencyKey, 80) };
      const localPrev = store.doc("refunds", {})[o.id];
      if (localPrev && localPrev.status !== "cancelled" && localPrev.idempotencyKey !== input.idempotencyKey) throw new HttpError(409, "refund_exists", ERRORS.refund_exists);
      const refund = (await remote()) && (!localPrev || localPrev.status === "cancelled")
        ? (await wrap(() => gateway.sidecar(`/api/pay/admin/refunds/${encodeURIComponent(o.id)}`, { method: "POST", body: input, timeout: 60000 }))).refund
        : await local(o, input);
      // A pass order refunds the card that order issued, and only while that card is unused.
      let cardRefund = null;
      if (isPass && body.refundCard !== false && refund.status === "refunded") cardRefund = await refundOrderCard(o, note, by);
      return { refund, cardRefund };
    });
  }

  async function refundOrderCard(o, reason, by) {
    let found;
    try { found = await passes.orderCard(o.id); } catch (e) { return { refunded: false, reason: "card_unknown", message: e.message }; }
    const card = found?.card;
    if (!card) return { refunded: false, reason: "card_missing" };
    if (card.status === "refunded") return { refunded: true, already: true, cardId: card.id, status: card.status };
    if (!card.refundable) return { refunded: false, reason: "card_not_refundable", cardId: card.id, status: card.status };
    try {
      await passes.act("refund-card", { userId: o.uid, cardId: card.id, reason }, by);
      return { refunded: true, cardId: card.id, status: "refunded" };
    } catch (e) {
      return { refunded: false, reason: e.code || "card_refund_failed", cardId: card.id, status: card.status, message: e.message };
    }
  }

  function update(orderId, body, by) {
    return serial(orderId, async () => {
      const action = body.action;
      if (!["cancel", "resolve", "note"].includes(action)) throw bad("invalid_action", "不支援的操作");
      const payload = { action, by, debitApplied: Boolean(body.debitApplied), note: body.note == null ? undefined : str(body.note, 300), providerRefundId: body.providerRefundId == null ? undefined : str(body.providerRefundId, 120) };
      const rec = store.doc("refunds", {})[orderId];
      if (!rec || (rec.status === "cancelled" && ledger.payRefunds()[orderId])) return (await wrap(() => gateway.sidecar(`/api/pay/admin/refunds/${encodeURIComponent(orderId)}`, { method: "PATCH", body: payload }))).refund;
      if (rec.status === "cancelled") throw new HttpError(404, "refund_not_found", ERRORS.refund_not_found);
      const debits = rec.debits || (rec.debited ? [{ deep: rec.debited, state: "done" }] : []);
      if (action === "cancel") {
        if (debits.some((d) => !["pending", "failed"].includes(d.state)) || rec.status === "needs_review") throw new HttpError(409, "refund_cannot_be_cancelled", ERRORS.refund_cannot_be_cancelled);
        return saveLocal({ ...rec, orderId, status: "cancelled", cancelledBy: by });
      }
      if (action === "resolve") {
        if (rec.status === "refunded") throw new HttpError(409, "refund_already_done", ERRORS.refund_already_done);
        return saveLocal({ ...rec, orderId, status: "refunded", refundedAt: new Date().toISOString(), resolvedBy: by, providerRefundId: payload.providerRefundId || rec.providerRefundId, debits: debits.map((d) => (["debiting", "unknown"].includes(d.state) ? { ...d, state: payload.debitApplied ? "done" : "failed" } : d.state === "pending" ? { ...d, state: "skipped" } : d)) });
      }
      return saveLocal({ ...rec, orderId, note: payload.note ?? rec.note, providerRefundId: payload.providerRefundId ?? rec.providerRefundId });
    });
  }

  return { create, update, remote };
}
