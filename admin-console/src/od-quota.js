import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { APP_ROOT, LOCKED } from "./config.js";
import { HttpError, bad, dayKey, iso } from "./util.js";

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
  auth: "OpenDesign 登入已失效或沒有權限，請在伺服器重新登入",
  rate_limited: "OpenDesign 暫時限制讀取次數",
  timeout: "讀取 OpenDesign 逾時",
  unavailable: "暫時無法讀取 OpenDesign",
  invalid_response: "OpenDesign 回傳的額度資料無法辨識",
  no_plan: "此 OpenDesign 工作區沒有 Coding Plan 額度",
  credential_missing: "伺服器上找不到此登入憑證",
  credential_insecure: "伺服器上的憑證檔權限不安全，已停止讀取",
  workspace_missing: "此憑證尚未設定 OpenDesign 工作區",
  reader_missing: "伺服器上找不到 OpenDesign 讀取工具",
  channel_changed: "綁定的渠道或上游金鑰已變更，請重新連接",
});
const PAUSING = new Set(["auth"]);
const LOCAL = new Set(["credential_missing", "credential_insecure", "workspace_missing", "reader_missing", "channel_changed"]);

export class OdError extends Error {
  constructor(code) {
    super(OD_ERRORS[code] || OD_ERRORS.unavailable);
    this.code = OD_ERRORS[code] ? code : "unavailable";
  }
}

export const PROFILE_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const WORKSPACE_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

