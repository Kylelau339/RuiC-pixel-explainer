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
  listPassLedger,
} from "./pass-store.js";
import { passStatus } from "./pass-admin.js";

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
    const unsettled = listAllUnsettledPassIntents({ maxAgeMs: RECOVER_MAX_AGE_MS })
      .slice()
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
      .slice(0, MAX_PER_TICK);
    const missing = listPaidPassIntentsMissingSale().slice(0, MAX_PER_TICK);
    const seen = new Set();
    for (const intent of [...missing, ...unsettled]) {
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
    }
    await meterOpenPasses({ nowMs: now() });
    await snapshotExpiredRemaining(pay, now());
    return { ok: true, checked: results.length, results };
  } finally {
    running = false;
  }
}

async function snapshotExpiredRemaining(pay, nowMs) {
  if (!pay?.access) return;
  const expired = listPassLedger().filter(
    (row) => passStatus(row, nowMs) === "expired" && !row.remainingAtExpiry
  );
  for (const row of expired.slice(0, MAX_PER_TICK)) {
    try {
      const access = await pay.access(row.userId, 1);
      const { savePassLedger } = await import("./pass-store.js");
      savePassLedger({
        id: row.id,
        status: "expired",
        remainingAtExpiry: {
          at: new Date(nowMs).toISOString(),
          total: access?.total ?? null,
          used: access?.used ?? null,
          remaining: access?.remaining ?? null,
          quota_unit: access?.quota_unit || null,
          observed_after_expiry: true,
        },
      });
    } catch {
      /* leave unset; admin must not fill this from a later balance */
    }
  }
}
