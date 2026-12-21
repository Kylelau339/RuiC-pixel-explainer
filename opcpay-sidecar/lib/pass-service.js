/**
 * 通行證 business rules: live count packs, pay confirm, redeem, expiry, usage cap.
 * Page return is never payment. Refund and consume-reversal are never called.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  passConfigured,
  passPublicConfig,
  resolveUsageCap,
  windowMsFromOption,
  PASS_USAGE_CAP_DEFAULT,
} from "./pass-config.js";
import { appendOrder } from "./store.js";
import { opcpayFee, roundMoney } from "./finance.js";
import {
  appendPassEvent,
  appendPassOrder,
  getEntitlementByRedeemKey,
  getPassIntent,
  getPassLedgerByPurchase,
  getPassRedeem,
  latestEntitlement,
  listPassLedger,
  listPassOrders,
  listUnsettledPassIntents,
  oldestPaidUnredeemed,
  saveEntitlement,
  savePassIntent,
  savePassLedger,
  savePassRedeem,
} from "./pass-store.js";
import { meterUserPass } from "./pass-meter.js";

function passLedgerId(userId, idempotencyKey) {
  const raw = `pass_${userId}_${idempotencyKey}`;
  if (raw.length <= 80) return raw;
  return `pass_${createHash("sha256").update(raw).digest("hex").slice(0, 40)}`;
}

function passFinanceKey(userId, idempotencyKey) {
  return `pass:${userId}:${idempotencyKey}`;
}

function snapshotRemaining(access, at) {
  return {
    at,
    total: access?.total ?? null,
    used: access?.used ?? null,
    remaining: access?.remaining ?? null,
    quota_unit: access?.quota_unit || null,
  };
}

const POLL_MIN_MS = 15_000;
const locks = new Map();

async function withUserLock(userId, fn) {
  const prev = locks.get(userId) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  locks.set(
    userId,
    prev.then(() => gate)
  );
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export function disabledPassPayload() {
  return {
    ok: false,
    enabled: false,
    configured: false,
    error: "pass_not_configured",
    message: "通行證尚未開放。",
    env: "opcpay_pass_api_key",
    point_checkout_unchanged: true,
  };
}

function countOption(option) {
  if (!option || typeof option !== "object") return false;
  const mode = option.billing_mode || option.billingMode;
  const unit = option.quota_unit || option.quotaUnit;
  return mode === "QUANTITY" && unit === "COUNT" && Number(option.quota_amount) >= 1;
}

export function annotatePassProduct(product) {
  const options = Array.isArray(product?.charging_options)
    ? product.charging_options.filter(countOption).map((opt) => ({
        sku_id: opt.sku_id,
        plan_id: opt.plan_id || null,
        display_name: opt.display_name || opt.sku_id,
        billing_mode: opt.billing_mode,
        quota_unit: opt.quota_unit,
        quota_amount: Number(opt.quota_amount),
        price: opt.price,
        currency: opt.currency || "CNY",
        entitlement_rule: opt.entitlement_rule || null,
        duration_period: opt.duration_period || null,
        duration_hours: opt.duration_hours ?? opt.valid_hours ?? null,
        window_ms: windowMsFromOption(opt),
      }))
    : [];
  return {
    capability_status: product?.capability_status || null,
    product_name: product?.product_name || null,
    billing_mode: product?.billing_mode || null,
    quota_unit: product?.quota_unit || null,
    charging_options: options,
    reason_message: product?.reason_message || "",
  };
}

export function productSellable(product) {
  if (!product) return { ok: false, error: "pass_product_unavailable" };
  if (product.capability_status && product.capability_status !== "ENABLED") {
    return { ok: false, error: "pass_capability_not_enabled" };
  }
  if (product.billing_mode && product.billing_mode !== "QUANTITY") {
    return { ok: false, error: "pass_billing_mode_mismatch" };
  }
  if (product.quota_unit && product.quota_unit !== "COUNT") {
    return { ok: false, error: "pass_quota_unit_mismatch" };
  }
  return { ok: true };
}

function capabilityOn(caps, name) {
  return caps?.capabilities?.[name] === true;
}

export function evaluatePassGate(entitlement, nowMs = Date.now()) {
  const config = passPublicConfig();
  if (!entitlement) {
    return {
      pass_access: false,
      window_open: false,
      within_cap: false,
      reason: "no_pass",
      status: "none",
      covers_api_request: false,
      group_ratio_override: null,
      billing: config.billing,
      usage_cap_requests: config.usage_cap_requests,
      usage_used: 0,
    };
  }
  const until = Date.parse(entitlement.validUntil || "");
  const windowOpen = Number.isFinite(until) && nowMs < until;
  const cap = Number(entitlement.usageCap);
  const used = Number(entitlement.usageUsed || 0);
  const capOk = Number.isFinite(cap) && cap >= 1;
  const withinCap = capOk && used < cap;
  let reason = "ok";
  let status = "active";
  if (!windowOpen) {
    reason = "expired";
    status = "expired";
  } else if (!withinCap) {
    reason = "usage_cap";
    status = "capped";
  }
  return {
    pass_access: windowOpen && withinCap,
    window_open: windowOpen,
    within_cap: withinCap,
    reason,
    status,
    valid_from: entitlement.validFrom || null,
    valid_until: entitlement.validUntil || null,
    usage_cap_requests: capOk ? cap : PASS_USAGE_CAP_DEFAULT,
    usage_used: used,
    usage_remaining: capOk ? Math.max(0, cap - used) : 0,
    sku_id: entitlement.skuId || null,
    covers_api_request: false,
    group_ratio_override: null,
    billing: config.billing,
  };
}

function publicEntitlement(userId, nowMs = Date.now()) {
  const entitlement = latestEntitlement(userId);
  const gate = evaluatePassGate(entitlement, nowMs);
  return {
    entitlement: entitlement
      ? {
          id: entitlement.id,
          status: gate.status,
          valid_from: entitlement.validFrom,
          valid_until: entitlement.validUntil,
          usage_cap_requests: entitlement.usageCap,
          usage_used: entitlement.usageUsed || 0,
          usage_cap_source: entitlement.usageCapSource || null,
          sku_id: entitlement.skuId || null,
          display_name: entitlement.displayName || null,
        }
      : null,
    gate,
  };
}

function consumeConfirmed(consumption) {
  return (
    consumption?.status === "SUCCEEDED" &&
    consumption?.confirmed === true &&
    Number(consumption?.consumed) === 1 &&
    (consumption?.quota_unit == null || consumption.quota_unit === "COUNT")
  );
}

export function createPassService({
  client,
  now = () => Date.now(),
  readUsage,
} = {}) {
  async function requireClient() {
    if (!passConfigured() || !client) {
      const err = new Error("pass_not_configured");
      err.status = 503;
      err.body = disabledPassPayload();
      throw err;
    }
    return client;
  }

  async function readCapabilities() {
    const pay = await requireClient();
    return pay.capabilities();
  }

  async function readProduct() {
    const pay = await requireClient();
    const [caps, product] = await Promise.all([pay.capabilities(), pay.product()]);
    const annotated = annotatePassProduct(product);
    const sellable = productSellable(annotated);
    return {
      ok: true,
      enabled: true,
      configured: true,
      capabilities: {
        purchase_entry: capabilityOn(caps, "purchase_entry"),
        entitlement_query: capabilityOn(caps, "entitlement_query"),
        consumption: capabilityOn(caps, "consumption"),
        transaction_query: capabilityOn(caps, "transaction_query"),
        refund: capabilityOn(caps, "refund"),
        consumption_reversal: capabilityOn(caps, "consumption_reversal"),
      },
      product: annotated,
      sellable: sellable.ok,
      sellable_error: sellable.ok ? null : sellable.error,
      poll_min_ms: POLL_MIN_MS,
      page_return_is_not_paid: true,
      ...passPublicConfig(),
    };
  }

  async function recoverUserUnlocked(userId) {
    const pending = listUnsettledPassIntents(userId, {
      maxAgeMs: 24 * 60 * 60 * 1000,
    });
    for (const intent of pending) {
      try {
        await queryUnlocked({
          userId,
          idempotencyKey: intent.idempotencyKey,
          force: true,
        });
      } catch {
        /* keep the intent unsettled; recovery retries */
      }
    }
  }

  async function accessFor(userId) {
    await withUserLock(userId, () => recoverUserUnlocked(userId));
    await meterUserPass(userId, { readUsage });
    const pay = await requireClient();
    const caps = await pay.capabilities();
    if (!capabilityOn(caps, "entitlement_query")) {
      const err = new Error("capability_closed");
      err.status = 409;
      err.body = {
        error: "capability_closed",
        capability: "entitlement_query",
        message: "次數權益查詢尚未開放。",
      };
      throw err;
    }
    const access = await pay.access(userId, 1);
    return {
      ok: true,
      user_id: userId,
      remaining: Number(access?.remaining || 0),
      total: access?.total ?? null,
      used: access?.used ?? null,
      quota_unit: access?.quota_unit || null,
      decision: access?.decision || null,
      access_granted: access?.access_granted === true,
      requires_consumption: access?.requires_consumption !== false,
      purchase_required:
        access?.decision === "PURCHASE_REQUIRED" || Number(access?.remaining || 0) < 1,
      page_return_is_not_paid: true,
      ...publicEntitlement(userId, now()),
    };
  }

  async function purchase({ userId, skuId, idempotencyKey, callbackURL }) {
    return withUserLock(userId, async () => {
      const pay = await requireClient();
      const caps = await pay.capabilities();
      if (!capabilityOn(caps, "purchase_entry")) {
        const err = new Error("capability_closed");
        err.status = 409;
        err.body = {
          error: "capability_closed",
          capability: "purchase_entry",
          message: "通行證購買入口尚未開放。",
        };
        throw err;
      }
      const product = annotatePassProduct(await pay.product());
      const sellable = productSellable(product);
      if (!sellable.ok) {
        const err = new Error(sellable.error);
        err.status = 409;
        err.body = { error: sellable.error, message: "通行證套餐目前不可購買。" };
        throw err;
      }
      const option = product.charging_options.find((row) => row.sku_id === skuId);
      if (!option) {
        const err = new Error("unknown_sku");
        err.status = 400;
        err.body = { error: "unknown_sku", message: "sku_id 不在即時套餐內。" };
        throw err;
      }

      const existing = getPassIntent(userId, idempotencyKey);
      if (existing?.paid) {
        return {
          status: "ALREADY_PAID",
          idempotency_key: idempotencyKey,
          page_return_is_not_paid: true,
          message: "此購買編號已確認付款。",
        };
      }

      const createdAt = existing?.createdAt || new Date(now()).toISOString();
      const ledgerId = passLedgerId(userId, idempotencyKey);
      if (!getPassLedgerByPurchase(userId, idempotencyKey)) {
        savePassLedger({
          id: ledgerId,
          userId,
          purchaseKey: idempotencyKey,
          skuId,
          displayName: option.display_name,
          quotaAmount: option.quota_amount,
          grossCny: option.price != null ? Number(option.price) : null,
          chargingOption: option,
          durationHours: option.duration_hours ?? null,
          durationPeriod: option.duration_period || null,
          windowMs: option.window_ms || windowMsFromOption(option),
          status: "intent",
          createdAt,
          paidAt: null,
          redeemedAt: null,
          product: "pass",
          project: "count",
        });
        appendPassEvent({
          passId: ledgerId,
          userId,
          kind: "purchase_intent",
          purchaseKey: idempotencyKey,
          skuId,
        });
      }
      savePassIntent({
        userId,
        idempotencyKey,
        skuId,
        quotaAmount: option.quota_amount,
        gross: option.price != null ? Number(option.price) : null,
        displayName: option.display_name,
        chargingOption: option,
        windowMs: option.window_ms || windowMsFromOption(option),
        callbackURL,
        createdAt,
        status: "INTENT",
        paid: false,
      });

      const purchase = await pay.purchase({
        userId,
        idempotencyKey,
        skuId,
        callbackURL,
      });

      savePassIntent({
        userId,
        idempotencyKey,
        skuId,
        quotaAmount: option.quota_amount,
        gross: option.price != null ? Number(option.price) : null,
        displayName: option.display_name,
        chargingOption: option,
        windowMs: option.window_ms || windowMsFromOption(option),
        callbackURL,
        purchaseStatus: purchase.status,
        purchaseUrl: purchase.purchase_url || null,
        purchaseQrCode: purchase.purchase_qr_code || null,
        createdAt,
        status: purchase.status || "READY",
        paid: false,
      });

      return {
        ...purchase,
        idempotency_key: idempotencyKey,
        user_id: userId,
        sku_id: skuId,
        quota_amount: option.quota_amount,
        gross_cny: option.price != null ? Number(option.price) : null,
        poll_min_ms: POLL_MIN_MS,
        page_return_is_not_paid: true,
      };
    });
  }

  async function recordPaidSale(pay, intent, transaction, checkedAt) {
    const userId = intent.userId;
    const idempotencyKey = intent.idempotencyKey;
    const ledgerId = passLedgerId(userId, idempotencyKey);
    const existing = getPassLedgerByPurchase(userId, idempotencyKey);
    if (existing?.paidAt) return existing;
    let remainingSnap = null;
    try {
      remainingSnap = snapshotRemaining(await pay.access(userId, 1), checkedAt);
    } catch {
      remainingSnap = null;
    }
    const gross = intent.gross != null ? Number(intent.gross) : 0;
    const fee = opcpayFee(gross);
    const financeKey = passFinanceKey(userId, idempotencyKey);
    appendPassOrder({
      id: ledgerId.slice(0, 64),
      userId,
      idempotencyKey,
      skuId: intent.skuId,
      displayName: intent.displayName || null,
      quotaAmount: intent.quotaAmount ?? null,
      grossCny: intent.gross ?? null,
      status: "paid",
      rail: "opcpay_pass",
      createdAt: intent.createdAt,
      paidAt: checkedAt,
      deep: 0,
    });
    // Finance sale row. deep=0 so paidCumulativeDeep and invite bonuses stay unchanged.
    // Do not call settlePaid. Key is per user so two buyers can reuse a client key.
    appendOrder({
      id: `ord_${ledgerId}`.slice(0, 64),
      createdAt: checkedAt,
      product: "pass",
      packId: intent.skuId || "pass",
      packLabel: intent.displayName || "通行證",
      deep: 0,
      gross: roundMoney(gross),
      fee,
      net: roundMoney(gross - fee),
      usdLedger: 0,
      feeRate: 0.01,
      currency: "CNY",
      rail: "opcpay",
      status: "paid",
      note: "通行證次數包；不入帳 Deep",
      userId,
      idempotencyKey: financeKey,
      purchaseKey: idempotencyKey,
      tradeNo: transaction?.trade_no || null,
      skuId: intent.skuId || null,
    });
    const saved = savePassLedger({
      id: ledgerId,
      userId,
      purchaseKey: idempotencyKey,
      skuId: intent.skuId,
      displayName: intent.displayName || null,
      quotaAmount: intent.quotaAmount ?? null,
      grossCny: intent.gross ?? null,
      feeCny: fee,
      netCny: roundMoney(gross - fee),
      chargingOption: intent.chargingOption || existing?.chargingOption || null,
      windowMs: intent.windowMs || existing?.windowMs || windowMsFromOption(intent.chargingOption),
      status: "paid_unredeemed",
      paidAt: checkedAt,
      tradeNo: transaction?.trade_no || null,
      checkedAt: transaction?.checked_at || null,
      remainingAtPay: remainingSnap,
      product: "pass",
    });
    if (!existing?.paidAt) {
      appendPassEvent({
        passId: ledgerId,
        userId,
        kind: "paid",
        purchaseKey: idempotencyKey,
        tradeNo: transaction?.trade_no || null,
      });
    }
    return saved;
  }

  async function queryUnlocked({ userId, idempotencyKey, force = false }) {
    const pay = await requireClient();
    const caps = await pay.capabilities();
    if (!capabilityOn(caps, "transaction_query")) {
      const err = new Error("capability_closed");
      err.status = 409;
      err.body = {
        error: "capability_closed",
        capability: "transaction_query",
        message: "訂單支付狀態查詢尚未開放，不能確認付款。",
      };
      throw err;
    }
    const intent = getPassIntent(userId, idempotencyKey);
    if (!intent) {
      const err = new Error("unknown_purchase");
      err.status = 404;
      err.body = { error: "unknown_purchase" };
      throw err;
    }
    const ledger = getPassLedgerByPurchase(userId, idempotencyKey);
    const lastAt = intent.lastQueryAt ? Date.parse(intent.lastQueryAt) : 0;
    if (
      !force &&
      intent.lastTransaction &&
      Number.isFinite(lastAt) &&
      now() - lastAt < POLL_MIN_MS
    ) {
      if (intent.lastTransaction.status === "PAID" && !ledger?.paidAt) {
        await recordPaidSale(
          pay,
          intent,
          intent.lastTransaction,
          intent.lastQueryAt || new Date(now()).toISOString()
        );
        savePassIntent({ userId, idempotencyKey, paid: true, status: "PAID" });
      }
      return {
        ...intent.lastTransaction,
        user_id: userId,
        cached: true,
        poll_min_ms: POLL_MIN_MS,
        page_return_is_not_paid: true,
        unknown_is_not_unpaid: true,
        paid: Boolean(getPassLedgerByPurchase(userId, idempotencyKey)?.paidAt),
      };
    }

    const transaction = await pay.transactionQuery({
      user_id: userId,
      idempotency_key: idempotencyKey,
    });
    const paid = transaction?.status === "PAID";
    const checkedAt = new Date(now()).toISOString();
    // Persist the rail status, but do not mark paid until the sale rows exist.
    savePassIntent({
      userId,
      idempotencyKey,
      lastQueryAt: checkedAt,
      lastTransaction: transaction,
      status: transaction?.status || intent.status,
    });
    const ledgerId = passLedgerId(userId, idempotencyKey);
    if (
      (transaction?.status === "UNKNOWN" || transaction?.status === "PENDING") &&
      ledger?.lastPayStatus !== transaction.status
    ) {
      savePassLedger({ id: ledgerId, userId, lastPayStatus: transaction.status });
      appendPassEvent({
        passId: ledgerId,
        userId,
        kind: transaction.status === "UNKNOWN" ? "pay_unknown" : "pay_pending",
        purchaseKey: idempotencyKey,
        checkedAt: transaction.checked_at || null,
      });
    }
    if (paid) {
      await recordPaidSale(pay, { ...intent, userId, idempotencyKey }, transaction, checkedAt);
      savePassIntent({
        userId,
        idempotencyKey,
        paid: true,
        status: "PAID",
      });
    }
    return {
      ...transaction,
      user_id: userId,
      poll_min_ms: POLL_MIN_MS,
      page_return_is_not_paid: true,
      unknown_is_not_unpaid: true,
      paid: Boolean(getPassLedgerByPurchase(userId, idempotencyKey)?.paidAt),
      deep_credited: false,
    };
  }

  async function queryTransaction({ userId, idempotencyKey, force = false }) {
    return withUserLock(userId, () => queryUnlocked({ userId, idempotencyKey, force }));
  }

  async function snapshotExpiry(pay, userId) {
    const nowMs = now();
    const rows = listPassLedger().filter(
      (row) =>
        row.userId === userId &&
        row.redeemedAt &&
        row.validUntil &&
        nowMs >= Date.parse(row.validUntil) &&
        !row.remainingAtExpiry
    );
    for (const row of rows) {
      try {
        const access = await pay.access(userId, 1);
        savePassLedger({
          id: row.id,
          userId,
          status: "expired",
          remainingAtExpiry: snapshotRemaining(access, new Date(nowMs).toISOString()),
        });
      } catch {
        /* leave unset rather than copying a later balance */
      }
    }
  }

  async function deliverRedeem(userId, redeem) {
    const existing = getEntitlementByRedeemKey(userId, redeem.idempotencyKey);
    if (existing) return existing;
    const sale = oldestPaidUnredeemed(userId);
    if (!sale) {
      const err = new Error("payment_unconfirmed");
      err.status = 409;
      err.body = {
        error: "payment_unconfirmed",
        message: "尚未確認通行證付款，不能開始時效。",
        page_return_is_not_paid: true,
      };
      throw err;
    }
    const option = sale.chargingOption || redeem.chargingOption || null;
    const cap = resolveUsageCap(sale.skuId || null);
    const windowMs =
      Number(sale.windowMs) > 0
        ? Number(sale.windowMs)
        : windowMsFromOption(option);
    const validFrom = new Date(now()).toISOString();
    const validUntil = new Date(now() + windowMs).toISOString();
    const entitlement = saveEntitlement({
      id: `passent_${redeem.idempotencyKey}`.slice(0, 80),
      userId,
      redeemKey: redeem.idempotencyKey,
      passId: sale?.id || null,
      skuId: sale?.skuId || redeem.skuId || null,
      displayName: sale?.displayName || redeem.displayName || null,
      validFrom,
      validUntil,
      windowMs,
      usageCap: cap.cap,
      usageUsed: 0,
      usageCapSource: cap.source,
      createdAt: validFrom,
    });
    if (sale) {
      savePassLedger({
        id: sale.id,
        status: "active",
        redeemedAt: validFrom,
        consumeId: redeem.idempotencyKey,
        consumeStatus: "SUCCEEDED",
        consumeConfirmed: true,
        validFrom,
        validUntil,
        usageCap: cap.cap,
        usageUsed: 0,
        remainingAtRedeem: redeem.remainingAtRedeem || null,
      });
      appendPassEvent({
        passId: sale.id,
        userId,
        kind: "redeemed",
        consumeId: redeem.idempotencyKey,
        validFrom,
        validUntil,
      });
    }
    savePassRedeem({
      ...redeem,
      delivered: true,
      entitlementId: entitlement.id,
      status: "DELIVERED",
    });
    return entitlement;
  }

  async function redeem({ userId, idempotencyKey }) {
    return withUserLock(userId, async () => {
      const pay = await requireClient();
      const caps = await pay.capabilities();
      if (!capabilityOn(caps, "consumption") || !capabilityOn(caps, "entitlement_query")) {
        const err = new Error("capability_closed");
        err.status = 409;
        err.body = {
          error: "capability_closed",
          capability: !capabilityOn(caps, "consumption")
            ? "consumption"
            : "entitlement_query",
          message: "次數核銷尚未開放。",
        };
        throw err;
      }

      const prior = getPassRedeem(userId, idempotencyKey);
      if (prior?.delivered) {
        const entitlement = getEntitlementByRedeemKey(userId, idempotencyKey);
        return {
          ok: true,
          already: true,
          idempotency_key: idempotencyKey,
          entitlement,
          gate: evaluatePassGate(entitlement, now()),
        };
      }

      await recoverUserUnlocked(userId);
      await meterUserPass(userId, { readUsage });
      await snapshotExpiry(pay, userId);

      const active = latestEntitlement(userId);
      const activeGate = evaluatePassGate(active, now());
      if (activeGate.window_open && (!prior || prior.idempotencyKey !== idempotencyKey)) {
        const err = new Error("pass_already_active");
        err.status = 409;
        err.body = {
          error: "pass_already_active",
          message: "目前通行證仍在有效期內，請待時效結束後再兌換。",
          valid_until: active.validUntil,
        };
        throw err;
      }

      const sale = oldestPaidUnredeemed(userId);
      if (!sale && !prior) {
        const err = new Error("payment_unconfirmed");
        err.status = 409;
        err.body = {
          error: "payment_unconfirmed",
          message: "尚未確認通行證付款，不能兌換。頁面返回不代表已付款。",
          page_return_is_not_paid: true,
        };
        throw err;
      }

      const access = await pay.access(userId, 1);
      if (Number(access?.remaining || 0) < 1 && !prior) {
        const product = annotatePassProduct(await pay.product());
        const err = new Error("purchase_required");
        err.status = 402;
        err.body = {
          error: "purchase_required",
          message: "可用次數不足，請先購買通行證次數包。",
          remaining: Number(access?.remaining || 0),
          charging_options: product.charging_options,
          page_return_is_not_paid: true,
        };
        throw err;
      }

      const option = sale?.chargingOption || prior?.chargingOption || null;
      const windowMs =
        Number(sale?.windowMs) > 0
          ? Number(sale.windowMs)
          : windowMsFromOption(option);
      const redeemRow = savePassRedeem({
        userId,
        idempotencyKey,
        amount: 1,
        reason: prior?.reason || "cachedeep_pass_redeem",
        skuId: sale?.skuId || prior?.skuId || null,
        chargingOption: option,
        windowMs: prior?.windowMs || windowMs,
        createdAt: prior?.createdAt || new Date(now()).toISOString(),
        status: prior?.status || "CONSUME_INTENT",
        delivered: false,
      });

      let consumption = null;
      if (prior && prior.status !== "FAILED") {
        try {
          consumption = await pay.consumption(userId, idempotencyKey);
        } catch {
          consumption = null;
        }
      }
      if (!consumeConfirmed(consumption)) {
        consumption = await pay.consume({
          userId,
          idempotencyKey,
          amount: 1,
          reason: redeemRow.reason,
        });
      }

      savePassRedeem({
        userId,
        idempotencyKey,
        consumeStatus: consumption?.status || null,
        confirmed: consumption?.confirmed === true,
        consumed: consumption?.consumed ?? null,
        quotaUnit: consumption?.quota_unit || null,
        status: consumption?.status || "UNKNOWN",
      });

      if (consumption?.status === "FAILED") {
        appendPassEvent({
          userId,
          kind: "consume_failed",
          consumeId: idempotencyKey,
          reason: consumption.reason_code || null,
        });
        const err = new Error("consume_failed");
        err.status = 409;
        err.body = {
          error: "consume_failed",
          message: "次數核銷未成功，未開始通行證時效。",
          reason_code: consumption.reason_code || null,
        };
        throw err;
      }
      if (!consumeConfirmed(consumption)) {
        appendPassEvent({
          userId,
          kind: "consume_unconfirmed",
          consumeId: idempotencyKey,
          status: consumption?.status || "UNKNOWN",
        });
        const err = new Error("consume_unconfirmed");
        err.status = 409;
        err.body = {
          error: "consume_unconfirmed",
          message: "次數核銷尚未確認，請稍後以同一編號重試。",
          status: consumption?.status || "UNKNOWN",
          idempotency_key: idempotencyKey,
        };
        throw err;
      }

      let remainingAtRedeem = null;
      try {
        remainingAtRedeem = snapshotRemaining(
          await pay.access(userId, 1),
          new Date(now()).toISOString()
        );
      } catch {
        remainingAtRedeem = null;
      }
      const entitlement = await deliverRedeem(userId, {
        ...redeemRow,
        userId,
        idempotencyKey,
        remainingAtRedeem,
      });
      return {
        ok: true,
        already: false,
        idempotency_key: idempotencyKey,
        consumed: 1,
        entitlement,
        gate: evaluatePassGate(entitlement, now()),
        page_return_is_not_paid: true,
      };
    });
  }

  async function gate({ userId, record = false }) {
    return withUserLock(userId, async () => {
      await meterUserPass(userId, { readUsage });
      const pay = client;
      if (pay) await snapshotExpiry(pay, userId);
      const entitlement = latestEntitlement(userId);
      const verdict = evaluatePassGate(entitlement, now());
      if (!verdict.pass_access && (verdict.reason === "expired" || verdict.reason === "usage_cap")) {
        if (record && entitlement?.passId) {
          appendPassEvent({
            passId: entitlement.passId,
            userId,
            kind: verdict.reason === "expired" ? "refused_after_expiry" : "refused_usage_cap",
          });
        }
        return { ok: true, recorded: false, refused: true, gate: verdict };
      }
      if (record && verdict.pass_access && entitlement) {
        const next = saveEntitlement({
          ...entitlement,
          usageUsed: Number(entitlement.usageUsed || 0) + 1,
        });
        if (entitlement.passId) {
          savePassLedger({
            id: entitlement.passId,
            usageUsed: next.usageUsed,
          });
        }
        return { ok: true, recorded: true, gate: evaluatePassGate(next, now()) };
      }
      return { ok: true, recorded: false, gate: verdict };
    });
  }

  return {
    readCapabilities,
    readProduct,
    accessFor,
    purchase,
    queryTransaction,
    redeem,
    gate,
    pending(userId) {
      return listUnsettledPassIntents(userId, { maxAgeMs: 24 * 60 * 60 * 1000 });
    },
    orders(userId) {
      return listPassOrders(userId);
    },
    async entitlement(userId) {
      await meterUserPass(userId, { readUsage });
      if (client) await snapshotExpiry(client, userId);
      return publicEntitlement(userId, now());
    },
    recoverUser(userId) {
      return withUserLock(userId, () => recoverUserUnlocked(userId));
    },
    newKey(prefix) {
      return `${prefix}_${randomUUID().replace(/-/g, "")}`.slice(0, 64);
    },
  };
}
