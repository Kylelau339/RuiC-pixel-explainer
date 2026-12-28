/**
 * Recover OPCPay purchases that are PAID at the rail but never settled
 * (e.g. customer closed tab before poll resumed). Safe + idempotent via settlePaid.
 * Keeps looking for late PAID beyond the customer「確認中」UI TTL (24h).
 *
 * Round-15: also drains pending crossing qualify outboxes after PAID
 * (invite never blocks payment; outbox must still complete dual +5).
 */
import {
  intentWithinAge,
  isOpcPayIntent,
  listUnsettledIntents,
  retryPendingFirstTopupBonuses,
  settlePaid,
  SETTLE_RECOVER_MAX_AGE_MS,
} from "./store.js";
import { processPendingCrossingQualifyOutboxes } from "./invite-qualify.js";

const DEFAULT_INTERVAL_MS = 2 * 60 * 1000;
const MAX_PER_TICK = 8;

let timer = null;
let running = false;
let lastRun = null;
/** @type {null | { transactionQuery: Function }} */
let payClient = null;
let cursor = 0;

/**
 * @param {{ transactionQuery: Function }} pay
 * @param {{ intervalMs?: number }} [opts]
 */
export function startSettleRecover(pay, opts = {}) {
  payClient = pay;
  const intervalMs = Number(opts.intervalMs) || DEFAULT_INTERVAL_MS;
  if (timer) clearInterval(timer);
  timer = setInterval(() => {
    void runSettleRecoverOnce().catch(() => {});
  }, intervalMs);
  // First pass shortly after boot (give OPCPay client a moment).
  setTimeout(() => {
    void runSettleRecoverOnce().catch(() => {});
  }, 8_000);
  console.log(
    JSON.stringify({
      level: "info",
      msg: "settle_recover_started",
      interval_ms: intervalMs,
    })
  );
}

export function getSettleRecoverStatus() {
  return { running, last_run: lastRun };
}

export async function runSettleRecoverOnce() {
  if (running) return { ok: false, skipped: true, reason: "busy" };
  running = true;
  const started = new Date().toISOString();
  const now = Date.now();
  const results = [];
  let crossingRecover = null;
  try {
    const stripePaid = listUnsettledIntents().filter((i) =>
      i.rail === "stripe" && i.status === "STRIPE_PAID_WEBHOOK" && intentWithinAge(i, SETTLE_RECOVER_MAX_AGE_MS, now));
    for (const intent of stripePaid.slice(0, MAX_PER_TICK)) {
      try {
        const settlement = await settlePaid({
          userId: intent.userId,
          idempotencyKey: intent.idempotencyKey,
          intent,
          rail: "stripe",
          deep: intent.deep,
          packId: intent.packId,
          gross: intent.paidGross ?? undefined,
          tradeNo: intent.tradeNo || intent.checkoutSessionId,
          checkoutSessionId: intent.checkoutSessionId,
        });
        results.push({ key: intent.idempotencyKey, status: "STRIPE_PAID_WEBHOOK", settled: Boolean(settlement?.ok), deep: settlement?.deep });
      } catch (e) {
        results.push({ key: intent.idempotencyKey, error: e?.message || "settle_failed" });
      }
    }
    if (payClient?.transactionQuery) {
      const unsettled = listUnsettledIntents()
        .filter((i) => isOpcPayIntent(i) && intentWithinAge(i, SETTLE_RECOVER_MAX_AGE_MS, now))
        .slice()
        .sort((a, b) =>
          String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
        );
      // Keep the newest few in every pass and rotate through the rest.
      const head = unsettled.slice(0, MAX_PER_TICK / 2);
      const tail = unsettled.slice(MAX_PER_TICK / 2);
      const room = Math.min(tail.length, MAX_PER_TICK - head.length);
      const start = tail.length ? cursor % tail.length : 0;
      const batch = [...head, ...Array.from({ length: room }, (_, i) => tail[(start + i) % tail.length])];
      cursor = tail.length ? (start + room) % tail.length : 0;
      for (const intent of batch) {
        try {
          const tx = await payClient.transactionQuery({
            user_id: intent.userId,
            idempotency_key: intent.idempotencyKey,
          });
          if (tx?.status !== "PAID") {
            results.push({
              key: intent.idempotencyKey,
              status: tx?.status || "unknown",
              settled: false,
            });
            continue;
          }
          const settlement = await settlePaid({
            userId: intent.userId,
            idempotencyKey: intent.idempotencyKey,
            intent,
            transaction: tx,
            rail: "opcpay",
          });
          results.push({
            key: intent.idempotencyKey,
            status: "PAID",
            settled: Boolean(settlement?.ok),
            deep: settlement?.deep,
            newApiOk: settlement?.newApiCredit?.ok ?? null,
          });
          console.log(
            JSON.stringify({
              level: "info",
              msg: "settle_recover_paid",
              idempotency_key: intent.idempotencyKey,
              user_id: intent.userId,
              deep: settlement?.deep,
              newapi_ok: settlement?.newApiCredit?.ok ?? null,
            })
          );
        } catch (e) {
          results.push({
            key: intent.idempotencyKey,
            error: e?.message || "query_failed",
          });
        }
      }
    }

    try {
      const bonus = await retryPendingFirstTopupBonuses({ limit: MAX_PER_TICK, now });
      if (bonus.checked) console.log(JSON.stringify({ level: "info", msg: "first_topup_bonus_recover", ...bonus }));
    } catch {
      // Next tick retries.
    }

    // Round-15: always drain pending crossing qualify outboxes after PAID
    try {
      crossingRecover = await processPendingCrossingQualifyOutboxes({
        limit: MAX_PER_TICK,
      });
      if (crossingRecover?.processed) {
        console.log(
          JSON.stringify({
            level: "info",
            msg: "crossing_qualify_recover",
            processed: crossingRecover.processed,
          })
        );
      }
    } catch (e) {
      crossingRecover = {
        ok: false,
        error: e?.message || "crossing_recover_failed",
      };
    }

    lastRun = {
      at: started,
      finishedAt: new Date().toISOString(),
      checked: results.length,
      settled: results.filter((r) => r.settled).length,
      crossing_processed: crossingRecover?.processed || 0,
    };
    return { ok: true, ...lastRun, results, crossingRecover };
  } finally {
    running = false;
  }
}
