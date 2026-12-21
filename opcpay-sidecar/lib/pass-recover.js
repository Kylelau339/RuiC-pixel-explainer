/**
 * Recover count-pack payments that are PAID at OPCPay but were never recorded
 * because the browser closed before transactionQuery finished.
 * Never calls settlePaid. Never credits Deep.
 */
import { passConfigured } from "./pass-config.js";
import { createPassClient } from "./pass-client.js";
import { createPassService } from "./pass-service.js";
import { meterOpenPasses } from "./pass-meter.js";
import {
  listAllUnsettledPassIntents,
  listPaidPassIntentsMissingSale,
  listPassEntitlementUsers,
  savePassIntent,
} from "./pass-store.js";

const DEFAULT_INTERVAL_MS = 2 * 60 * 1000;
const RECOVER_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_PER_TICK = 8;

let timer = null;
let running = false;

export function startPassRecover(opts = {}) {
  if (!passConfigured()) return;
  const intervalMs = Number(opts.intervalMs) || DEFAULT_INTERVAL_MS;
  if (timer) clearInterval(timer);
  timer = setInterval(() => {
    void runPassRecoverOnce().catch(() => {});
  }, intervalMs);
  setTimeout(() => {
    void runPassRecoverOnce().catch(() => {});
  }, 8_000);
  console.log(
    JSON.stringify({
      level: "info",
      msg: "pass_recover_started",
      interval_ms: intervalMs,
    })
  );
}

export async function runPassRecoverOnce({ client, now = () => Date.now() } = {}) {
  if (!passConfigured() && !client) return { ok: false, skipped: true, reason: "pass_not_configured" };
  if (running) return { ok: false, skipped: true, reason: "busy" };
  running = true;
  const results = [];
  try {
    const pay = client || createPassClient();
    const service = createPassService({ client: pay, now });
    // Paid intents missing a sale row are repaired every tick. They must not
    // share the unpaid batch, or a later recoverCheckedAt stamp drops them
    // behind newer checkouts and redeem reports payment_unconfirmed.
    const missing = listPaidPassIntentsMissingSale();
    const unsettled = listAllUnsettledPassIntents({ maxAgeMs: RECOVER_MAX_AGE_MS })
      .slice()
      .sort((a, b) => {
        const checkedA = Date.parse(a.recoverCheckedAt || "") || 0;
        const checkedB = Date.parse(b.recoverCheckedAt || "") || 0;
        if (checkedA !== checkedB) return checkedA - checkedB;
        return String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
      })
      .slice(0, MAX_PER_TICK);
    const seenKeys = new Set();
    const batch = [];
    for (const intent of [...missing, ...unsettled]) {
      const key = `${intent.userId}::${intent.idempotencyKey}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      batch.push(intent);
    }
    const seen = new Set();
    for (const intent of batch) {
      const key = `${intent.userId}::${intent.idempotencyKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        const tx = await service.queryTransaction({
          userId: intent.userId,
          idempotencyKey: intent.idempotencyKey,
          force: true,
        });
        results.push({
          user_id: intent.userId,
          key: intent.idempotencyKey,
          status: tx?.status || null,
          paid: Boolean(tx?.paid),
        });
      } catch (e) {
        results.push({
          user_id: intent.userId,
          key: intent.idempotencyKey,
          error: e?.message || "query_failed",
        });
      }
      savePassIntent({
        userId: intent.userId,
        idempotencyKey: intent.idempotencyKey,
        recoverCheckedAt: new Date(now()).toISOString(),
      });
    }
    await meterOpenPasses({ nowMs: now() });
    for (const userId of listPassEntitlementUsers()) {
      try {
        await service.snapshotExpired(userId);
      } catch {
        /* leave unset; do not copy a later live balance */
      }
    }
    return { ok: true, checked: results.length, results };
  } finally {
    running = false;
  }
}

