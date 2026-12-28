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
  getPassLedger,
  getPassLedgerByPurchase,
  listEntitlements,
  listPassCards,
  updatePassCard,
  getPassRedeem,
  latestEntitlement,
  listPaidPassIntentsMissingSale,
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
import {
  offeredPlan,
  planById,
  planChannel,
  planForSku,
  readPassEngineConfig,
  windowMs as planWindowMs,
} from "./pass-engine-config.js";
import {
  CARD_CONSUME_PREFIX,
  applySaleRefund,
  cardConsumeAmount,
  cardConsumeKey,
  cardEntitlement,
  cardPlan,
  issuePassCards,
  markCardRefunded,
  nextCardStart,
  noteRefundAfterActivation,
  ownedPassCard,
  passPocket,
  publicPassCard,
  syncPassCards,
} from "./pass-cards.js";

function passError(status, error, message, extra = {}) {
  const err = new Error(error);
  err.status = status;
  err.body = { error, message, ...extra };
  return err;
}

function passLedgerId(userId, idempotencyKey) {
  const raw = `pass_${userId}_${idempotencyKey}`;
  if (raw.length <= 80) return raw;
  return `pass_${createHash("sha256").update(raw).digest("hex").slice(0, 40)}`;
}

function passFinanceKey(userId, idempotencyKey) {
  return `pass:${userId}:${idempotencyKey}`;
}

/** Stable finance/pass-order ids. Hash so a 64-char cut cannot merge two sales. */
function passHashedId(prefix, userId, idempotencyKey) {
  const digest = createHash("sha256")
    .update(`${prefix}\0${userId}\0${idempotencyKey}`)
    .digest("hex")
    .slice(0, 32);
  return `${prefix}_${digest}`;
}

function passSaleOrderId(userId, idempotencyKey) {
  return passHashedId("passord", userId, idempotencyKey);
}

function passFinanceOrderId(userId, idempotencyKey) {
  return passHashedId("ord_pass", userId, idempotencyKey);
}

/** Checkout start, not sidecar confirmation. Late confirmation must not look like a later purchase. */
function purchaseStartedAt(row) {
  const created = row?.createdAt ? Date.parse(row.createdAt) : NaN;
  if (Number.isFinite(created)) return created;
  const paid = row?.paidAt ? Date.parse(row.paidAt) : NaN;
  return paid;
}

function laterPassActivity(userId, validUntil) {
  const until = Date.parse(validUntil);
  if (!Number.isFinite(until)) return false;
  return listPassLedger().some((row) => {
    if (row.userId !== userId) return false;
    const redeemedAt = row.redeemedAt ? Date.parse(row.redeemedAt) : NaN;
    if (Number.isFinite(redeemedAt) && redeemedAt > until) return true;
    // An abandoned checkout writes a ledger row before payment. Only a paid
    // purchase that started after the window can change the leftover count.
    if (!row.paidAt) return false;
    const started = purchaseStartedAt(row);
    return Number.isFinite(started) && started > until;
  });
}

function paidPassIds(userId) {
  return listPassLedger()
    .filter((row) => row.userId === userId && row.paidAt)
    .map((row) => row.id);
}

function reconstructedExpiryRemaining(row) {
  const base = row.remainingAtRedeem?.remaining;
  if (base == null || !Number.isFinite(Number(base))) return null;
  const snapAt = Date.parse(row.remainingAtRedeem?.at || row.redeemedAt || "");
  const until = Date.parse(row.validUntil);
  const counted = Array.isArray(row.remainingAtRedeem?.countedPurchaseIds)
    ? new Set(row.remainingAtRedeem.countedPurchaseIds)
    : null;
  let extra = 0;
  for (const other of listPassLedger()) {
    if (other.userId !== row.userId || other.id === row.id || !other.paidAt) continue;
    const started = purchaseStartedAt(other);
    const confirmed = Date.parse(other.paidAt);
    if (!Number.isFinite(started) || !Number.isFinite(until)) continue;
    if (started > until) continue;
    // Prefer the paid-pack set taken with remainingAtRedeem. A checkout started
    // before redeem and confirmed afterwards is absent from that set, and a
    // pack already inside the snapshot is present even when timestamps match.
    if (counted) {
      if (!counted.has(other.id)) extra += Number(other.quotaAmount || 0);
      continue;
    }
    if (!Number.isFinite(confirmed) || !Number.isFinite(snapAt)) continue;
    if (confirmed > snapAt) extra += Number(other.quotaAmount || 0);
  }
  return {
    at: row.remainingAtRedeem.at || row.validUntil,
    total: row.remainingAtRedeem.total ?? null,
    used: row.remainingAtRedeem.used ?? null,
    remaining: Number(base) + extra,
    quota_unit: row.remainingAtRedeem.quota_unit || null,
    reconstructed: true,
  };
}

