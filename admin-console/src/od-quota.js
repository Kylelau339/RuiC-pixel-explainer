import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LOCKED } from "./config.js";
import { PROFILE_RE, WORKSPACE_RE, checkSecretDir, createVault, dropHome, fetchWorkspaces, inspectProfile, listProfiles, readVelaConfig, scratchHome, sweepScratch } from "./od-vault.js";
import { HttpError, bad, dayKey, iso } from "./util.js";

export { PROFILE_RE, WORKSPACE_RE, checkSecretDir, inspectProfile, listProfiles };

const DOC = "od_quota";
const MIN = 60e3;
const EMPTY = { accounts: {}, limits: {}, global: { lastAt: 0, pauseUntil: 0, failures: 0 } };

/** Pacing for OpenDesign quota reads. See README.md for the reasoning. */
export const OD_SCHEDULE = Object.freeze({
  intervalMs: 30 * MIN,
  jitterMs: 3 * MIN,
  staleMs: 75 * MIN,
  manualCooldownMs: 10 * MIN,
  spacingMs: MIN,
  dailyCap: 60,
  backoffMaxMs: 6 * 60 * MIN,
  rateLimitPauseMs: 2 * 60 * MIN,
  outageFailures: 3,
  outagePauseMs: 60 * MIN,
  timeoutMs: 30e3,
});

export const OD_ERRORS = Object.freeze({
  auth: "OpenDesign 登入已失效或沒有權限，請重新登入",
  rate_limited: "OpenDesign 暫時限制讀取次數",
  timeout: "讀取 OpenDesign 逾時",
  unavailable: "暫時無法讀取 OpenDesign",
  invalid_response: "OpenDesign 回傳的額度資料無法辨識",
  no_plan: "此 OpenDesign 工作區沒有 Coding Plan 額度",
  credential_missing: "伺服器上找不到此登入憑證",
  credential_insecure: "伺服器上的憑證檔權限不安全，已停止讀取",
  credential_unreadable: "無法解密伺服器上的憑證，請重新登入",
  workspace_missing: "此憑證尚未設定 OpenDesign 工作區",
  reader_missing: "伺服器上找不到 OpenDesign 讀取工具",
  channel_changed: "綁定的渠道或上游金鑰已變更，請重新連接",
});
const PAUSING = new Set(["auth", "credential_unreadable"]);
/** Failures that need an owner to sign in again. */
export const DEAD_CREDENTIAL = new Set(["auth", "credential_missing", "credential_unreadable", "credential_insecure"]);
const LOCAL = new Set(["credential_missing", "credential_insecure", "credential_unreadable", "workspace_missing", "reader_missing", "channel_changed"]);

export class OdError extends Error {
  constructor(code) {
    super(OD_ERRORS[code] || OD_ERRORS.unavailable);
    this.code = OD_ERRORS[code] ? code : "unavailable";
  }
}

/** The child gets none of the console's environment. */
export function velaEnv(home, scratch) {
  return {
    PATH: "/usr/local/bin:/usr/bin:/bin",
    HOME: scratch,
    TMPDIR: scratch,
    XDG_CONFIG_HOME: scratch,
    XDG_CACHE_HOME: scratch,
    XDG_DATA_HOME: scratch,
    AMR_HOME: home,
    VELA_PROFILE: "prod",
    VELA_INVOCATION_SOURCE: "open-design",
    LANG: "C.UTF-8",
    SSL_CERT_FILE: "/etc/ssl/certs/ca-certificates.crt",
    SSL_CERT_DIR: "/etc/ssl/certs",
  };
}

export function classifyFailure(stderr) {
  const s = String(stderr || "");
  const status = Number(/status (\d{3})\b/.exec(s)?.[1] || 0);
  if (status === 401 || status === 403 || /not logged in|auth_required|workspace_not_authorized|workspace_access_revoked|no_session/i.test(s)) return "auth";
  if (status === 429 || /rate.?limit|too many requests/i.test(s)) return "rate_limited";
  if (/permissions must be 0600/i.test(s)) return "credential_insecure";
  if (/invalid billing preflight|decode response/i.test(s)) return "invalid_response";
  if (/unknown command|unknown flag/i.test(s)) return "reader_missing";
  return "unavailable";
}

export function runVela(bin, args, home, { timeoutMs = OD_SCHEDULE.timeoutMs, signal } = {}) {
  return new Promise((resolve, reject) => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "odq-"));
    let child;
    try {
      child = spawn(bin, args, { env: velaEnv(home, scratch), cwd: scratch, stdio: ["ignore", "pipe", "pipe"], detached: true, windowsHide: true });
    } catch {
      fs.rmSync(scratch, { recursive: true, force: true });
      reject(new OdError("reader_missing"));
      return;
    }
    let out = "", err = "", size = 0, stop = "";
    const kill = (why) => {
      stop ||= why;
      try { process.kill(-child.pid, "SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch {} }
    };
    const timer = setTimeout(() => kill("timeout"), timeoutMs);
    const onAbort = () => kill("unavailable");
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => { size += d.length; if (size > 512 * 1024) kill("invalid_response"); else out += d; });
    child.stderr.on("data", (d) => { if (err.length < 8192) err += d; });
    let done = false;
    const finish = (fn) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fs.rmSync(scratch, { recursive: true, force: true });
      fn();
    };
    child.on("error", () => finish(() => reject(new OdError("reader_missing"))));
    child.on("close", (code) => finish(() => {
      if (stop) reject(new OdError(stop));
      else if (code !== 0) reject(new OdError(classifyFailure(`${err}\n${out.slice(0, 2000)}`)));
      else resolve(out);
    }));
  });
}

const credits = (v) => {
  if (typeof v === "string" && /^\d{1,30}$/.test(v)) return BigInt(v);
  if (Number.isSafeInteger(v) && v >= 0) return BigInt(v);
  return null;
};
const date = (v) => (typeof v === "string" && v ? iso(v) : null);

