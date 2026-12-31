/**
 * Time-boxed post-credit for active 命中換存卡 windows.
 * Polls New API consume logs, rebates cache-hit quota idempotently per log id.
 * Does NOT touch global CacheRatio / launch promo.
 */
import {
  listActiveWindows,
  markRebateApplied,
  getRebateApplied,
  toNewApiUserId,
  markUsedIfEnded,
} from "./free-cards.js";
import {
  hasNewApiAdmin,
  listUserConsumeLogs,
  hitQuotaFromLog,
  creditNewApiQuota,
  getUserById,
} from "./newapi.js";
import { passClaimedLogIds, passHoldCoversLog } from "./pass-wallet.js";
import { passUsageLogIds } from "./pass-usage-ledger.js";

const DEFAULT_INTERVAL_MS = 2 * 60 * 1000; // 2 min

let timer = null;
let running = false;
let lastRun = null;

function toUnix(iso) {
  if (!iso) return 0;
  return Math.floor(new Date(iso).getTime() / 1000);
}

/**
 * Process one active card window.
 */
export async function processActiveCard(card) {
  const userId = toNewApiUserId(card.inviterUserId);
  if (!userId) {
    return { cardId: card.id, ok: false, error: "invalid_owner" };
  }
  if (!hasNewApiAdmin()) {
    return { cardId: card.id, ok: false, error: "no_admin_token" };
  }

  let username = card._username;
  if (!username) {
    try {
      const user = await getUserById(userId);
      username = user?.username || "";
    } catch {
      username = "";
    }
  }
  if (!username) {
    return { cardId: card.id, ok: false, error: "username_unresolved" };
  }

  const startTimestamp = toUnix(card.activatedAt);
  const endTimestamp = toUnix(card.endsAt) || Math.floor(Date.now() / 1000);
  const logs = await listUserConsumeLogs({
    username,
    startTimestamp,
    endTimestamp,
    pageSize: 100,
    page: 1,
  });
  if (!logs.ok) {
    return { cardId: card.id, ok: false, error: logs.error };
  }

  let credited = 0;
  let skipped = 0;
  let failed = 0;
  const details = [];

  const passLogs = passClaimedLogIds();
  const passUsage = passUsageLogIds(userId);

  for (const log of logs.items) {
    // Only logs for this user in the window
    if (String(log.user_id) !== String(userId) && log.username !== username) {
      continue;
    }
    const created = Number(log.created_at || 0);
    if (startTimestamp && created && created < startTimestamp) continue;
    if (endTimestamp && created && created > endTimestamp) continue;

    const hitQuota = hitQuotaFromLog(log);
    if (!(hitQuota > 0)) {
      skipped += 1;
      continue;
    }
    const logId = log.id;
    if (logId == null) {
      skipped += 1;
      continue;
    }
    // Usage a pass refunded, or may still refund, earns no rebate.
    if (passLogs.has(String(logId)) || passUsage.has(String(logId)) || passHoldCoversLog(userId, log)) {
      skipped += 1;
      continue;
    }
    // Skip credited rebates and ambiguous timeouts. A timed-out add_quota may
    // already have landed, so retrying would credit the same hit twice.
    const prior = getRebateApplied(logId);
    if (prior?.status === "credited" || prior?.status === "ambiguous") {
      skipped += 1;
      continue;
    }
    if (!prior) {
      markRebateApplied(logId, {
        kind: "free_card",
        cardId: card.id,
        userId,
        hitQuota,
        status: "pending",
      });
    }

    const result = await creditNewApiQuota(userId, hitQuota);
    if (result.ok) {
      markRebateApplied(logId, {
        kind: "free_card",
        cardId: card.id,
        userId,
        hitQuota,
        status: "credited",
        force: true,
      });
      credited += 1;
      details.push({ logId, hitQuota, ok: true });
    } else if (result.ambiguous) {
      markRebateApplied(logId, {
        kind: "free_card",
        cardId: card.id,
        userId,
        hitQuota,
        status: "ambiguous",
        error: result.error || "credit_ambiguous",
        force: true,
      });
      failed += 1;
      details.push({ logId, hitQuota, ok: false, error: result.error, ambiguous: true });
    } else {
      failed += 1;
      details.push({ logId, hitQuota, ok: false, error: result.error });
    }
  }

  // End-of-window transition
  if (card.endsAt && new Date(card.endsAt).getTime() < Date.now()) {
    markUsedIfEnded(card.id);
  }

  return {
    cardId: card.id,
    userId,
    username,
    ok: true,
    credited,
    skipped,
    failed,
    scanned: logs.items.length,
    details: details.slice(0, 20),
  };
}

export async function runFreeCardBillingOnce() {
  if (!hasNewApiAdmin()) {
    lastRun = {
      at: new Date().toISOString(),
      ok: false,
      error: "no_admin_token",
      windows: 0,
    };
    return lastRun;
  }
  const windows = listActiveWindows();
  const results = [];
  for (const card of windows) {
    try {
      results.push(await processActiveCard(card));
    } catch (e) {
      results.push({
        cardId: card.id,
        ok: false,
        error: e.message || "process_error",
      });
    }
  }
  lastRun = {
    at: new Date().toISOString(),
    ok: true,
    windows: windows.length,
    results,
  };
  return lastRun;
}

export function getBillingStatus() {
  return {
    running: Boolean(timer),
    inTick: running,
    interval_ms: Number(process.env.CD_FREE_CARD_BILLING_MS) || DEFAULT_INTERVAL_MS,
    admin_token_present: hasNewApiAdmin(),
    last_run: lastRun,
  };
}

export function startFreeCardBilling(intervalMs) {
  const ms =
    Number(intervalMs) ||
    Number(process.env.CD_FREE_CARD_BILLING_MS) ||
    DEFAULT_INTERVAL_MS;
  if (timer) return getBillingStatus();

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runFreeCardBillingOnce();
      console.log(
        JSON.stringify({
          level: "info",
          msg: "free_card_billing_tick",
          windows: lastRun?.windows ?? 0,
          ok: lastRun?.ok,
          error: lastRun?.error || undefined,
        })
      );
    } catch (e) {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "free_card_billing_error",
          error: e.message,
        })
      );
    } finally {
      running = false;
    }
  };

  // First tick after short delay so boot can finish
  setTimeout(tick, 15_000);
  timer = setInterval(tick, ms);
  if (typeof timer.unref === "function") timer.unref();
  console.log(
    JSON.stringify({
      level: "info",
      msg: "free_card_billing_started",
      interval_ms: ms,
      admin_token_present: hasNewApiAdmin(),
    })
  );
  return getBillingStatus();
}

export function stopFreeCardBilling() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