function noteOpenWindowRemaining(userId, access, nowMs) {
  const rows = listPassLedger().filter(
    (row) =>
      row.userId === userId &&
      row.redeemedAt &&
      row.validUntil &&
      nowMs >= Date.parse(row.redeemedAt) &&
      nowMs < Date.parse(row.validUntil) &&
      !row.remainingAtExpiry
  );
  const snap = snapshotRemaining(access, new Date(nowMs).toISOString());
  for (const row of rows) {
    // Ignore a balance read that started before this window opened.
    const observedAt = row.remainingObserved?.at ? Date.parse(row.remainingObserved.at) : NaN;
    if (Number.isFinite(observedAt) && observedAt >= Date.parse(row.redeemedAt) && observedAt > nowMs) {
      continue;
    }
    savePassLedger({
      id: row.id,
      userId,
      remainingObserved: snap,
    });
  }
}

function hasOpenPassCheckout(userId) {
  return listUnsettledPassIntents(userId, { maxAgeMs: 24 * 60 * 60 * 1000 }).length > 0;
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
        display_name: String(opt.display_name || "").trim() || opt.sku_id,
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
  const from = Date.parse(entitlement.validFrom || "");
  const queued = Boolean(entitlement.queued) && Number.isFinite(from) && nowMs < from;
  const windowOpen = !queued && Number.isFinite(until) && nowMs < until;
  const cap = Number(entitlement.usageCap);
  const used = Number(entitlement.usageUsed || 0);
  const capOk = Number.isFinite(cap) && cap >= 1;
  const withinCap = capOk && used < cap;
  let reason = "ok";
  let status = "active";
  if (queued) {
    reason = "queued";
    status = "queued";
  } else if (!windowOpen) {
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
    covers_api_request: windowOpen && withinCap,
    group_ratio_override: null,
    billing: config.billing,
  };
}

