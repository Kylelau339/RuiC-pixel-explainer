/**
 * Per-account cumulative free-window token ledger (API-149).
 * Metric: upstream usage.prompt_tokens + usage.completion_tokens
 *         (or usage.total_tokens when present).
 */
import fs from "node:fs";
import path from "node:path";

const LEDGER_PATH =
  process.env.CD_FREE_API_USAGE_PATH ||
  "/opt/cachedeep/data/free-api-usage/ledger.json";

/** @type {{ mtimeMs: number, data: Record<string, { tokens: number, updated_at: string }>, dirty: boolean, at: number }} */
let _mem = { mtimeMs: -1, data: {}, dirty: false, at: 0 };

function ensureParent(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
}

function load() {
  if (_mem.dirty && _mem.data) return _mem.data;
  const now = Date.now();
  try {
    const st = fs.statSync(LEDGER_PATH);
    if (st.mtimeMs === _mem.mtimeMs && now - _mem.at < 2000 && !_mem.dirty) {
      return _mem.data;
    }
    const raw = JSON.parse(fs.readFileSync(LEDGER_PATH, "utf8"));
    const data =
      raw && typeof raw === "object" && raw.accounts && typeof raw.accounts === "object"
        ? raw.accounts
        : raw && typeof raw === "object"
          ? raw
          : {};
    _mem = { mtimeMs: st.mtimeMs, data, dirty: false, at: now };
    return _mem.data;
  } catch {
    if (!_mem.data) _mem.data = {};
    _mem.at = now;
    return _mem.data;
  }
}

function persist() {
  ensureParent(LEDGER_PATH);
  const accounts = _mem.data || {};
  const tmp = `${LEDGER_PATH}.${process.pid}.tmp`;
  const body = {
    updated_at: new Date().toISOString(),
    metric: "prompt_tokens+completion_tokens (or total_tokens)",
    accounts,
  };
  fs.writeFileSync(tmp, JSON.stringify(body, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, LEDGER_PATH);
  try {
    _mem.mtimeMs = fs.statSync(LEDGER_PATH).mtimeMs;
  } catch {
    _mem.mtimeMs = Date.now();
  }
  _mem.dirty = false;
  _mem.at = Date.now();
}

/** Flush dirty ledger at most every 1s (or force). */
let _flushTimer = null;
function scheduleFlush() {
  if (_flushTimer) return;
  _flushTimer = setTimeout(() => {
    _flushTimer = null;
    if (_mem.dirty) {
      try {
        persist();
      } catch {
        /* never crash request path */
      }
    }
  }, 1000);
  if (typeof _flushTimer.unref === "function") _flushTimer.unref();
}

/**
 * @param {string} accountKey e.g. "uid:10" or "fp:abc"
 * @returns {number}
 */
export function getAccountTokens(accountKey) {
  const data = load();
  const row = data[String(accountKey)];
  const n = Number(row?.tokens);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/**
 * @param {string} accountKey
 * @param {number} deltaTokens
 * @returns {number} new total
 */
export function addAccountTokens(accountKey, deltaTokens) {
  const add = Math.floor(Number(deltaTokens) || 0);
  if (add <= 0) return getAccountTokens(accountKey);
  const data = load();
  const k = String(accountKey);
  const prev = Number(data[k]?.tokens) || 0;
  const next = Math.floor(prev) + add;
  data[k] = { tokens: next, updated_at: new Date().toISOString() };
  _mem.data = data;
  _mem.dirty = true;
  scheduleFlush();
  return next;
}

/** Ops/smoke: set absolute token count for an account key. */
export function setAccountTokens(accountKey, tokens) {
  const data = load();
  const k = String(accountKey);
  const n = Math.max(0, Math.floor(Number(tokens) || 0));
  data[k] = { tokens: n, updated_at: new Date().toISOString() };
  _mem.data = data;
  _mem.dirty = true;
  persist();
  return n;
}

/**
 * Parse usage object → token count.
 * Prefers total_tokens; else prompt + completion.
 */
export function tokensFromUsage(usage) {
  if (!usage || typeof usage !== "object") return 0;
  const total = Number(usage.total_tokens);
  if (Number.isFinite(total) && total >= 0) return Math.floor(total);
  const p = Number(usage.prompt_tokens) || 0;
  const c = Number(usage.completion_tokens) || 0;
  const sum = p + c;
  return Number.isFinite(sum) && sum > 0 ? Math.floor(sum) : 0;
}

export function tokensFromChatJson(bufOrStr) {
  try {
    const json =
      typeof bufOrStr === "string"
        ? JSON.parse(bufOrStr)
        : JSON.parse(Buffer.from(bufOrStr).toString("utf8"));
    return tokensFromUsage(json?.usage);
  } catch {
    return 0;
  }
}

/** Best-effort extract last usage from OpenAI SSE / NDJSON stream text. */
export function tokensFromStreamText(text) {
  const s = String(text || "");
  let best = 0;
  // Match "usage":{...} objects (non-greedy inner)
  const re = /"usage"\s*:\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    try {
      const u = JSON.parse(`{${m[0]}}`).usage;
      const n = tokensFromUsage(u);
      if (n > best) best = n;
    } catch {
      /* continue */
    }
  }
  return best;
}

export function freeApiUsageStats() {
  const data = load();
  return {
    path: LEDGER_PATH,
    accounts: Object.keys(data).length,
    dirty: _mem.dirty,
  };
}
