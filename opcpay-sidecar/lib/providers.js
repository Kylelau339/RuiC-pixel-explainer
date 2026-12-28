/**
 * OpenDesign (Go Plus) provider account snapshots.
 * File: /opt/cachedeep/config/providers.json (mounted; no reboot).
 * No public OD quota API. Screenshot autofill + best-effort local drain only.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { listConsumeLogs } from "./newapi.js";
import { burnUsdFromLog, requestedModelFromLog, isKimiLog } from "./route-mix.js";
import { ecoMultiplier, readPassEngineConfig } from "./pass-engine-config.js";

/** Coding Plan credit burn multiplier defaults. Admin pass-engine config overrides these. */
export const FLASH_MULTIPLIER = 0.42;
export const ECO_MULTIPLIER = 0.27;
/** kimi-k3.2-flash-eco Coding Plan multiplier. */
export const KIMI_MULTIPLIER = 0.42;

/** New-account Go Plus monthly USD (rotate accounts monthly). */
export const NEW_ACCOUNT_MONTHLY_USD = 14;

/**
 * OD public「Maximum credits per 7-day window」for Go Plus Coding Plan ($74).
 * Source: https://open-design.ai/model-credits/ — Plus has 7-day only (no 5h).
 * Go = $55 / 7d + $18 / 5h; we default Plus. Overridable per account.
 */
export const PLUS_WINDOW_BUDGET_CODING_USD = 74;
/** @deprecated alias — historical name; value is Coding Plan credits not Flash-face. */
export const PLUS_WINDOW_BUDGET_FLASH_USD = PLUS_WINDOW_BUDGET_CODING_USD;

/** Public sell list ≈ 0.5× official off-peak ≈ 0.25× peak (miss/out USD / 1M). */
export const SELL_MISS_USD_PER_1M = 0.075;
export const SELL_OUT_USD_PER_1M = 0.3;

const LOW_PCT_WARN = 20;
const WINDOW_SOON_MS = 6 * 60 * 60 * 1000; // 6h
const STALE_SNAPSHOT_MS = 36 * 60 * 60 * 1000; // 36h

export function defaultCostModel() {
  let flash = FLASH_MULTIPLIER;
  let eco = ECO_MULTIPLIER;
  try {
    const live = readPassEngineConfig();
    flash = live.multipliers.flash_1214;
    eco = ecoMultiplier(live);
  } catch {
    /* seed defaults */
  }
  return {
    flashMultiplier: flash,
    ecoMultiplier: eco,
    kimiMultiplier: KIMI_MULTIPLIER,
    planLabel: "Go Plus",
    newAccountMonthlyUsd: NEW_ACCOUNT_MONTHLY_USD,
    rotateMonthly: true,
    sellMissUsdPer1M: SELL_MISS_USD_PER_1M,
    sellOutUsdPer1M: SELL_OUT_USD_PER_1M,
  };
}

export function defaultProviders() {
  return {
    accounts: [],
    costModel: defaultCostModel(),
    updated_at: null,
  };
}

export function providersPath() {
  return (
    process.env.CD_PROVIDERS_PATH ||
    "/opt/cachedeep/config/providers.json"
  );
}

function ensureDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

export function clampPct(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(100, v));
}

/**
 * Parse relative countdown like "6d 1h 12m" / "6天1小时" → ISO reset time.
 * @param {string} text
 * @param {number} [nowMs]
 */
export function parseCountdownToIso(text, nowMs = Date.now()) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  let days = 0;
  let hours = 0;
  let minutes = 0;
  const dM = /(\d+)\s*(?:d|天|日)/i.exec(raw);
  const hM = /(\d+)\s*(?:h|hr|hours?|小时|小時)/i.exec(raw);
  const mM = /(\d+)\s*(?:m|min|minutes?|分|分钟|分鐘)(?!\s*s)/i.exec(raw);
  if (dM) days = Number(dM[1]);
  if (hM) hours = Number(hM[1]);
  if (mM) minutes = Number(mM[1]);
  if (!dM && !hM && !mM) {
    // "6:01:12" style left as unsupported
    return null;
  }
  const ms =
    days * 86400000 + hours * 3600000 + minutes * 60000;
  if (!(ms > 0)) return null;
  return new Date(nowMs + ms).toISOString();
}

function numOr(n, fallback) {
  const v = Number(n);
  return Number.isFinite(v) ? v : fallback;
}