function publicEntitlement(userId, nowMs = Date.now()) {
  const entitlement = latestEntitlement(userId, nowMs);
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

function consumeConfirmed(consumption, amount) {
  return (
    consumption?.status === "SUCCEEDED" &&
    consumption?.confirmed === true &&
    Number(consumption?.consumed) === amount &&
    (consumption?.quota_unit == null || consumption.quota_unit === "COUNT")
  );
}

/** Live OPCPay options that are mapped to a published plan. Names and prices stay live. */
export function offeredPassOptions(product, config = readPassEngineConfig()) {
  return (product?.charging_options || []).flatMap((opt) => {
    const plan = offeredPlan(config, opt.sku_id);
    if (!plan || !(Number(opt.price) > 0)) return [];
    return [
      {
        ...opt,
        plan_id: plan.id,
        kind: plan.kind,
        window: plan.window,
        window_ms: planWindowMs(plan.window) || opt.window_ms,
        channel: planChannel(plan),
        cards: 1,
      },
    ];
  });
}

/** The count fixed for this consume key, so a retry repeats the same amount. */
function pendingAmount(card) {
  const saved = Number(getPassRedeem(card.userId, card.consumeKey)?.amount);
  return Number.isInteger(saved) && saved >= 1 ? saved : cardConsumeAmount(card);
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
    annotated.charging_options = offeredPassOptions(annotated);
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

  async function readPlans() {
    const pay = await requireClient();
    const product = annotatePassProduct(await pay.product());
    if (!productSellable(product).ok) return [];
    return offeredPassOptions(product).map((opt) => ({
      id: opt.plan_id,
      name: opt.display_name,
      kind: opt.kind,
      price_cny: Number(opt.price),
      window: opt.window,
      channel: opt.channel,
      sku_id: opt.sku_id,
    }));
  }

  async function recoverUserUnlocked(userId) {
    const missing = listPaidPassIntentsMissingSale(userId);
    const pending = listUnsettledPassIntents(userId, {
      maxAgeMs: 24 * 60 * 60 * 1000,
    });
    const seen = new Set();
    for (const intent of [...missing, ...pending]) {
      if (seen.has(intent.idempotencyKey)) continue;
      seen.add(intent.idempotencyKey);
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
    await meterUserPass(userId, { readUsage, nowMs: now() });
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
    return withUserLock(userId, async () => {
      await recoverUserUnlocked(userId);
      const access = await pay.access(userId, 1);
      noteOpenWindowRemaining(userId, access, now());
      await snapshotExpiry(pay, userId);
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
    });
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
      const boundLedger = getPassLedgerByPurchase(userId, idempotencyKey);
      const boundSku = existing?.skuId || boundLedger?.skuId || null;
      if (boundSku && boundSku !== skuId) {
        const err = new Error("sku_mismatch");
        err.status = 409;
        err.body = {
          error: "sku_mismatch",
          message: "此購買編號已綁定建立付款時的套餐，不能改用其他 sku。",
          sku_id: boundSku,
          requested_sku_id: skuId,
        };
        throw err;
      }

      const plan = offeredPlan(readPassEngineConfig(), skuId);
      if (!existing && !boundLedger && (!plan || !(Number(option.price) > 0))) {
        throw passError(409, "plan_not_offered", "此通行證方案目前不可購買。");
      }

      const createdAt = existing?.createdAt || new Date(now()).toISOString();
      const ledgerId = passLedgerId(userId, idempotencyKey);
      const chargeSku = boundSku || skuId;
      const chargeOption =
        (existing?.skuId === chargeSku && existing.chargingOption) ||
        (boundLedger?.skuId === chargeSku && boundLedger.chargingOption) ||
        option;
      if (!boundLedger) {
        savePassLedger({
          id: ledgerId,
          userId,
          purchaseKey: idempotencyKey,
          skuId: chargeSku,
          planId: plan?.id || null,
          displayName: chargeOption.display_name,
          quotaAmount: chargeOption.quota_amount,
          grossCny: chargeOption.price != null ? Number(chargeOption.price) : null,
          chargingOption: chargeOption,
          durationHours: chargeOption.duration_hours ?? null,
          durationPeriod: chargeOption.duration_period || null,
          windowMs: chargeOption.window_ms || windowMsFromOption(chargeOption),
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
          skuId: chargeSku,
        });
      }
      if (!existing?.skuId) {
        savePassIntent({
          userId,
          idempotencyKey,
          skuId: chargeSku,
          quotaAmount: chargeOption.quota_amount,
          gross: chargeOption.price != null ? Number(chargeOption.price) : null,
          displayName: chargeOption.display_name,
          chargingOption: chargeOption,
          windowMs: chargeOption.window_ms || windowMsFromOption(chargeOption),
          callbackURL,
          createdAt,
          status: "INTENT",
          paid: false,
        });
      }

      const purchase = await pay.purchase({
        userId,
        idempotencyKey,
        skuId: chargeSku,
        callbackURL,
      });

      savePassIntent({
        userId,
        idempotencyKey,
        skuId: chargeSku,
        quotaAmount: existing?.quotaAmount ?? chargeOption.quota_amount,
        gross:
          existing?.gross != null
            ? existing.gross
            : chargeOption.price != null
              ? Number(chargeOption.price)
              : null,
        displayName: existing?.displayName || chargeOption.display_name,
        chargingOption: existing?.chargingOption || chargeOption,
        windowMs:
          existing?.windowMs || chargeOption.window_ms || windowMsFromOption(chargeOption),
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
        sku_id: chargeSku,
        quota_amount: existing?.quotaAmount ?? chargeOption.quota_amount,
        gross_cny:
          existing?.gross != null
            ? Number(existing.gross)
            : chargeOption.price != null
              ? Number(chargeOption.price)
              : null,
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
    if (existing?.paidAt) {
      issuePassCards(existing);
      return existing;
    }
    let remainingSnap = null;
    try {
      remainingSnap = snapshotRemaining(await pay.access(userId, 1), checkedAt);
    } catch {
      remainingSnap = null;
    }
    const skuId = existing?.skuId || intent.skuId;
    const displayName = existing?.displayName || intent.displayName || null;
    const quotaAmount = existing?.quotaAmount ?? intent.quotaAmount ?? null;
    const chargingOption = existing?.chargingOption || intent.chargingOption || null;
    const windowMs =
      existing?.windowMs || intent.windowMs || windowMsFromOption(chargingOption);
    const gross =
      existing?.grossCny != null
        ? Number(existing.grossCny)
        : intent.gross != null
          ? Number(intent.gross)
          : 0;
    const fee = opcpayFee(gross);
    const financeKey = passFinanceKey(userId, idempotencyKey);
    appendPassOrder({
      id: passSaleOrderId(userId, idempotencyKey),
      userId,
      idempotencyKey,
      skuId,
      displayName,
      quotaAmount,
      grossCny: existing?.grossCny ?? intent.gross ?? null,
      status: "paid",
      rail: "opcpay_pass",
      createdAt: intent.createdAt,
      paidAt: checkedAt,
      deep: 0,
    });
    // Finance sale row. deep=0 so paidCumulativeDeep and invite bonuses stay unchanged.
    // Do not call settlePaid. Key is per user so two buyers can reuse a client key.
    appendOrder({
      id: passFinanceOrderId(userId, idempotencyKey),
      createdAt: checkedAt,
      product: "pass",
      packId: skuId || "pass",
      packLabel: displayName || "通行證",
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
      skuId: skuId || null,
    });
    const saved = savePassLedger({
      id: ledgerId,
      userId,
      purchaseKey: idempotencyKey,
      skuId,
      displayName,
      quotaAmount,
      grossCny: existing?.grossCny ?? intent.gross ?? null,
      feeCny: fee,
      netCny: roundMoney(gross - fee),
      chargingOption,
      windowMs,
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
    issuePassCards(saved);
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
    if (transaction?.status === "REFUNDED" && ledger?.paidAt) {
      applySaleRefund(ledger, checkedAt);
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
    // An unpaid checkout can already be paid at OPCPay. Do not freeze a remainder
    // until those intents are confirmed or age out of recovery.
    if (hasOpenPassCheckout(userId)) return;
    for (const row of rows) {
      try {
        let remainingAtExpiry = reconstructedExpiryRemaining(row);
        if (!laterPassActivity(userId, row.validUntil)) {
          const access = await pay.access(userId, 1);
          // Re-check after the await. A purchase that landed meanwhile must not
          // be stored as the expired window's leftover count.
          if (laterPassActivity(userId, row.validUntil) || hasOpenPassCheckout(userId)) {
            if (!remainingAtExpiry) continue;
          } else {
            remainingAtExpiry = snapshotRemaining(access, new Date(nowMs).toISOString());
          }
        } else if (!remainingAtExpiry) {
          continue;
        }
        savePassLedger({
          id: row.id,
          userId,
          status: "expired",
          remainingAtExpiry,
        });
      } catch {
        const fallback = reconstructedExpiryRemaining(row);
        if (!fallback) continue;
        savePassLedger({
          id: row.id,
          userId,
          status: "expired",
          remainingAtExpiry: fallback,
        });
      }
    }
  }

  async function deliverRedeem(userId, redeem) {
    const existing = getEntitlementByRedeemKey(userId, redeem.idempotencyKey);
    if (existing) return existing;
    syncPassCards(userId);
    const sale = (redeem.passId && getPassLedger(redeem.passId)) || oldestPaidUnredeemed(userId);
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
    const engine = readPassEngineConfig();
    const mappedPlan = planById(engine, sale.planId) || planForSku(engine, sale.skuId || null);
    const windowMs =
      mappedPlan && planWindowMs(mappedPlan.window)
        ? planWindowMs(mappedPlan.window)
        : Number(sale.windowMs) > 0
          ? Number(sale.windowMs)
          : windowMsFromOption(option);
    const card = listPassCards(userId).find((row) => row.passId === sale.id && row.state === "unused");
    const startMs = nextCardStart(userId, now());
    const validFrom = new Date(startMs).toISOString();
    const validUntil = new Date(startMs + windowMs).toISOString();
    const entitlement = saveEntitlement({
      id: `passent_${redeem.idempotencyKey}`.slice(0, 80),
      userId,
      redeemKey: redeem.idempotencyKey,
      cardId: card?.id || null,
      queued: startMs > now(),
      passId: sale?.id || null,
      skuId: sale?.skuId || redeem.skuId || null,
      planId: mappedPlan?.id || null,
      displayName: sale?.displayName || redeem.displayName || null,
      validFrom,
      validUntil,
      windowMs,
      usageCap: cap.cap,
      usageUsed: 0,
      usageCapSource: cap.source,
      createdAt: new Date(now()).toISOString(),
    });
    if (card) {
      updatePassCard(card.id, {
        state: "activated",
        entitlementId: entitlement.id,
        consumeKey: redeem.idempotencyKey,
        activatedAt: entitlement.createdAt,
      });
    }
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
    if (String(idempotencyKey || "").startsWith(CARD_CONSUME_PREFIX)) {
      throw passError(400, "idempotency_key_reserved", "此編號不能用於兌換。");
    }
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
      await meterUserPass(userId, { readUsage, nowMs: now() });
      await snapshotExpiry(pay, userId);
      syncPassCards(userId);

      const active = latestEntitlement(userId, now());
      const activeGate = evaluatePassGate(active, now());
      const scheduled = activeGate.window_open || nextCardStart(userId, now()) > now();
      if (scheduled && (!prior || prior.idempotencyKey !== idempotencyKey)) {
        const err = new Error("pass_already_active");
        err.status = 409;
        err.body = {
          error: "pass_already_active",
          message: "目前通行證仍在有效期內，請待時效結束後再兌換。",
          valid_until: active?.validUntil || new Date(nextCardStart(userId, now())).toISOString(),
        };
        throw err;
      }

      const sale = (prior?.passId && getPassLedger(prior.passId)) || oldestPaidUnredeemed(userId);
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

      const saleCard = sale
        ? listPassCards(userId).find((row) => row.passId === sale.id && row.state === "unused")
        : null;
      const amount = prior?.amount
        ? Number(prior.amount)
        : saleCard
          ? cardConsumeAmount(saleCard)
          : Math.max(1, Math.floor(Number(sale?.quotaAmount) || 1));
      const access = await pay.access(userId, amount);
      if (Number(access?.remaining || 0) < amount && !prior) {
        const product = annotatePassProduct(await pay.product());
        const err = new Error("purchase_required");
        err.status = 402;
        err.body = {
          error: "purchase_required",
          message: "可用次數不足，請先購買通行證次數包。",
          remaining: Number(access?.remaining || 0),
          charging_options: offeredPassOptions(product),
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
        amount,
        passId: prior?.passId || sale?.id || null,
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
      if (!consumeConfirmed(consumption, amount)) {
        consumption = await pay.consume({
          userId,
          idempotencyKey,
          amount,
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
      if (!consumeConfirmed(consumption, amount)) {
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
        const access = await pay.access(userId, 1);
        remainingAtRedeem = snapshotRemaining(access, new Date(now()).toISOString());
        if (remainingAtRedeem) remainingAtRedeem.countedPurchaseIds = paidPassIds(userId);
        noteOpenWindowRemaining(userId, access, now());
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
        consumed: amount,
        entitlement,
        gate: evaluatePassGate(entitlement, now()),
        page_return_is_not_paid: true,
      };
    });
  }

  function deliverCard(userId, card, consumeKey, remainingAtRedeem) {
    const already = cardEntitlement(card, listEntitlements(userId));
    if (already) return already;
    const sale = getPassLedger(card.passId);
    const { plan, windowMs, kind } = cardPlan(card);
    const cap = resolveUsageCap(card.skuId || null);
    const nowMs = now();
    const startMs = nextCardStart(userId, nowMs);
    const queued = startMs > nowMs;
    const activatedAt = new Date(nowMs).toISOString();
    const validFrom = new Date(startMs).toISOString();
    const validUntil = new Date(startMs + windowMs).toISOString();
    const entitlement = saveEntitlement({
      id: `passent_${consumeKey}`.slice(0, 80),
      userId,
      redeemKey: consumeKey,
      cardId: card.id,
      kind,
      queued,
      passId: card.passId,
      skuId: card.skuId || null,
      planId: plan?.id || null,
      displayName: card.displayName || plan?.name || null,
      validFrom,
      validUntil,
      windowMs,
      usageCap: cap.cap,
      usageUsed: 0,
      usageCapSource: cap.source,
      createdAt: activatedAt,
    });
    updatePassCard(card.id, {
      state: "activated",
      entitlementId: entitlement.id,
      consumeKey,
      activatedAt,
      planId: plan?.id || card.planId || null,
      kind,
      windowMs,
    });
    if (sale && !sale.redeemedAt) {
      savePassLedger({
        id: sale.id,
        userId,
        status: "active",
        redeemedAt: activatedAt,
        consumeId: consumeKey,
        consumeStatus: "SUCCEEDED",
        consumeConfirmed: true,
        validFrom,
        validUntil,
        usageCap: cap.cap,
        usageUsed: 0,
        remainingAtRedeem: remainingAtRedeem || null,
      });
    }
    appendPassEvent({
      passId: card.passId,
      userId,
      kind: queued ? "card_queued" : "card_activated",
      cardId: card.id,
      consumeId: consumeKey,
      validFrom,
      validUntil,
    });
    savePassRedeem({
      userId,
      idempotencyKey: consumeKey,
      delivered: true,
      entitlementId: entitlement.id,
      status: "DELIVERED",
    });
    const latest = ownedPassCard(userId, card.id);
    if (latest?.refundSeenAt) noteRefundAfterActivation(latest, activatedAt);
    return entitlement;
  }

  async function saleRefunded(pay, caps, userId, sale) {
    if (!capabilityOn(caps, "transaction_query") || !sale.purchaseKey) return false;
    let transaction;
    try {
      transaction = await pay.transactionQuery({
        user_id: userId,
        idempotency_key: sale.purchaseKey,
      });
    } catch {
      throw passError(503, "payment_check_failed", "暫時無法確認付款狀態，請稍後再試。");
    }
    if (transaction?.status !== "REFUNDED") return false;
    applySaleRefund(sale, new Date(now()).toISOString());
    return true;
  }

  /**
   * Settle a pending activation whose purchase was refunded. Never consumes again.
   * Only an explicit FAILED voids the card; any unconfirmed outcome stays pending.
   */
  async function settleRefundedPending(pay, card) {
    let consumption = null;
    try {
      consumption = await pay.consumption(card.userId, card.consumeKey);
    } catch {
      consumption = null;
    }
    if (consumeConfirmed(consumption, pendingAmount(card))) {
      return { entitlement: deliverCard(card.userId, card, card.consumeKey, null) };
    }
    if (consumption?.status !== "FAILED") return { pending: true };
    markCardRefunded(card, {
      at: new Date(now()).toISOString(),
      actor: "opcpay",
      reason: "transaction_refunded",
    });
    savePassRedeem({ userId: card.userId, idempotencyKey: card.consumeKey, status: "REFUNDED" });
    return { refunded: true };
  }

  function cardResult(userId, cardId, entitlement, already) {
    const nowMs = now();
    const card = ownedPassCard(userId, cardId);
    return {
      ok: true,
      already,
      consumed: already ? 0 : pendingAmount(card),
      card: publicPassCard(card, entitlement, nowMs),
      queued: Boolean(entitlement?.queued) && Date.parse(entitlement.validFrom) > nowMs,
      gate: evaluatePassGate(latestEntitlement(userId, nowMs), nowMs),
      pocket: passPocket(userId, nowMs),
    };
  }

  async function finishPendingCards(pay, userId) {
    for (const card of listPassCards(userId)) {
      if (card.state !== "activating" || !card.consumeKey) continue;
      try {
        if (card.refundSeenAt) {
          await settleRefundedPending(pay, card);
          continue;
        }
        const consumption = await pay.consumption(userId, card.consumeKey);
        if (consumeConfirmed(consumption, pendingAmount(card))) deliverCard(userId, card, card.consumeKey, null);
      } catch {
        /* the customer can retry the same card */
      }
    }
  }

  async function pocket(userId) {
    const pay = await requireClient();
    return withUserLock(userId, async () => {
      await recoverUserUnlocked(userId);
      syncPassCards(userId);
      await finishPendingCards(pay, userId);
      return passPocket(userId, now());
    });
  }

  async function activateCard({ userId, cardId }) {
    return withUserLock(userId, async () => {
      const pay = await requireClient();
      syncPassCards(userId);
      let card = ownedPassCard(userId, cardId);
      if (!card) throw passError(404, "card_not_found", "卡包內找不到此卡。");
      const done = cardEntitlement(card);
      if (done || card.state === "activated") return cardResult(userId, card.id, done, true);
      if (card.state === "refunded") throw passError(409, "card_refunded", "此卡已退款，不能啟用。");

      const sale = getPassLedger(card.passId);
      if (!sale?.paidAt || sale.userId !== userId) {
        throw passError(409, "payment_unconfirmed", "尚未確認付款，不能啟用。");
      }
      const caps = await pay.capabilities();
      if (!capabilityOn(caps, "consumption") || !capabilityOn(caps, "entitlement_query")) {
        throw passError(409, "capability_closed", "卡片啟用尚未開放。", {
          capability: !capabilityOn(caps, "consumption") ? "consumption" : "entitlement_query",
        });
      }

      const retry = card.state === "activating" && Boolean(card.consumeKey);
      if (retry && (card.refundSeenAt || (await saleRefunded(pay, caps, userId, sale)))) {
        const settled = await settleRefundedPending(pay, ownedPassCard(userId, card.id));
        if (settled.entitlement) return cardResult(userId, card.id, settled.entitlement, false);
        if (settled.refunded) throw passError(409, "card_refunded", "此卡已退款，不能啟用。");
        throw passError(409, "consume_unconfirmed", "啟用尚未確認，請稍後再按一次啟用。");
      }
      const amount = retry ? pendingAmount(card) : cardConsumeAmount(card);
      if (!retry) {
        if (await saleRefunded(pay, caps, userId, sale)) {
          throw passError(409, "card_refunded", "此卡已退款，不能啟用。");
        }
        const access = await pay.access(userId, amount);
        if (Number(access?.remaining || 0) < amount) {
          throw passError(402, "purchase_required", "可用卡片不足，請先購買。", {
            remaining: Number(access?.remaining || 0),
          });
        }
      }

      const consumeKey = retry ? card.consumeKey : cardConsumeKey(card);
      card = updatePassCard(card.id, { state: "activating", consumeKey });
      savePassRedeem({
        userId,
        idempotencyKey: consumeKey,
        cardId: card.id,
        amount,
        reason: "cachedeep_pass_card",
        skuId: card.skuId || null,
        createdAt: getPassRedeem(userId, consumeKey)?.createdAt || new Date(now()).toISOString(),
        status: retry ? getPassRedeem(userId, consumeKey)?.status || "CONSUME_INTENT" : "CONSUME_INTENT",
        delivered: false,
      });

      let consumption = null;
      let priorFailed = false;
      if (retry) {
        try {
          consumption = await pay.consumption(userId, consumeKey);
          priorFailed = consumption?.status === "FAILED";
        } catch {
          consumption = null;
        }
      }
      if (!consumeConfirmed(consumption, amount) && !priorFailed) {
        try {
          consumption = await pay.consume({
            userId,
            idempotencyKey: consumeKey,
            amount,
            reason: "cachedeep_pass_card",
          });
        } catch {
          consumption = { status: "UNKNOWN", confirmed: false };
        }
      }
      savePassRedeem({
        userId,
        idempotencyKey: consumeKey,
        consumeStatus: consumption?.status || null,
        confirmed: consumption?.confirmed === true,
        consumed: consumption?.consumed ?? null,
        quotaUnit: consumption?.quota_unit || null,
        status: consumption?.status || "UNKNOWN",
      });

      if (consumption?.status === "FAILED" && (!retry || priorFailed)) {
        updatePassCard(card.id, {
          state: "unused",
          consumeKey: null,
          attempt: Number(card.attempt || 0) + 1,
        });
        appendPassEvent({
          passId: card.passId,
          userId,
          kind: "consume_failed",
          consumeId: consumeKey,
          reason: consumption.reason_code || null,
        });
        throw passError(409, "consume_failed", "啟用未成功，卡片仍保留在卡包。", {
          reason_code: consumption.reason_code || null,
        });
      }
      if (!consumeConfirmed(consumption, amount)) {
        appendPassEvent({
          passId: card.passId,
          userId,
          kind: "consume_unconfirmed",
          consumeId: consumeKey,
          status: consumption?.status || "UNKNOWN",
        });
        throw passError(409, "consume_unconfirmed", "啟用尚未確認，請稍後再按一次啟用。", {
          status: consumption?.status || "UNKNOWN",
        });
      }

      let remainingAtRedeem = null;
      try {
        const access = await pay.access(userId, 1);
        remainingAtRedeem = snapshotRemaining(access, new Date(now()).toISOString());
        remainingAtRedeem.countedPurchaseIds = paidPassIds(userId);
        noteOpenWindowRemaining(userId, access, now());
      } catch {
        remainingAtRedeem = null;
      }
      const entitlement = deliverCard(userId, card, consumeKey, remainingAtRedeem);
      return cardResult(userId, card.id, entitlement, false);
    });
  }

  /** Record a refund of one unused card. Activated cards are never refundable. */
  async function refundCard({ userId, cardId, actor, reason }) {
    return withUserLock(userId, async () => {
      syncPassCards(userId);
      const card = ownedPassCard(userId, cardId);
      if (!card) throw passError(404, "card_not_found", "卡包內找不到此卡。");
      if (card.state === "refunded") {
        return { ok: true, already: true, card: publicPassCard(card, null, now()) };
      }
      if (card.state === "activating") {
        throw passError(409, "card_activating", "此卡正在啟用，確認結果前不能退款。");
      }
      if (card.state !== "unused" || cardEntitlement(card)) {
        throw passError(409, "card_not_refundable", "已啟用的卡片不可退款。");
      }
      const saved = markCardRefunded(card, {
        at: new Date(now()).toISOString(),
        actor,
        reason: String(reason || "").slice(0, 200) || null,
      });
      return { ok: true, already: false, card: publicPassCard(saved, null, now()) };
    });
  }

  async function gate({ userId, record = false }) {
    return withUserLock(userId, async () => {
      await meterUserPass(userId, { readUsage, nowMs: now() });
      const pay = client;
      if (pay) await snapshotExpiry(pay, userId);
      const entitlement = latestEntitlement(userId, now());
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
    readPlans,
    accessFor,
    purchase,
    queryTransaction,
    redeem,
    pocket,
    activateCard,
    refundCard,
    gate,
    pending(userId) {
      return listUnsettledPassIntents(userId, { maxAgeMs: 24 * 60 * 60 * 1000 })
        .slice()
        .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    },
    snapshotExpired(userId) {
      return withUserLock(userId, async () => {
        const pay = await requireClient();
        await recoverUserUnlocked(userId);
        await snapshotExpiry(pay, userId);
      });
    },
    orders(userId) {
      return listPassOrders(userId);
    },
    async entitlement(userId) {
      await meterUserPass(userId, { readUsage, nowMs: now() });
      if (client) {
        await withUserLock(userId, async () => {
          await recoverUserUnlocked(userId);
          await snapshotExpiry(client, userId);
        });
      }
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