/** remaining / limit as a percentage with one decimal. A partial balance never rounds to 0 or 100. */
export function remainingPct(remaining, limit) {
  const r = BigInt(remaining), l = BigInt(limit);
  if (l <= 0n || r < 0n || r > l) throw new OdError("invalid_response");
  if (r === 0n) return 0;
  if (r === l) return 100;
  const tenths = Number((r * 1000n + l / 2n) / l);
  return Math.min(999, Math.max(1, tenths)) / 10;
}

/**
 * Parses the preflight response of `od workspace billing preflight --json` ({ preflight })
 * or the bare object printed by `vela billing funding-check --format json`.
 * Only percentages leave this function; raw credit units are dropped.
 */
export function parsePreflight(input, workspaceId, now = Date.now()) {
  let raw = input;
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { throw new OdError("invalid_response"); }
  }
  const p = raw && typeof raw === "object" && "preflight" in raw ? raw.preflight : raw;
  const plan = p?.codingPlan;
  if (!p || p.schemaVersion !== 1 || p.workspaceId !== workspaceId || !plan || plan.workspaceId !== workspaceId || !Array.isArray(plan.windows)) throw new OdError("invalid_response");
  if (!["coding_plan", "wallet", "gateway"].includes(p.funding)) throw new OdError("invalid_response");
  const generated = date(p.generatedAt);
  if (!generated || Math.abs(Date.parse(generated) - now) > 60 * MIN) throw new OdError("invalid_response");
  if (!plan.windows.length) throw new OdError(p.funding === "coding_plan" ? "invalid_response" : "no_plan");
  if (plan.windows.length > 8) throw new OdError("invalid_response");
  const windows = plan.windows.map((w) => {
    const limit = credits(w?.limitCredits), left = credits(w?.remainingCredits), used = credits(w?.usedCredits);
    if (limit == null || left == null || used == null || limit <= 0n || left > limit) throw new OdError("invalid_response");
    if (!Number.isSafeInteger(w.durationSeconds) || w.durationSeconds <= 0) throw new OdError("invalid_response");
    const resetsAt = w.resetsAt == null ? null : date(w.resetsAt);
    const windowStart = w.windowStart == null ? null : date(w.windowStart);
    if ((w.resetsAt != null && !resetsAt) || (w.windowStart != null && !windowStart)) throw new OdError("invalid_response");
    return {
      durationSeconds: w.durationSeconds,
      resetMode: ["activity_triggered", "anchored_recurring"].includes(w.resetMode) ? w.resetMode : null,
      remainingPct: remainingPct(left, limit),
      windowStart,
      resetsAt,
    };
  }).sort((a, b) => a.durationSeconds - b.durationSeconds);
  const tier = plan.tier == null ? null : String(plan.tier).toLowerCase();
  if (tier != null && !/^[a-z0-9_-]{1,32}$/.test(tier)) throw new OdError("invalid_response");
  const limiting = windows.reduce((a, b) => (b.remainingPct < a.remainingPct ? b : a));
  return {
    tier,
    funding: p.funding,
    fundingCheck: ["available", "insufficient", "unknown"].includes(p.fundingCheck) ? p.fundingCheck : null,
    generatedAt: generated,
    remainingPct: limiting.remainingPct,
    resetsAt: limiting.resetsAt,
    durationSeconds: limiting.durationSeconds,
    windows,
  };
}

/** Runs `fn` with a decrypted copy of the credential that exists only for the call. */
export async function withCredential(vault, name, fn) {
  let plain;
  try { plain = vault.open(name); } catch { throw new OdError("credential_unreadable"); }
  const home = scratchHome(plain);
  plain.fill(0);
  try { return await fn(home); } finally { dropHome(home); }
}

export function createReader(cfg, { timeoutMs = OD_SCHEDULE.timeoutMs, vault = createVault(cfg) } = {}) {
  return async (profile, { signal, now = () => Date.now() } = {}) => {
    // `od workspace billing preflight` is served by this same funding-check read.
    const run = (home) => runVela(cfg.odQuotaBin, ["billing", "funding-check", "--workspace-id", profile.workspaceId, "--format", "json"], home, { timeoutMs, signal });
    const out = profile.plainHome ? await run(profile.plainHome) : await withCredential(vault, profile.name, run);
    return parsePreflight(out, profile.workspaceId, now());
  };
}

export const LOGIN_MS = 15 * MIN;

export function parseActivation(stdout) {
  const url = /Open this URL to continue:\s*\r?\n\s*(\S+)\s/.exec(stdout)?.[1];
  const code = /^[^\S\r\n]*Code:[^\S\r\n]*([A-Za-z0-9-]{4,32})[^\S\r\n]*\r?\n/im.exec(stdout)?.[1];
  if (!url || !code) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password || url.length > 2048) return null;
    if (u.port || !(u.hostname === "open-design.ai" || u.hostname.endsWith(".open-design.ai"))) return null;
  } catch { return null; }
  return { url, code };
}

/** Starts Vela's device login. Only the activation link and code are passed on. */
export function startDeviceLogin(bin, home, { onActivation, timeoutMs = LOGIN_MS } = {}) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "odq-login-"));
  let child, stop = "", buf = "", err = "", shown = false;
  const kill = (why) => {
    stop ||= why;
    try { process.kill(-child.pid, "SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch {} }
  };
  const done = new Promise((resolve) => {
    try {
      child = spawn(bin, ["login"], { env: velaEnv(home, scratch), cwd: scratch, stdio: ["ignore", "pipe", "pipe"], detached: true, windowsHide: true });
    } catch {
      fs.rmSync(scratch, { recursive: true, force: true });
      resolve({ ok: false, error: "reader_missing" });
      return;
    }
    const timer = setTimeout(() => kill("expired"), timeoutMs);
    timer.unref?.();
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      if (shown) return;
      buf = (buf + d).slice(-8192);
      const a = parseActivation(buf);
      if (a) { shown = true; buf = ""; onActivation?.(a); }
    });
    child.stderr.on("data", (d) => { if (err.length < 4096) err += d; });
    let settled = false;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fs.rmSync(scratch, { recursive: true, force: true });
      resolve(r);
    };
    child.on("error", () => finish({ ok: false, error: "reader_missing" }));
    child.on("close", (code) => {
      if (stop) finish({ ok: false, error: stop });
      else if (code === 0) finish({ ok: true });
      else if (/expired|timed out/i.test(err)) finish({ ok: false, error: "expired" });
      else if (classifyFailure(err) === "rate_limited") finish({ ok: false, error: "rate_limited" });
      else if (/certificate|x509|unknown authority|\btls:/i.test(err)) finish({ ok: false, error: "login_tls" });
      else finish({ ok: false, error: shown ? "login_failed" : "login_unavailable" });
    });
  });
  return { done, cancel: () => { if (child) kill("cancelled"); } };
}

