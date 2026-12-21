/**
 * Pass requests must not leave a Deep deduction.
 * Hold quota so New API pre-consume can proceed, then credit the spend back.
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./env.js";
import {
  creditNewApiQuota,
  debitNewApiDeep,
  getUserById,
  hasNewApiAdmin,
  QUOTA_PER_USD,
} from "./newapi.js";

function holdsPath() {
  return path.join(dataDir(), "pass-wallet-holds.json");
}

function readHolds() {
  try {
    return JSON.parse(fs.readFileSync(holdsPath(), "utf8"));
  } catch {
    return { holds: {} };
  }
}

function writeHolds(data) {
  fs.mkdirSync(path.dirname(holdsPath()), { recursive: true });
  const tmp = `${holdsPath()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, holdsPath());
}

function microToQuota(micro) {
  return Math.max(QUOTA_PER_USD / 100, Math.ceil((Math.max(0, micro) / 1_000_000) * QUOTA_PER_USD));
}

export async function preparePassWallet({ leaseId, userId, officialMicroUsd }) {
  if (!hasNewApiAdmin()) {
    return { ok: false, waived: false, reason: "wallet_waiver_unavailable" };
  }
  const apiId = String(userId || "").replace(/^cd_uid_/, "");
  const user = await getUserById(apiId);
  if (!user) return { ok: false, waived: false, reason: "user_missing" };
  const before = Number(user.quota || 0);
  const need = microToQuota(officialMicroUsd || 50_000);
  let added = 0;
  if (before < need) {
    added = need - before;
    const credited = await creditNewApiQuota(apiId, added);
    if (!credited?.ok) return { ok: false, waived: false, reason: "hold_failed" };
  }
  const fresh = await getUserById(apiId);
  const data = readHolds();
  data.holds[leaseId] = {
    userId,
    apiId,
    quota_before: Number(fresh?.quota || before + added),
    added,
    at: new Date().toISOString(),
    settled: false,
  };
  writeHolds(data);
  return { ok: true, waived: true, leaseId };
}

export async function settlePassWallet(leaseId) {
  const data = readHolds();
  const hold = data.holds?.[leaseId];
  if (!hold || hold.settled) return { ok: true, already: true };
  if (!hasNewApiAdmin()) return { ok: false, reason: "wallet_waiver_unavailable" };
  const user = await getUserById(hold.apiId);
  const nowQuota = Number(user?.quota || 0);
  const spent = Math.max(0, hold.quota_before - nowQuota);
  if (spent > 0) await creditNewApiQuota(hold.apiId, spent);
  if (hold.added > 0) {
    const after = await getUserById(hold.apiId);
    const extra = Math.max(0, Number(after?.quota || 0) - (hold.quota_before - hold.added));
    const remove = Math.min(hold.added, extra);
    if (remove > 0) {
      await debitNewApiDeep(hold.apiId, remove / (QUOTA_PER_USD * 0.1), "pass-hold-release");
    }
  }
  hold.settled = true;
  hold.settledAt = new Date().toISOString();
  data.holds[leaseId] = hold;
  writeHolds(data);
  return { ok: true, credited_quota: spent };
}

export async function reconcilePassWalletHolds() {
  const data = readHolds();
  const open = Object.entries(data.holds || {}).filter(([, hold]) => hold && !hold.settled);
  for (const [leaseId] of open) {
    try {
      await settlePassWallet(leaseId);
    } catch {
      /* retry next boot */
    }
  }
  return open.length;
}
