/**
 * Background upkeep for pass ledgers and the active-user snapshot the
 * routing proxy reads during a sidecar outage.
 */
import path from "node:path";
import { dataDir } from "./env.js";
import { ensureBillingModeFile } from "./pass-billing-mode.js";
import { writeLedger } from "./pass-ledger-file.js";
import { listEntitlements, listPassEntitlementUsers, prunePassStore } from "./pass-store.js";
import { pruneUsageLedger } from "./pass-usage-ledger.js";
import { prunePassWallet } from "./pass-wallet.js";
import { startPoolRefresh } from "./pass-pool.js";
import { passConfigured } from "./pass-config.js";

let lastSnapshot = "";

export function writeActivePassSnapshot(nowMs = Date.now()) {
  const users = {};
  for (const userId of listPassEntitlementUsers()) {
    let until = 0;
    for (const row of listEntitlements(userId)) {
      if (row.revoked || row.paused) continue;
      const end = Date.parse(row.validUntil || "");
      if (Number.isFinite(end) && end > nowMs && end > until) until = end;
    }
    if (until) users[String(userId).replace(/^cd_uid_/, "")] = new Date(until).toISOString();
  }
  const body = JSON.stringify(users);
  if (body === lastSnapshot) return users;
  writeLedger(path.join(dataDir(), "pass-active-users.json"), { users, updatedAt: new Date(nowMs).toISOString() });
  lastSnapshot = body;
  return users;
}

export function prunePassLedgers(nowMs = Date.now()) {
  return {
    store: prunePassStore(nowMs),
    usage: pruneUsageLedger(nowMs),
    wallet: prunePassWallet(nowMs),
  };
}

function safely(name, fn) {
  try {
    fn();
  } catch (e) {
    console.error(JSON.stringify({ level: "error", msg: name, error: e.message }));
  }
}

export function startPassMaintenance() {
  safely("pass_modes_init", ensureBillingModeFile);
  safely("pass_snapshot", writeActivePassSnapshot);
  safely("pass_prune", prunePassLedgers);
  setInterval(() => safely("pass_snapshot", writeActivePassSnapshot), 2_000).unref?.();
  setInterval(() => safely("pass_prune", prunePassLedgers), 6 * 60 * 60_000).unref?.();
  if (passConfigured()) startPoolRefresh();
}