/** Freshness of a stored connection at `now`. */
export function freshness(conn, now, { exhaustedAt = 0 } = {}) {
  if (!conn) return { state: "disconnected", reason: null };
  if (conn.error) return { state: "error", reason: conn.error };
  if (!conn.reading) return { state: "pending", reason: null };
  if (now - conn.okAt > OD_SCHEDULE.staleMs) return { state: "stale", reason: "age" };
  if (conn.reading.windows.some((w) => w.resetsAt && Date.parse(w.resetsAt) <= now)) return { state: "stale", reason: "reset" };
  if (exhaustedAt && exhaustedAt >= conn.okAt) return { state: "stale", reason: "exhausted" };
  return { state: "live", reason: null };
}

const LOGIN_ERRORS = {
  expired: "登入連結已過期，請重新開始",
  login_failed: "OpenDesign 登入未完成，請重新開始",
  login_unavailable: "暫時無法開始 OpenDesign 登入，請稍後再試",
  login_tls: "伺服器無法驗證 OpenDesign 的安全連線，登入尚未開始",
  no_workspace: "此 OpenDesign 帳號沒有可用的工作區",
  cancelled: "已取消登入",
};
const loginText = (c) => LOGIN_ERRORS[c] || OD_ERRORS[c] || LOGIN_ERRORS.login_failed;
const CHOOSE_MS = 10 * MIN;
const LOGIN_GAP_MS = 20e3;
const LOGIN_DAILY = 20;