function isoOrNull(v) {
  if (v == null || v === "") return null;
  const d = new Date(v);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

export function normalizeAccount(raw, index = 0) {
  const id =
    String(raw?.id || "").trim() ||
    `od-${index + 1}-${randomUUID().slice(0, 8)}`;
  const codingRemainPct = clampPct(raw?.codingRemainPct);
  const updatedAt = isoOrNull(raw?.updatedAt) || new Date().toISOString();
  const codingSnapshotAt =
    isoOrNull(raw?.codingSnapshotAt) || updatedAt;
  const baseline =
    raw?.codingRemainPctBaseline != null
      ? clampPct(raw.codingRemainPctBaseline)
      : codingRemainPct;
  return {
    id,
    label: String(raw?.label || `OpenDesign #${index + 1}`).slice(0, 120),
    plan: String(raw?.plan || "Go Plus").slice(0, 64),
    monthlyUsdCost: numOr(raw?.monthlyUsdCost, NEW_ACCOUNT_MONTHLY_USD),
    periodEndsAt: isoOrNull(raw?.periodEndsAt),
    codingRemainPct,
    /** Baseline % at codingSnapshotAt (screenshot/manual); drain subtracts from this. */
    codingRemainPctBaseline: baseline,
    codingSnapshotAt,
    windowResetsAt: isoOrNull(raw?.windowResetsAt),
    paygUsd: Math.max(0, numOr(raw?.paygUsd, 0)),
    resetCards: Math.max(0, Math.floor(numOr(raw?.resetCards, 0))),
    windowBudgetCodingUsd: Math.max(
      1,
      numOr(
        raw?.windowBudgetCodingUsd ?? raw?.windowBudgetFlashUsd,
        PLUS_WINDOW_BUDGET_CODING_USD
      )
    ),
    notes: String(raw?.notes || "").slice(0, 2000),
    updatedAt,
  };
}

/** Keep legacy field name in JSON writes for older Admin clients. */
function accountForWrite(acc) {
  return {
    ...acc,
    windowBudgetFlashUsd: acc.windowBudgetCodingUsd,
  };
}

/**
 * Reject incomplete saves: Coding % / snapshot refresh while window still overdue.
 * @returns {{ ok: true } | { ok: false, error: string, message: string }}
 */
export function validateAccountSave(account, opts = {}) {
  const now = opts.now || Date.now();
  const force = Boolean(opts.force);
  if (force) return { ok: true };
  const resetAt = account?.windowResetsAt
    ? new Date(account.windowResetsAt).getTime()
    : NaN;
  const pct = Number(account?.codingRemainPct);
  const hasPct = Number.isFinite(pct);
  if (hasPct && Number.isFinite(resetAt) && resetAt <= now) {
    return {
      ok: false,
      error: "window_overdue_incomplete",
      message:
        "Coding Plan % 已更新，但視窗重置時間仍已到期。請填相對倒數（如 6d 1h）或正確的 windowResetsAt。",
    };
  }
  if (hasPct && !Number.isFinite(resetAt)) {
    return {
      ok: false,
      error: "window_required",
      message: "請填寫視窗重置時間（或相對倒數）。",
    };
  }
  return { ok: true };
}

export function normalizeCostModel(raw) {
  const base = defaultCostModel();
  return {
    flashMultiplier: numOr(raw?.flashMultiplier, base.flashMultiplier),
    ecoMultiplier: numOr(raw?.ecoMultiplier, base.ecoMultiplier),
    kimiMultiplier: numOr(raw?.kimiMultiplier, base.kimiMultiplier),
    planLabel: String(raw?.planLabel || base.planLabel).slice(0, 64),
    newAccountMonthlyUsd: numOr(
      raw?.newAccountMonthlyUsd,
      base.newAccountMonthlyUsd
    ),
    rotateMonthly:
      raw?.rotateMonthly == null ? base.rotateMonthly : Boolean(raw.rotateMonthly),
    sellMissUsdPer1M: numOr(raw?.sellMissUsdPer1M, base.sellMissUsdPer1M),
    sellOutUsdPer1M: numOr(raw?.sellOutUsdPer1M, base.sellOutUsdPer1M),
  };
}

export function normalizeProviders(raw) {
  const accounts = Array.isArray(raw?.accounts)
    ? raw.accounts.map((a, i) => normalizeAccount(a, i))
    : [];
  return {
    accounts,
    costModel: normalizeCostModel(raw?.costModel || raw?.cost_model),
    updated_at: raw?.updated_at || null,
  };
}

export function readProviders() {
  const file = providersPath();
  const base = defaultProviders();
  try {
    if (!fs.existsSync(file)) {
      writeProviders(base);
      return { ...base };
    }
    return normalizeProviders(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch (e) {
    return {
      ...base,
      read_error: e.message,
    };
  }
}

export function writeProviders(cfg) {
  const file = providersPath();
  ensureDir(file);
  const next = normalizeProviders(cfg);
  next.updated_at = new Date().toISOString();
  const disk = {
    ...next,
    accounts: (next.accounts || []).map(accountForWrite),
  };
  const tmp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(disk, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
  return next;
}

/**
 * Stamp a fresh Coding Plan baseline when % or window changes (screenshot/manual).
 */
export function stampCodingSnapshot(prev, incoming, nowIso = new Date().toISOString()) {
  const acc = normalizeAccount({ ...prev, ...incoming });
  const prevPct = prev ? clampPct(prev.codingRemainPct) : null;
  const prevWin = prev?.windowResetsAt || null;
  const pctChanged =
    prevPct == null || Math.abs(prevPct - acc.codingRemainPct) >= 0.05;
  const winChanged = String(prevWin || "") !== String(acc.windowResetsAt || "");
  if (!prev || pctChanged || winChanged || incoming?.forceSnapshot) {
    acc.codingRemainPctBaseline = acc.codingRemainPct;
    acc.codingSnapshotAt = nowIso;
    acc.updatedAt = nowIso;
  }
  return acc;
}

/**
 * Merge partial PUT: replace accounts when provided; merge costModel.
 * @param {object} partial
 * @param {{ force?: boolean, now?: number }} [opts]
 */
export function mergeProviders(partial, opts = {}) {
  const cur = readProviders();
  const nowIso = new Date(opts.now || Date.now()).toISOString();
  const next = {
    ...cur,
    costModel: {
      ...cur.costModel,
      ...(partial?.costModel || partial?.cost_model || {}),
    },
  };
  if (Array.isArray(partial?.accounts)) {
    next.accounts = partial.accounts.map((raw, i) => {
      const prev = cur.accounts.find((a) => a.id === raw?.id) || null;
      return stampCodingSnapshot(prev, raw, nowIso);
    });
  } else if (partial?.account && typeof partial.account === "object") {
    const raw = partial.account;
    const prev = cur.accounts.find((a) => a.id === raw.id) || null;
    const acc = stampCodingSnapshot(prev, raw, nowIso);
    const idx = next.accounts.findIndex((a) => a.id === acc.id);
    if (idx >= 0) next.accounts[idx] = acc;
    else next.accounts.push(acc);
  }
  return writeProviders(next);
}

/**
 * Coding Plan credit burn for one New API consume row.
 * OD: coding_credits = official_face_usd × multiplier (Flash 0.5× / Eco 0.27×).
 */
export function codingBurnFromLog(log, costModel = defaultCostModel()) {
  const burn = burnUsdFromLog(log);
  if (isKimiLog(log)) {
    const mult = numOr(costModel.kimiMultiplier, KIMI_MULTIPLIER);
    return {
      officialUsd: burn.usd,
      codingUsd: burn.usd * mult,
      multiplier: mult,
      pool: "kimi",
      prompt_tokens: burn.prompt_tokens,
      completion_tokens: burn.completion_tokens,
    };
  }
  const name = requestedModelFromLog(log);
  const isEco = name === "deepseek-v4.1-flash-eco" || name.endsWith("-eco");
  const mult = isEco
    ? numOr(costModel.ecoMultiplier, ECO_MULTIPLIER)
    : numOr(costModel.flashMultiplier, FLASH_MULTIPLIER);
  return {
    officialUsd: burn.usd,
    codingUsd: burn.usd * mult,
    multiplier: mult,
    pool: isEco ? "eco" : "flash",
    prompt_tokens: burn.prompt_tokens,
    completion_tokens: burn.completion_tokens,
  };
}

/**
 * Best-effort drain from CacheDeep consume logs since codingSnapshotAt.
 * Assumptions (OD model-credits): Plus 7-day Coding Plan pool = windowBudgetCodingUsd ($74);
 * burn = supplier-face USD × Flash 0.5× / Eco 0.27×. Does not see OD PAYG draw or
 * other workspaces; multi-account OD must split manually.
 */
export function estimateDrainForAccount(account, logs, costModel = defaultCostModel(), now = Date.now()) {
  const budget = Math.max(
    1,
    numOr(account?.windowBudgetCodingUsd, PLUS_WINDOW_BUDGET_CODING_USD)
  );
  const baseline = clampPct(
    account?.codingRemainPctBaseline ?? account?.codingRemainPct
  );
  const snapAt = account?.codingSnapshotAt
    ? Date.parse(account.codingSnapshotAt)
    : NaN;
  const snapSec = Number.isFinite(snapAt) ? Math.floor(snapAt / 1000) : null;

  let codingBurnUsd = 0;
  let officialBurnUsd = 0;
  let rows = 0;
  let flashRows = 0;
  let ecoRows = 0;
  let kimiRows = 0;
  for (const log of logs || []) {
    if (Number(log.type) !== 2 && log.type != null) continue;
    const created = Number(log.created_at || log.createdAt || 0);
    if (snapSec != null && Number.isFinite(created) && created < snapSec) continue;
    const b = codingBurnFromLog(log, costModel);
    codingBurnUsd += b.codingUsd;
    officialBurnUsd += b.officialUsd;
    rows += 1;
    if (b.pool === "kimi") kimiRows += 1;
    else if (b.pool === "eco") ecoRows += 1;
    else flashRows += 1;
  }

  const remainCredits = Math.max(0, (budget * baseline) / 100 - codingBurnUsd);
  const effectivePct = clampPct((remainCredits / budget) * 100);
  const drainedPctPoints = Math.max(0, round4(baseline - effectivePct));

  return {
    ok: true,
    mode: "local_consume_logs",
    assumptions: {
      windowBudgetCodingUsd: budget,
      flashMultiplier: numOr(costModel.flashMultiplier, FLASH_MULTIPLIER),
      ecoMultiplier: numOr(costModel.ecoMultiplier, ECO_MULTIPLIER),
      kimiMultiplier: numOr(costModel.kimiMultiplier, KIMI_MULTIPLIER),
      source:
        "OD model-credits: Plus 7-day Coding Plan max $74; burn = face×multiplier",
      missing:
        "No live OD quota; ignores non-CacheDeep OD usage, PAYG after Coding Plan, reset cards",
    },
    codingSnapshotAt: account?.codingSnapshotAt || null,
    baselinePct: baseline,
    effectivePct: round4(effectivePct),
    drainedPctPoints,
    codingBurnUsd: round4(codingBurnUsd),
    officialBurnUsd: round4(officialBurnUsd),
    remainCreditsUsd: round4(remainCredits),
    rows,
    flashRows,
    ecoRows,
    kimiRows,
    stale:
      Number.isFinite(snapAt) && now - snapAt > STALE_SNAPSHOT_MS
        ? true
        : false,
  };
}

/**
 * Attach drain estimates to all accounts (one log fetch for the earliest snapshot).
 */
export async function enrichProvidersWithDrain(cfg, opts = {}) {
  const now = opts.now || Date.now();
  const accounts = cfg.accounts || [];
  let logsResult = { ok: false, items: [], error: "skipped" };
  const snapTimes = accounts
    .map((a) => Date.parse(a.codingSnapshotAt || a.updatedAt || ""))
    .filter((t) => Number.isFinite(t));
  const earliest = snapTimes.length ? Math.min(...snapTimes) : now - 7 * 86400000;
  try {
    logsResult = await listConsumeLogs({
      startTimestamp: Math.floor(earliest / 1000),
      endTimestamp: Math.floor(now / 1000),
      pageSize: 100,
      maxPages: 40,
    });
  } catch (e) {
    logsResult = { ok: false, items: [], error: e.message || "log_fetch_failed" };
  }
  const items = logsResult.items || [];
  const enriched = accounts.map((a) => {
    const drain = estimateDrainForAccount(a, items, cfg.costModel, now);
    if (!logsResult.ok) {
      drain.ok = false;
      drain.logs_error = logsResult.error || "log_fetch_failed";
      drain.effectivePct = clampPct(a.codingRemainPctBaseline ?? a.codingRemainPct);
    }
    const displayPct = drain.ok ? drain.effectivePct : clampPct(a.codingRemainPct);
    return {
      ...a,
      codingRemainPct: displayPct,
      codingRemainPctSnapshot: clampPct(a.codingRemainPctBaseline ?? a.codingRemainPct),
      drain,
      warnings: accountWarnings({ ...a, codingRemainPct: displayPct }, now),
    };
  });
  return { accounts: enriched, logsOk: Boolean(logsResult.ok), logsError: logsResult.error || null, logRows: items.length };
}

export function accountWarnings(account, now = Date.now()) {
  const warns = [];
  const pct = Number(
    account?.drain?.effectivePct ?? account?.codingRemainPct
  );
  if (Number.isFinite(pct) && pct <= LOW_PCT_WARN) {
    warns.push({
      code: "coding_low",
      severity: pct <= 5 ? "critical" : "warning",
      message: `Coding Plan 剩餘 ${pct}%`,
    });
  }
  const resetAt = account?.windowResetsAt
    ? new Date(account.windowResetsAt).getTime()
    : NaN;
  if (Number.isFinite(resetAt)) {
    const left = resetAt - now;
    if (left <= 0) {
      warns.push({
        code: "window_overdue",
        severity: "critical",
        message: "7 日視窗已到期（待手動更新快照／截圖）",
      });
    } else if (left <= WINDOW_SOON_MS) {
      warns.push({
        code: "window_soon",
        severity: "warning",
        message: `視窗約 ${Math.round(left / 60000)} 分鐘後重置`,
      });
    }
  }
  const snapAt = account?.codingSnapshotAt
    ? new Date(account.codingSnapshotAt).getTime()
    : NaN;
  if (Number.isFinite(snapAt) && now - snapAt > STALE_SNAPSHOT_MS) {
    warns.push({
      code: "snapshot_stale",
      severity: "warning",
      message: "快照逾 36h — 建議重新上傳 OD 截圖校正",
    });
  }
  return warns;
}

/**
 * Cost vs sell helper — no OD API; uses locked multipliers + $14/mo.
 * @param {{ flashShare?: number, ecoShare?: number, monthlyCostUsd?: number, codingRemainPct?: number }} input
 * flashShare + ecoShare should sum ≈ 1 (normalized if both set).
 */
export function costVsSellHelper(input = {}, costModel = defaultCostModel()) {
  let flashShare = Number(input.flashShare);
  let ecoShare = Number(input.ecoShare);
  if (!Number.isFinite(flashShare) && !Number.isFinite(ecoShare)) {
    flashShare = 0.7;
    ecoShare = 0.3;
  } else if (!Number.isFinite(flashShare)) {
    flashShare = Math.max(0, 1 - (ecoShare || 0));
    ecoShare = Math.max(0, ecoShare || 0);
  } else if (!Number.isFinite(ecoShare)) {
    ecoShare = Math.max(0, 1 - flashShare);
    flashShare = Math.max(0, flashShare);
  }
  const sum = flashShare + ecoShare;
  if (sum > 0) {
    flashShare /= sum;
    ecoShare /= sum;
  }

  const flashM = numOr(costModel.flashMultiplier, FLASH_MULTIPLIER);
  const ecoM = numOr(costModel.ecoMultiplier, ECO_MULTIPLIER);
  const monthlyCost = numOr(
    input.monthlyCostUsd,
    costModel.newAccountMonthlyUsd ?? NEW_ACCOUNT_MONTHLY_USD
  );
  const codingRemainPct = clampPct(
    input.codingRemainPct != null ? input.codingRemainPct : 100
  );

  /** Effective Coding Plan burn rate vs official face (lower = stretches further). */
  const effectiveMultiplier = flashShare * flashM + ecoShare * ecoM;
  /** How many official face-units one Coding Plan unit covers. */
  const stretchFactor = effectiveMultiplier > 0 ? 1 / effectiveMultiplier : 0;

  /**
   * Rough: $14 buys one month of Coding Plan. At effectiveMultiplier burn,
   * upstream "official-equivalent" capacity scales by stretchFactor.
   * Sell at ~0.5× official → margin vs $14 fixed cost depends on utilization.
   */
  const sellListFactor = 0.5; // CacheDeep public list ≈ 0.5× official
  const impliedOfficialCapacityUsd =
    monthlyCost * stretchFactor; /* not literal OD face — relative helper */
  const impliedSellCapacityUsd = impliedOfficialCapacityUsd * sellListFactor;

  return {
    flashShare: round4(flashShare),
    ecoShare: round4(ecoShare),
    flashMultiplier: flashM,
    ecoMultiplier: ecoM,
    effectiveMultiplier: round4(effectiveMultiplier),
    stretchFactor: round4(stretchFactor),
    monthlyCostUsd: monthlyCost,
    codingRemainPct,
    codingRemainFraction: round4(codingRemainPct / 100),
    sellListFactor,
    sellMissUsdPer1M: costModel.sellMissUsdPer1M ?? SELL_MISS_USD_PER_1M,
    sellOutUsdPer1M: costModel.sellOutUsdPer1M ?? SELL_OUT_USD_PER_1M,
    /**
     * Relative helper only — not OD face value.
     * At current mix, $14/mo Coding Plan stretches ~stretchFactor vs official burn;
     * selling at 0.5× list yields impliedSellCapacityUsd of sell-side headroom before PAYG.
     */
    impliedOfficialCapacityUsd: round4(impliedOfficialCapacityUsd),
    impliedSellCapacityUsd: round4(impliedSellCapacityUsd),
    remainingSellHeadroomUsd: round4(
      impliedSellCapacityUsd * (codingRemainPct / 100)
    ),
    note:
      "手動快照助手：Flash 0.5×／Eco 0.27× Coding Plan；月費 $14（新帳）。非 OD 官方面額 API。",
  };
}

function round4(n) {
  return Math.round(Number(n) * 1e4) / 1e4;
}

/** Sync public shape (no drain fetch). */
export function publicProvidersPayload(cfg, opts = {}) {
  const now = opts.now || Date.now();
  const accounts = (cfg.accounts || []).map((a) => ({
    ...a,
    warnings: accountWarnings(a, now),
  }));
  const liveMonthlyCost = accounts.reduce(
    (s, a) => s + Number(a.monthlyUsdCost || 0),
    0
  );
  const helper = costVsSellHelper(
    {
      flashShare: opts.flashShare,
      ecoShare: opts.ecoShare,
      monthlyCostUsd: liveMonthlyCost || cfg.costModel?.newAccountMonthlyUsd,
      codingRemainPct:
        accounts.length === 1 ? accounts[0].codingRemainPct : undefined,
    },
    cfg.costModel
  );
  return {
    ok: true,
    accounts,
    costModel: cfg.costModel,
    helper,
    liveAccountCount: accounts.length,
    liveMonthlyCostUsd: liveMonthlyCost,
    updated_at: cfg.updated_at,
    /** Screenshot autofill + local drain; still no OD public quota API. */
    manual_only: false,
    snapshot_mode: "screenshot_or_manual",
    drain_mode: "local_consume_logs",
    od_refs: {
      model_credits: "https://open-design.ai/model-credits/",
      pricing: "https://open-design.ai/pricing/",
      plus_window_coding_usd: PLUS_WINDOW_BUDGET_CODING_USD,
      flash_multiplier: FLASH_MULTIPLIER,
      eco_multiplier: ECO_MULTIPLIER,
      kimi_multiplier: KIMI_MULTIPLIER,
    },
  };
}

/** Async GET payload with best-effort % drain. */
export async function publicProvidersPayloadWithDrain(cfg, opts = {}) {
  const base = publicProvidersPayload(cfg, opts);
  const drained = await enrichProvidersWithDrain(cfg, opts);
  const accounts = drained.accounts;
  const liveMonthlyCost = accounts.reduce(
    (s, a) => s + Number(a.monthlyUsdCost || 0),
    0
  );
  const helper = costVsSellHelper(
    {
      flashShare: opts.flashShare,
      ecoShare: opts.ecoShare,
      monthlyCostUsd: liveMonthlyCost || cfg.costModel?.newAccountMonthlyUsd,
      codingRemainPct:
        accounts.length === 1 ? accounts[0].codingRemainPct : undefined,
    },
    cfg.costModel
  );
  return {
    ...base,
    accounts,
    helper,
    liveMonthlyCostUsd: liveMonthlyCost,
    drain_logs_ok: drained.logsOk,
    drain_logs_error: drained.logsError,
    drain_log_rows: drained.logRows,
  };
}