const inside = (parent, child) => {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

function realish(p) {
  const abs = path.resolve(p);
  try { return fs.realpathSync(abs); } catch {
    const up = path.dirname(abs);
    return up === abs ? abs : path.join(realish(up), path.basename(abs));
  }
}

/** Credentials must stay out of the repository and out of the backed-up console data. */
export function checkSecretDir(dir, dataDir) {
  const d = realish(dir);
  const app = realish(APP_ROOT);
  if (inside(app, d) || (dataDir && inside(realish(dataDir), d))) return false;
  for (let p = d; ; p = path.dirname(p)) {
    if (fs.existsSync(path.join(p, ".git"))) return false;
    if (path.dirname(p) === p) return true;
  }
}

const privateMode = (st) => (st.mode & 0o077) === 0;

function lstat(p) {
  try { return fs.lstatSync(p); } catch { return null; }
}

/** Inspects one credential profile without opening the credential file. */
export function inspectProfile(dir, name) {
  if (!PROFILE_RE.test(String(name || ""))) return { name, ok: false, error: "credential_missing" };
  const root = lstat(dir);
  const home = path.join(dir, name);
  const h = lstat(home);
  const c = lstat(path.join(home, "config.json"));
  if (!root || !h || !c) return { name, ok: false, error: "credential_missing" };
  if (!root.isDirectory() || !h.isDirectory() || !c.isFile() || ![root, h, c].every(privateMode)) return { name, ok: false, error: "credential_insecure" };
  const revision = `${c.ino}:${c.mtimeMs}:${c.size}`;
  const metaPath = path.join(home, "workspace.json");
  const m = lstat(metaPath);
  let workspaceId = "";
  if (m?.isFile()) {
    try { workspaceId = String(JSON.parse(fs.readFileSync(metaPath, "utf8")).workspaceId || ""); } catch {}
  }
  if (!WORKSPACE_RE.test(workspaceId)) return { name, ok: false, error: "workspace_missing", home, revision };
  return { name, ok: true, home, workspaceId, revision: `${revision}:${workspaceId}` };
}

export function listProfiles(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.filter((n) => PROFILE_RE.test(n)).sort().map((n) => inspectProfile(dir, n));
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

export function createReader(cfg, { timeoutMs = OD_SCHEDULE.timeoutMs } = {}) {
  return async (profile, { signal, now = () => Date.now() } = {}) => {
    // `od workspace billing preflight` is served by this same funding-check read.
    const out = await runVela(cfg.odQuotaBin, ["billing", "funding-check", "--workspace-id", profile.workspaceId, "--format", "json"], profile.home, { timeoutMs, signal });
    return parsePreflight(out, profile.workspaceId, now());
  };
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

export function createOdQuota({ cfg, store, ledger, state, reader, clock = Date.now, random = Math.random }) {
  const enabled = Boolean(cfg.odQuota);
  const dirOk = enabled && checkSecretDir(cfg.odQuotaDir, cfg.dataDir);
  const read = reader || createReader(cfg);
  const abort = new AbortController();
  let busy = null;
  let closed = false;

  const load = () => {
    const d = store.doc(DOC, EMPTY);
    d.accounts ||= {}; d.limits ||= {}; d.global ||= { ...EMPTY.global };
    return d;
  };
  const save = (d) => { if (!closed) store.putDoc(DOC, d); };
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
  };

  function limitOf(d, name, now) {
    const l = (d.limits[name] ||= { lastAt: 0, nextAt: 0, failures: 0, day: "", count: 0, paused: "" });
    const day = dayKey(Math.floor(now / 1000));
    if (l.day !== day) { l.day = day; l.count = 0; }
    return l;
  }

  /** Why a read cannot start now, or null. */
  function blocked(d, name, p, now, manual) {
    const l = limitOf(d, name, now);
    if (d.global.pauseUntil > now) return { code: "paused", until: d.global.pauseUntil };
    if (l.paused && l.paused === p.revision) return { code: "auth", until: 0 };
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
    auth: "此憑證已被 OpenDesign 拒絕，請先在伺服器重新登入",
    cap: "此帳號今日的讀取次數已達上限",
    cooldown: "讀取過於頻繁，請稍後再試",
  };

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
    const l = limitOf(d, conn.profile, now);
    if ((l.paused && l.paused !== p.revision) || (conn.revision && conn.revision !== p.revision)) Object.assign(l, { paused: "", failures: 0, nextAt: 0 });
    if (conn.revision && conn.revision !== p.revision) {
      // A replaced credential may belong to another OpenDesign account.
      conn.reading = null; conn.okAt = 0; conn.error = null; conn.errorAt = 0;
    }
    conn.revision = p.revision;
    const b = blocked(d, conn.profile, p, now, manual);
    if (b) {
      if (b.code === "auth") { conn.error = "auth"; conn.errorAt ||= now; }
      save(d);
      if (manual) throw new HttpError(429, `od_quota_${b.code}`, BLOCK_TEXT[b.code] || BLOCK_TEXT.cooldown, { retryAt: b.until ? iso(b.until) : null });
      return;
    }
    // Reserve the slot before reading so a restart cannot repeat it.
    l.lastAt = now;
    l.count += 1;
    l.nextAt = now + OD_SCHEDULE.intervalMs;
    d.global.lastAt = now;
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
    const lim = limitOf(after, conn.profile, end);
    const cur = after.accounts[accId];
    const same = cur && cur.id === conn.id;
    if (reading) {
      Object.assign(lim, { failures: 0, paused: "", nextAt: end + OD_SCHEDULE.intervalMs + Math.floor(random() * OD_SCHEDULE.jitterMs) });
      after.global.failures = 0;
      if (same) Object.assign(cur, { reading, okAt: end, error: null, errorAt: 0 });
    } else {
      lim.failures += 1;
      lim.nextAt = end + Math.min(OD_SCHEDULE.backoffMaxMs, OD_SCHEDULE.intervalMs * 2 ** lim.failures);
      if (PAUSING.has(code)) lim.paused = p.revision;
      else if (code === "rate_limited") after.global.pauseUntil = end + OD_SCHEDULE.rateLimitPauseMs;
      else if (!LOCAL.has(code) && code !== "no_plan") {
        after.global.failures += 1;
        if (after.global.failures >= OD_SCHEDULE.outageFailures) {
          after.global.pauseUntil = end + OD_SCHEDULE.outagePauseMs;
          after.global.failures = 0;
        }
      }
      if (same) Object.assign(cur, { error: code, errorAt: end });
      console.warn(JSON.stringify({ level: "warn", job: "od_quota", account: accId, error: code }));
    }
    save(after);
  }

  async function exclusive(fn) {
    if (busy) throw new HttpError(409, "od_quota_busy", "正在讀取另一個帳號，請稍後再試");
    busy = fn();
    try { return await busy; } finally { busy = null; }
  }

  /** Reads at most one due account. Called once a minute. */
  async function tick() {
    if (!enabled || !dirOk || busy || closed) return null;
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
      const l = limitOf(d, conn.profile, now);
      const local = conn.binding !== binding(acc, prints) ? "channel_changed" : p.ok ? null : p.error;
      if (local) {
        if (conn.error !== local) { conn.error = local; conn.errorAt = now; dirty = true; }
        continue;
      }
      const replaced = (l.paused && l.paused !== p.revision) || (conn.revision && conn.revision !== p.revision);
      if (LOCAL.has(conn.error) && !replaced) { conn.error = null; conn.errorAt = 0; dirty = true; }
      if (replaced) { if (l.count < OD_SCHEDULE.dailyCap) due.push([0, accId]); continue; }
      if (blocked(d, conn.profile, p, now, false)) continue;
      due.push([l.nextAt, accId]);
    }
    if (dirty) save(d);
    if (!due.length) return null;
    due.sort((a, b) => a[0] - b[0]);
    const accId = due[0][1];
    await exclusive(() => attempt(accId, false));
    return accId;
  }

  async function connect(accId, name, by) {
    requireEnabled();
    const acc = account(accId);
    if (acc.archived) throw bad("account_archived", "已封存的帳號不能連接");
    if (!PROFILE_RE.test(String(name || ""))) throw bad("invalid_profile", "憑證名稱無效");
    const p = profile(name);
    if (!p.ok) throw bad(`od_${p.error}`, OD_ERRORS[p.error]);
    const d = load();
    for (const [other, c] of Object.entries(d.accounts)) {
      if (other === accId) continue;
      const o = state().accounts.find((x) => x.id === other && !x.deleted);
      if (!o) continue;
      if (c.profile === name || profile(c.profile).workspaceId === p.workspaceId) throw bad("profile_taken", `此憑證已連接到「${o.label}」`);
    }
    if (busy) throw new HttpError(409, "od_quota_busy", "正在讀取另一個帳號，請稍後再試");
    const now = clock();
    const l = limitOf(d, name, now);
    if (l.paused && l.paused === p.revision) throw new HttpError(409, "od_quota_auth", BLOCK_TEXT.auth);
    d.accounts[accId] = { id: randomBytes(6).toString("hex"), profile: name, binding: binding(acc), revision: p.revision, connectedAt: now, by, reading: null, okAt: 0, triedAt: 0, error: null, errorAt: 0 };
    // The first read waits for the per-profile cooldown, then the scheduler picks it up.
    if (!l.failures) l.nextAt = l.lastAt ? Math.max(now, l.lastAt + OD_SCHEDULE.manualCooldownMs) : now;
    save(d);
    if (!blocked(load(), name, p, now, true)) await exclusive(() => attempt(accId, true));
    return view(accId);
  }

  function disconnect(accId) {
    const d = load();
    if (!d.accounts[accId]) return { ok: true };
    delete d.accounts[accId];
    save(d);
    return { ok: true };
  }

  async function refresh(accId) {
    requireEnabled();
    const acc = account(accId);
    if (acc.archived) throw bad("account_archived", "已封存的帳號不會讀取");
    await exclusive(() => attempt(accId, true));
    return view(accId);
  }

  function view(accId, { d = load(), now = clock(), estimate = null, prints } = {}) {
    const conn = d.accounts[accId];
    if (!conn) return { connected: false, state: "disconnected" };
    const acc = state().accounts.find((x) => x.id === accId);
    let c = conn;
    if (!enabled) c = { ...conn, error: conn.error || "unavailable" };
    else if (acc && conn.binding !== binding(acc, prints)) c = { ...conn, error: "channel_changed" };
    else {
      const p = profile(conn.profile);
      if (!p.ok) c = { ...conn, error: p.error };
      else if (conn.revision && conn.revision !== p.revision) c = { ...conn, reading: null, okAt: 0, error: null, errorAt: 0 };
    }
    const exhaustedAt = estimate?.state === "exhausted" && conn.reading?.remainingPct > 0 ? Infinity : 0;
    const f = freshness(c, now, { exhaustedAt });
    const l = d.limits[conn.profile] || {};
    const r = c.reading;
    const paused = Boolean(l.paused) && l.paused === conn.revision;
    const nextAt = paused || c.error === "channel_changed" || !enabled ? 0 : Math.max(l.nextAt || 0, d.global.pauseUntil || 0);
    const refreshAt = Math.max(l.lastAt ? l.lastAt + OD_SCHEDULE.manualCooldownMs : 0, l.failures ? l.nextAt || 0 : 0, d.global.pauseUntil || 0);
    return {
      connected: true,
      profile: conn.profile,
      state: f.state,
      reason: f.reason,
      error: c.error ? { code: c.error, text: enabled ? OD_ERRORS[c.error] || OD_ERRORS.unavailable : "伺服器已停用即時額度讀取", at: c.errorAt ? iso(c.errorAt) : null } : null,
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
        if (!a.archived && live.state === "error") e.alerts.push({ code: "od_quota", level: "warning", text: `即時額度讀取失敗：${live.error.text}` });
        else if (!a.archived && live.state === "stale" && live.reason === "age") e.alerts.push({ code: "od_quota", level: "warning", text: "即時額度讀數已過期" });
      }
    }
    return accounts;
  }

  function status({ profiles = false } = {}) {
    const out = { enabled, ready: dirOk, intervalMinutes: OD_SCHEDULE.intervalMs / MIN, staleMinutes: OD_SCHEDULE.staleMs / MIN, cooldownMinutes: OD_SCHEDULE.manualCooldownMs / MIN };
    if (!profiles) return out;
    const d = load();
    const used = new Map(Object.entries(d.accounts).map(([accId, c]) => [c.profile, accId]));
    out.profiles = dirOk ? listProfiles(cfg.odQuotaDir).map((p) => ({ name: p.name, ok: p.ok, error: p.ok ? null : OD_ERRORS[p.error], accountId: used.get(p.name) || null })) : [];
    return out;
  }

  function close() {
    closed = true;
    abort.abort();
  }

  return { enabled, tick, connect, disconnect, refresh, view, decorate, status, close };
}