export function createOdQuota({ cfg, store, ledger, state, quota, reader, vault = createVault(cfg), workspaces = (k) => fetchWorkspaces(k, cfg.odQuotaTestApi ? { api: cfg.odQuotaTestApi } : {}), login = startDeviceLogin, clock = Date.now, random = Math.random }) {
  const enabled = Boolean(cfg.odQuota);
  const dirOk = checkSecretDir(cfg.odQuotaDir, cfg.dataDir);
  const ready = enabled && dirOk && vault.ready;
  const read = reader || createReader(cfg, { vault });
  const abort = new AbortController();
  let busy = null;
  let closed = false;
  let session = null;
  if (ready) sweepScratch();

  const load = () => {
    const d = store.doc(DOC, EMPTY);
    d.accounts ||= {}; d.limits ||= {}; d.global ||= { ...EMPTY.global };
    d.rejected ||= {};
    for (const l of Object.values(d.limits)) {
      if (!("paused" in l)) continue;
      const i = String(l.paused || "").indexOf(":");
      if (i > 0) d.rejected[l.paused.slice(0, i)] = l.paused.slice(i + 1);
      delete l.paused;
    }
    return d;
  };
  const save = (d) => { if (!closed) store.putDoc(DOC, d); };
  const audit = (operator, action, target, detail, ok = true) => { if (!closed) store.audit({ operator, action, target, ok, detail }); };
  const profile = (name) => (dirOk ? inspectProfile(cfg.odQuotaDir, name) : { name, ok: false, error: "credential_insecure" });
  const account = (accId) => {
    const a = state().accounts.find((x) => x.id === accId && !x.deleted);
    if (!a) throw new HttpError(404, "not_found", "找不到上游帳號");
    return a;
  };
  const binding = (acc, prints = ledger.channelKeyPrints()) => (acc.channelId ? `${acc.channelId}:${prints.get(acc.channelId) || ""}` : "none");
  const requireEnabled = () => {
    if (!enabled) throw new HttpError(409, "od_quota_disabled", "伺服器尚未啟用 OpenDesign 即時額度讀取");
    if (!dirOk) throw new HttpError(409, "od_quota_dir", "憑證目錄位置不安全，已停止讀取");
    if (!vault.ready) throw new HttpError(409, "od_quota_key", "伺服器尚未設定 CD_ADMIN_SECRET_KEY，無法加密保存憑證");
  };
  const workspaceOf = (conn) => conn.workspaceId || profile(conn.profile).workspaceId || "";
  const limitKey = (conn) => `ws:${workspaceOf(conn) || conn.profile}`;
  /** A rejection belongs to one credential revision, even when a workspace is shared. */
  const rejected = (d, p) => Boolean(p.ok && d.rejected[p.name] === p.revision);

  function limitOf(d, key, now) {
    const l = (d.limits[key] ||= { lastAt: 0, nextAt: 0, failures: 0, day: "", count: 0 });
    const day = dayKey(Math.floor(now / 1000));
    if (l.day !== day) { l.day = day; l.count = 0; }
    return l;
  }

  /** Why a read cannot start now, or null. */
  function blocked(d, key, p, now, manual) {
    const l = limitOf(d, key, now);
    if (d.global.pauseUntil > now) return { code: "paused", until: d.global.pauseUntil };
    if (rejected(d, p)) return { code: "auth", until: 0 };
    if (l.count >= OD_SCHEDULE.dailyCap) return { code: "cap", until: 0 };
    const spacing = d.global.lastAt ? d.global.lastAt + OD_SCHEDULE.spacingMs : 0;
    if (manual) {
      const until = Math.max(l.lastAt ? l.lastAt + OD_SCHEDULE.manualCooldownMs : 0, spacing, l.failures ? l.nextAt : 0);
      if (until > now) return { code: "cooldown", until };
      return null;
    }
    const until = Math.max(l.nextAt, spacing);
    return until > now ? { code: "wait", until } : null;
  }

  const BLOCK_TEXT = {
    paused: "OpenDesign 讀取已暫停一段時間，以免過度請求",
    auth: "此登入已被 OpenDesign 拒絕，請重新登入",
    cap: "此帳號今日的讀取次數已達上限",
    cooldown: "讀取過於頻繁，請稍後再試",
  };

  function calibrate(accId, reading, at) {
    const acc = state().accounts.find((x) => x.id === accId && !x.deleted);
    if (!acc || !quota?.observeLive) return;
    // A reading from a different plan would skew this account's estimate.
    const tiers = state().pools.find((p) => p.id === acc.poolId)?.tiers;
    if (reading.tier && reading.tier !== acc.tier && tiers?.[reading.tier]) return;
    try { quota.observeLive(acc, reading, at); } catch {
      console.warn(JSON.stringify({ level: "warn", job: "od_quota", account: accId, error: "calibration" }));
    }
  }

  function reserve(d, key, now) {
    const l = limitOf(d, key, now);
    // Reserve the slot before reading so a restart cannot repeat it.
    l.lastAt = now;
    l.count += 1;
    l.nextAt = now + OD_SCHEDULE.intervalMs;
    d.global.lastAt = now;
  }

  function settle(after, key, p, reading, code, end) {
    const lim = limitOf(after, key, end);
    if (reading) {
      Object.assign(lim, { failures: 0, nextAt: end + OD_SCHEDULE.intervalMs + Math.floor(random() * OD_SCHEDULE.jitterMs) });
      after.global.failures = 0;
      return;
    }
    if (PAUSING.has(code)) {
      after.rejected[p.name] = p.revision;
      // Another credential on the same workspace may take over this read.
      const other = Object.values(after.accounts).some((c) => c.profile !== p.name && limitKey(c) === key && !rejected(after, profile(c.profile)));
      if (other) lim.nextAt = end;
      return;
    }
    lim.failures += 1;
    lim.nextAt = end + Math.min(OD_SCHEDULE.backoffMaxMs, OD_SCHEDULE.intervalMs * 2 ** lim.failures);
    if (code === "rate_limited") after.global.pauseUntil = end + OD_SCHEDULE.rateLimitPauseMs;
    else if (!LOCAL.has(code) && code !== "no_plan") {
      after.global.failures += 1;
      if (after.global.failures >= OD_SCHEDULE.outageFailures) {
        after.global.pauseUntil = end + OD_SCHEDULE.outagePauseMs;
        after.global.failures = 0;
      }
    }
  }

  async function attempt(accId, manual) {
    const d = load();
    const conn = d.accounts[accId];
    if (!conn) throw new HttpError(409, "od_quota_disconnected", "此帳號尚未連接 OpenDesign");
    const acc = account(accId);
    const now = clock();
    if (conn.binding !== binding(acc)) {
      conn.error = "channel_changed"; conn.errorAt = now; save(d);
      return;
    }
    const p = profile(conn.profile);
    if (!p.ok) {
      conn.error = p.error; conn.errorAt = now; save(d);
      return;
    }
    conn.workspaceId = p.workspaceId;
    const key = limitKey(conn);
    const l = limitOf(d, key, now);
    if (conn.revision && conn.revision !== p.revision) {
      // A replaced credential may belong to another OpenDesign account.
      delete d.rejected[p.name];
      Object.assign(l, { failures: 0, nextAt: 0 });
      conn.reading = null; conn.okAt = 0; conn.error = null; conn.errorAt = 0;
      quota?.forgetLive?.(acc);
    }
    conn.revision = p.revision;
    const b = blocked(d, key, p, now, manual);
    if (b) {
      if (b.code === "auth") { conn.error ||= "auth"; conn.errorAt ||= now; }
      save(d);
      if (manual) throw new HttpError(429, `od_quota_${b.code}`, BLOCK_TEXT[b.code] || BLOCK_TEXT.cooldown, { retryAt: b.until ? iso(b.until) : null });
      return;
    }
    reserve(d, key, now);
    conn.triedAt = now;
    save(d);

    let reading = null, code = null;
    try {
      reading = await read(p, { signal: abort.signal, now: clock });
    } catch (e) {
      code = e instanceof OdError ? e.code : "unavailable";
    }
    if (closed) return;
    const after = load();
    const end = clock();
    const cur = after.accounts[accId];
    const same = cur && cur.id === conn.id;
    settle(after, key, p, reading, code, end);
    const updated = [];
    if (reading) {
      if (same) { Object.assign(cur, { reading, okAt: end, error: null, errorAt: 0 }); updated.push(accId); }
      // Accounts sharing a workspace share one read.
      for (const [other, c] of Object.entries(after.accounts)) {
        if (other === accId || workspaceOf(c) !== p.workspaceId || c.error === "channel_changed") continue;
        const op = profile(c.profile);
        if (!op.ok || c.revision !== op.revision || rejected(after, op)) continue;
        Object.assign(c, { reading, okAt: end, triedAt: now, error: null, errorAt: 0 });
        updated.push(other);
      }
    } else {
      if (same) Object.assign(cur, { error: code, errorAt: end });
      console.warn(JSON.stringify({ level: "warn", job: "od_quota", account: accId, error: code }));
      if (PAUSING.has(code)) audit("system", "account.od_rejected", accId, { error: code }, false);
    }
    save(after);
    for (const id of updated) calibrate(id, reading, end);
  }

  async function exclusive(fn) {
    if (busy) throw new HttpError(409, "od_quota_busy", "正在讀取另一個帳號，請稍後再試");
    busy = fn();
    try { return await busy; } finally { busy = null; }
  }

  /** Reads at most one due account. Called once a minute. */
  async function tick() {
    if (!ready || busy || closed) return null;
    const d = load();
    const now = clock();
    const accounts = new Map(state().accounts.filter((a) => !a.deleted).map((a) => [a.id, a]));
    let dirty = false;
    for (const accId of Object.keys(d.accounts)) if (!accounts.has(accId)) { delete d.accounts[accId]; dirty = true; }
    if (dirty) save(d);
    if (d.global.pauseUntil > now || (d.global.lastAt && now - d.global.lastAt < OD_SCHEDULE.spacingMs)) return null;
    const prints = ledger.channelKeyPrints();
    const due = [];
    for (const [accId, conn] of Object.entries(d.accounts)) {
      const acc = accounts.get(accId);
      if (acc.archived) continue;
      const p = profile(conn.profile);
      const local = conn.binding !== binding(acc, prints) ? "channel_changed" : p.ok ? null : p.error;
      if (local) {
        if (conn.error !== local) { conn.error = local; conn.errorAt = now; dirty = true; }
        continue;
      }
      if (conn.workspaceId !== p.workspaceId) { conn.workspaceId = p.workspaceId; dirty = true; }
      const key = limitKey(conn);
      const l = limitOf(d, key, now);
      const replaced = conn.revision && conn.revision !== p.revision;
      if (replaced) { if (l.count < OD_SCHEDULE.dailyCap) due.push([0, accId]); continue; }
      if (LOCAL.has(conn.error) && !PAUSING.has(conn.error)) { conn.error = null; conn.errorAt = 0; dirty = true; }
      if (blocked(d, key, p, now, false)) continue;
      due.push([l.nextAt, accId]);
    }
    if (dirty) save(d);
    if (!due.length) return null;
    due.sort((a, b) => a[0] - b[0]);
    const accId = due[0][1];
    await exclusive(() => attempt(accId, false));
    return accId;
  }

  /** Other accounts already reading this workspace. */
  function sharing(d, workspaceId, accId) {
    return Object.entries(d.accounts)
      .filter(([id, c]) => id !== accId && workspaceOf(c) === workspaceId)
      .map(([id]) => state().accounts.find((x) => x.id === id && !x.deleted))
      .filter(Boolean)
      .map((a) => ({ id: a.id, label: a.label }));
  }

  function checkDuplicate(d, workspaceId, accId, force) {
    const others = sharing(d, workspaceId, accId);
    if (others.length && !force) throw new HttpError(409, "workspace_shared", `此 OpenDesign 工作區已連接到「${others.map((o) => o.label).join("、")}」。兩個帳號會顯示相同的額度，通常表示選錯了帳號。`);
  }

  const forgetting = new Set();
  async function forget(name) {
    if (!dirOk || !PROFILE_RE.test(name || "") || forgetting.has(name)) return;
    const d = load();
    if (Object.values(d.accounts).some((c) => c.profile === name)) return;
    if (d.rejected[name]) { delete d.rejected[name]; save(d); }
    forgetting.add(name);
    try {
      try { await withCredential(vault, name, (home) => runVela(cfg.odQuotaBin, ["logout"], home, { timeoutMs: 10e3 })); } catch {}
      vault.remove(name);
    } finally { forgetting.delete(name); }
  }

  function attach(d, acc, name, p, by, now) {
    const prev = d.accounts[acc.id];
    d.accounts[acc.id] = { id: randomBytes(6).toString("hex"), profile: name, workspaceId: p.workspaceId, binding: binding(acc), revision: p.revision, connectedAt: now, by, reading: null, okAt: 0, triedAt: 0, error: null, errorAt: 0 };
    if (prev && workspaceOf(prev) !== p.workspaceId) quota?.forgetLive?.(acc);
    return prev?.profile;
  }

  /** Links a credential that was stored with the server CLI. */
  async function connect(accId, name, by, { force = false } = {}) {
    requireEnabled();
    const acc = account(accId);
    if (acc.archived) throw bad("account_archived", "已封存的帳號不能連接");
    if (!PROFILE_RE.test(String(name || ""))) throw bad("invalid_profile", "憑證名稱無效");
    if (forgetting.has(name)) throw new HttpError(409, "od_credential_missing", OD_ERRORS.credential_missing);
    const p = profile(name);
    if (!p.ok) throw bad(`od_${p.error}`, OD_ERRORS[p.error]);
    const d = load();
    for (const [other, c] of Object.entries(d.accounts)) {
      if (other === accId || c.profile !== name) continue;
      const o = state().accounts.find((x) => x.id === other && !x.deleted);
      if (o) throw bad("profile_taken", `此憑證已連接到「${o.label}」`);
    }
    checkDuplicate(d, p.workspaceId, accId, force);
    if (busy) throw new HttpError(409, "od_quota_busy", "正在讀取另一個帳號，請稍後再試");
    const now = clock();
    const key = `ws:${p.workspaceId}`;
    const l = limitOf(d, key, now);
    if (rejected(d, p)) throw new HttpError(409, "od_quota_auth", BLOCK_TEXT.auth);
    delete d.rejected[name];
    const prev = attach(d, acc, name, p, by, now);
    // The first read waits for the cooldown, then the scheduler picks it up.
    if (!l.failures) l.nextAt = l.lastAt ? Math.max(now, l.lastAt + OD_SCHEDULE.manualCooldownMs) : now;
    save(d);
    if (prev && prev !== name) await forget(prev);
    if (!blocked(load(), key, p, now, true)) await exclusive(() => attempt(accId, true));
    return view(accId);
  }

  async function disconnect(accId) {
    if (session?.accId === accId) endLogin(session, "cancelled");
    const d = load();
    const conn = d.accounts[accId];
    if (!conn) return { ok: true };
    delete d.accounts[accId];
    save(d);
    await forget(conn.profile);
    return { ok: true };
  }

  async function refresh(accId) {
    requireEnabled();
    const acc = account(accId);
    if (acc.archived) throw bad("account_archived", "已封存的帳號不會讀取");
    await exclusive(() => attempt(accId, true));
    return view(accId);
  }

  // ---- Device login inside the console ----

  const ACTIVE = new Set(["starting", "waiting", "listing", "choose", "saving"]);

  function loginView(s) {
    const d = load();
    return {
      loginId: s.id,
      state: s.state,
      url: s.state === "waiting" ? s.url : null,
      code: s.state === "waiting" ? s.code : null,
      expiresAt: ACTIVE.has(s.state) ? iso(s.expiresAt) : null,
      account: s.account || "",
      workspaces: s.state === "choose" ? s.workspaces.map((w) => ({ ...w, sharedWith: sharing(d, w.id, s.accId).map((o) => o.label) })) : [],
      listError: s.state === "choose" && s.listError ? loginText(s.listError) : null,
      error: s.error ? { code: s.error, text: s.errorText || loginText(s.error) } : null,
      quota: s.state === "done" ? view(s.accId) : null,
    };
  }

  function release(s, { revoke = true } = {}) {
    clearTimeout(s.timer);
    const home = s.home;
    s.home = null;
    if (!home) return;
    if (revoke && s.signedIn && !closed) {
      runVela(cfg.odQuotaBin, ["logout"], home, { timeoutMs: 10e3 }).catch(() => {}).finally(() => dropHome(home));
    } else dropHome(home);
  }

  function endLogin(s, error) {
    if (!ACTIVE.has(s.state)) return;
    s.state = error === "cancelled" ? "cancelled" : error === "expired" ? "expired" : "failed";
    s.error = error;
    s.errorText = null;
    s.url = s.code = null;
    if (s.child) {
      const child = s.child, home = s.home;
      s.child = s.home = null;
      clearTimeout(s.timer);
      child.cancel();
      child.done.finally(() => dropHome(home));
    }
    // finishLogin releases the credential once its read has stopped.
    if (s.reading) { clearTimeout(s.timer); s.reading.abort(); }
    else release(s);
    if (error !== "cancelled") audit(s.by, "account.od_login_failed", s.accId, { error }, false);
  }

  function arm(s, ms) {
    clearTimeout(s.timer);
    s.expiresAt = clock() + ms;
    s.timer = setTimeout(() => endLogin(s, "expired"), ms);
    s.timer.unref?.();
  }

  async function listFor(s) {
    s.state = "listing";
    const cred = readVelaConfig(s.home);
    if (!cred) return endLogin(s, "login_failed");
    s.account = cred.account;
    let r;
    try { r = await workspaces(cred.controlKey); } catch { r = { ok: false, error: "unavailable" }; }
    if (s.state !== "listing") return;
    if (!r.ok && r.error === "auth") return endLogin(s, "auth");
    if (!r.ok && r.error === "rate_limited") {
      const d = load();
      d.global.pauseUntil = clock() + OD_SCHEDULE.rateLimitPauseMs;
      save(d);
      return endLogin(s, "rate_limited");
    }
    if (r.ok && !r.items.length) return endLogin(s, "no_workspace");
    s.workspaces = r.ok ? r.items : [];
    s.listError = r.ok ? null : r.error;
    s.state = "choose";
    arm(s, CHOOSE_MS);
    if (s.workspaces.length === 1 && !sharing(load(), s.workspaces[0].id, s.accId).length) {
      try { await finishLogin(s.accId, s.id, s.by, { workspaceId: s.workspaces[0].id }); } catch (e) {
        if (s.state === "choose") { s.error = e.odCode || (e instanceof HttpError ? e.code : "unavailable"); s.errorText = !e.odCode && e instanceof HttpError ? e.message : null; }
      }
    }
  }

  function ownLogin(accId, loginId, by) {
    const s = session;
    if (!s || s.accId !== accId || s.id !== loginId || s.by !== by) throw new HttpError(404, "od_login_missing", "找不到這次登入，請重新開始");
    return s;
  }

  async function startLogin(accId, by) {
    requireEnabled();
    const acc = account(accId);
    if (acc.archived) throw bad("account_archived", "已封存的帳號不能連接");
    const now = clock();
    if (session && ACTIVE.has(session.state)) {
      if (session.by !== by || session.accId !== accId) throw new HttpError(409, "od_login_busy", "另一個 OpenDesign 登入正在進行，請先完成或取消");
      return loginView(session);
    }
    const d = load();
    if (d.global.pauseUntil > now) throw new HttpError(429, "od_quota_paused", BLOCK_TEXT.paused, { retryAt: iso(d.global.pauseUntil) });
    const day = dayKey(Math.floor(now / 1000));
    const g = (d.logins ||= { lastAt: 0, day, count: 0 });
    if (g.day !== day) { g.day = day; g.count = 0; }
    if (g.count >= LOGIN_DAILY) throw new HttpError(429, "od_login_cap", "今日的 OpenDesign 登入次數已達上限");
    if (g.lastAt && now - g.lastAt < LOGIN_GAP_MS) throw new HttpError(429, "od_login_cooldown", "請稍候片刻再開始新的登入", { retryAt: iso(g.lastAt + LOGIN_GAP_MS) });
    g.lastAt = now; g.count += 1;
    save(d);

    const s = { id: randomBytes(12).toString("hex"), accId, by, state: "starting", home: scratchHome(), workspaces: [], error: null, signedIn: false };
    session = s;
    arm(s, LOGIN_MS);
    let activated;
    const shown = new Promise((r) => { activated = r; });
    s.child = login(cfg.odQuotaBin, s.home, {
      timeoutMs: LOGIN_MS,
      onActivation: ({ url, code }) => {
        if (s.state !== "starting") return;
        Object.assign(s, { state: "waiting", url, code });
        activated();
      },
    });
    const child = s.child;
    child.done.then(async (r) => {
      activated();
      if (s.child !== child) return;
      s.child = null;
      if (!ACTIVE.has(s.state)) return;
      if (!r.ok) return endLogin(s, r.error);
      s.signedIn = true;
      s.url = s.code = null;
      await listFor(s);
    }).catch(() => endLogin(s, "login_failed"));
    let t;
    await Promise.race([shown, new Promise((r) => { t = setTimeout(r, 15e3); t.unref?.(); })]);
    clearTimeout(t);
    return loginView(s);
  }

  const loginStatus = (accId, loginId, by) => loginView(ownLogin(accId, loginId, by));

  async function relistLogin(accId, loginId, by) {
    const s = ownLogin(accId, loginId, by);
    if (s.state !== "choose" || !s.listError) throw new HttpError(409, "od_login_state", "目前不需要重新讀取工作區");
    if (s.relisted && clock() - s.relisted < 10e3) throw new HttpError(429, "od_login_cooldown", "請稍候片刻再試");
    s.relisted = clock();
    s.error = null;
    s.errorText = null;
    await listFor(s);
    return loginView(s);
  }

  function cancelLogin(accId, loginId, by) {
    const s = ownLogin(accId, loginId, by);
    if (s.state === "saving") {
      // A save already under way may finish; a failed one is not offered again.
      s.abandoned = true;
      return loginView(s);
    }
    endLogin(s, "cancelled");
    return loginView(s);
  }

  async function finishLogin(accId, loginId, by, { workspaceId, force = false } = {}) {
    requireEnabled();
    const s = ownLogin(accId, loginId, by);
    if (s.state !== "choose") throw new HttpError(409, "od_login_state", "這次登入已結束或尚未完成");
    const acc = account(accId);
    if (acc.archived) throw bad("account_archived", "已封存的帳號不能連接");
    let ws = s.workspaces.find((w) => w.id === workspaceId);
    if (!ws && s.listError && WORKSPACE_RE.test(String(workspaceId || ""))) ws = { id: workspaceId, name: "", type: "" };
    if (!ws) throw bad("invalid_workspace", "請選擇工作區");
    const d = load();
    checkDuplicate(d, ws.id, accId, force);
    const now = clock();
    const key = `ws:${ws.id}`;
    const l = limitOf(d, key, now);
    if (d.global.pauseUntil > now) throw new HttpError(429, "od_quota_paused", BLOCK_TEXT.paused, { retryAt: iso(d.global.pauseUntil) });
    if (l.count >= OD_SCHEDULE.dailyCap) throw new HttpError(429, "od_quota_cap", BLOCK_TEXT.cap);
    if (s.triedAt && now - s.triedAt < 10e3) throw new HttpError(429, "od_login_cooldown", "請稍候片刻再試");
    if (busy) throw new HttpError(409, "od_quota_busy", "正在讀取另一個帳號，請稍後再試");
    s.state = "saving";
    s.error = null;
    s.errorText = null;
    s.triedAt = now;
    clearTimeout(s.timer);
    reserve(d, key, now);
    save(d);
    const retry = () => {
      if (s.abandoned) { endLogin(s, "cancelled"); return; }
      s.state = "choose";
      arm(s, CHOOSE_MS);
    };
    let reading, failure;
    s.reading = new AbortController();
    try {
      const signal = AbortSignal.any([abort.signal, s.reading.signal]);
      reading = await exclusive(() => read({ name: "", workspaceId: ws.id, plainHome: s.home }, { signal, now: clock }));
    } catch (e) {
      failure = e instanceof OdError ? e.code : "unavailable";
    }
    s.reading = null;
    if (failure === "rate_limited" && !closed) { const x = load(); x.global.pauseUntil = clock() + OD_SCHEDULE.rateLimitPauseMs; save(x); }
    if (closed || s.state !== "saving") {
      release(s, { revoke: !closed });
      dropHome(s.leftover);
      return closed ? { loginId: s.id, state: "cancelled", workspaces: [], error: { code: "cancelled", text: loginText("cancelled") } } : loginView(s);
    }
    if (failure) {
      if (failure === "auth" || failure === "rate_limited") {
        endLogin(s, failure);
        return loginView(s);
      }
      retry();
      if (s.state !== "choose") return loginView(s);
      s.error = failure;
      s.errorText = null;
      throw Object.assign(new HttpError(422, `od_${failure}`, OD_ERRORS[failure]), { odCode: failure });
    }
    const target = state().accounts.find((x) => x.id === accId && !x.deleted && !x.archived);
    if (!target) { endLogin(s, "cancelled"); return loginView(s); }
    const cred = readVelaConfig(s.home);
    if (!cred) { endLogin(s, "login_failed"); return loginView(s); }
    const name = `od-${randomBytes(6).toString("hex")}`;
    try {
      vault.save(name, cred.raw, { workspaceId: ws.id, workspaceName: ws.name, workspaceType: ws.type, account: cred.account });
    } catch {
      vault.remove(name);
      retry();
      if (s.state !== "choose") return loginView(s);
      throw new HttpError(500, "od_store_failed", "無法把憑證保存到伺服器，請檢查憑證目錄的權限");
    }
    const end = clock();
    const after = load();
    const p = profile(name);
    const prev = attach(after, target, name, p, by, end);
    settle(after, key, p, reading, null, end);
    Object.assign(after.accounts[accId], { reading, okAt: end, triedAt: now });
    save(after);
    s.state = "done";
    release(s, { revoke: false });
    audit(by, "account.od_connect", accId, { workspaceId: ws.id, workspace: ws.name || ws.id, tier: reading.tier, shared: sharing(after, ws.id, accId).length > 0 });
    calibrate(accId, reading, end);
    if (prev && prev !== name) await forget(prev);
    return loginView(s);
  }

  function view(accId, { d = load(), now = clock(), estimate = null, prints } = {}) {
    const conn = d.accounts[accId];
    if (!conn) return { connected: false, state: "disconnected" };
    const acc = state().accounts.find((x) => x.id === accId);
    const p = profile(conn.profile);
    let c = conn;
    if (acc && conn.binding !== binding(acc, prints)) c = { ...conn, error: "channel_changed" };
    else if (!p.ok) c = { ...conn, error: p.error };
    else if (conn.revision && conn.revision !== p.revision) c = { ...conn, reading: null, okAt: 0, error: null, errorAt: 0 };
    const exhaustedAt = estimate?.state === "exhausted" && conn.reading?.remainingPct > 0 ? Date.parse(estimate.exhaustedAt || "") || Infinity : 0;
    const f = enabled ? freshness(c, now, { exhaustedAt }) : { state: "off", reason: null };
    if (!enabled) c = { ...conn, error: null };
    const l = d.limits[limitKey(conn)] || {};
    const r = c.reading;
    const paused = rejected(d, p);
    const nextAt = paused || c.error === "channel_changed" || !enabled || !p.ok || !acc || acc.archived ? 0 : Math.max(l.nextAt || 0, d.global.pauseUntil || 0);
    const refreshAt = Math.max(l.lastAt ? l.lastAt + OD_SCHEDULE.manualCooldownMs : 0, l.failures ? l.nextAt || 0 : 0, d.global.pauseUntil || 0);
    const ws = workspaceOf(conn);
    return {
      connected: true,
      profile: conn.profile,
      account: p.account || "",
      workspace: p.workspaceName || ws,
      workspaceType: p.workspaceType || "",
      sharedWith: ws ? sharing(d, ws, accId).map((o) => o.label) : [],
      state: f.state,
      reason: f.reason,
      error: c.error ? { code: c.error, text: OD_ERRORS[c.error] || OD_ERRORS.unavailable, at: c.errorAt ? iso(c.errorAt) : null } : null,
      paused,
      remainingPct: r ? r.remainingPct : null,
      resetsAt: r?.resetsAt || null,
      durationSeconds: r?.durationSeconds || null,
      tier: r?.tier || null,
      funding: r?.funding || null,
      fundingCheck: r?.fundingCheck || null,
      windows: r?.windows || [],
      lastSuccessAt: c.okAt ? iso(c.okAt) : null,
      lastAttemptAt: conn.triedAt ? iso(conn.triedAt) : null,
      nextAt: nextAt ? iso(Math.max(nextAt, now)) : null,
      refreshAt: refreshAt > now ? iso(refreshAt) : null,
      connectedAt: iso(conn.connectedAt),
    };
  }

  /** Attaches the live reading and the figure to show to each account in the upstream view. */
  function decorate(accounts) {
    const d = load();
    const now = clock();
    const prints = Object.keys(d.accounts).length ? ledger.channelKeyPrints() : new Map();
    const pools = state().pools;
    const tiersOf = (a) => pools.find((p) => p.id === a.poolId)?.tiers;
    for (const a of accounts) {
      const e = a.estimate;
      const live = view(a.id, { d, now, estimate: e, prints });
      a.liveQuota = live;
      if (live.state === "live") {
        a.quota = { source: "live", remainingPct: live.remainingPct, resetsAt: live.resetsAt, durationSeconds: live.durationSeconds };
        e.alerts = e.alerts.filter((x) => !["low", "overflow", "low_confidence"].includes(x.code));
        if (e.state !== "exhausted") {
          if (live.remainingPct === 0) e.alerts.unshift(live.funding === "wallet" ? { code: "overflow", level: "critical", text: "即時額度已用完，正在使用錢包" } : { code: "exhausted", level: "critical", text: "即時額度已用完" });
          else if (live.remainingPct <= LOCKED.lowRemainingPct) e.alerts.unshift({ code: "low", level: "critical", text: `即時剩餘 ${live.remainingPct.toFixed(1)}%` });
        }
        if (live.tier && live.tier !== a.tier && tiersOf(a)?.[live.tier]) e.alerts.push({ code: "tier_mismatch", level: "warning", text: `OpenDesign 方案為 ${live.tier}，與設定不符` });
      } else {
        const short = e.limiting === "short" && e.short;
        a.quota = { source: "estimate", remainingPct: e.remainingPct, resetsAt: (short ? e.short.resetsAt : e.resetsAt) || null, durationSeconds: short ? 5 * 3600 : null };
        if (!a.archived && enabled && live.state === "error" && DEAD_CREDENTIAL.has(live.error.code)) e.alerts.push({ code: "od_credential", level: "warning", text: live.error.text });
        else if (!a.archived && live.state === "error") e.alerts.push({ code: "od_quota", level: "warning", text: `即時額度讀取失敗：${live.error.text}` });
        else if (!a.archived && live.state === "stale" && live.reason === "age") e.alerts.push({ code: "od_quota", level: "warning", text: "即時額度讀數已過期" });
      }
      if (enabled && !a.archived && live.sharedWith?.length) e.alerts.push({ code: "od_shared", level: "warning", text: `與「${live.sharedWith.join("、")}」共用同一個 OpenDesign 工作區` });
    }
    return accounts;
  }

  function status({ profiles = false } = {}) {
    const out = { enabled, ready, problem: !enabled || ready ? null : !dirOk ? "憑證目錄位置不安全，已停止讀取。請將 CD_OD_QUOTA_DIR 設在程式庫與營運台資料目錄以外。" : "伺服器尚未設定 CD_ADMIN_SECRET_KEY，無法加密保存憑證。", intervalMinutes: OD_SCHEDULE.intervalMs / MIN, staleMinutes: OD_SCHEDULE.staleMs / MIN, cooldownMinutes: OD_SCHEDULE.manualCooldownMs / MIN };
    if (!profiles) return out;
    const d = load();
    const used = new Set(Object.values(d.accounts).map((c) => c.profile));
    out.profiles = ready ? listProfiles(cfg.odQuotaDir).filter((p) => p.ok && !used.has(p.name) && !forgetting.has(p.name)).map((p) => ({ name: p.name, account: p.account, workspace: p.workspaceName || p.workspaceId })) : [];
    return out;
  }

  function close() {
    closed = true;
    if (session) {
      const s = session;
      s.state = "cancelled";
      s.child?.cancel();
      s.child = null;
      s.leftover = s.reading ? s.home : null;
      release(s, { revoke: false });
    }
    abort.abort();
  }

  return { enabled, tick, connect, disconnect, refresh, view, decorate, status, close, startLogin, loginStatus, relistLogin, cancelLogin, finishLogin };
}
