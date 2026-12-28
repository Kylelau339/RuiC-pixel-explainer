/**
 * Phase 1 invite-ladder persistence (JSON mirror of docs/invite-ladder/ddl.sql).
 * Agent3 owns codes / relations / risk / budget / summary reads.
 * Agent2 owns qualify / ledger posting into the same store.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { dataDir } from "./env.js";

export function inviteLadderPath() {
  return (
    process.env.CD_INVITE_LADDER_PATH ||
    path.join(dataDir(), "invite-ladder.json")
  );
}

/** Same default as invite-qualify CREDIT_TIMEOUT_MS (env override). */
export const CREDIT_TIMEOUT_MS = (() => {
  const n = Number(process.env.CD_INVITE_CREDIT_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 60_000;
})();

/**
 * Steal lockfile only if mtime older than this.
 * Must be >= credit hold (CREDIT_TIMEOUT_MS + margin).
 */
export const LOCK_STALE_MS = CREDIT_TIMEOUT_MS + 30_000;

/** Async credit-path wait while another credit holds the lock. */
export const DEFAULT_LOCK_WAIT_MS = CREDIT_TIMEOUT_MS + 30_000;

/** Sync callers fail fast — never busy-spin for a full credit hold. */
export const SYNC_LOCK_WAIT_MS = 5_000;

export function inviteLadderLockPath() {
  return `${inviteLadderPath()}.lock`;
}

function readLockPayload() {
  try {
    return JSON.parse(fs.readFileSync(inviteLadderLockPath(), "utf8"));
  } catch {
    return null;
  }
}

/**
 * Refresh lockfile mtime/pid only if owner_token matches (no blind overwrite).
 * @param {string} ownerToken
 * @returns {boolean}
 */
export function touchInviteLadderLock(ownerToken) {
  if (!ownerToken) return false;
  const lock = inviteLadderLockPath();
  const cur = readLockPayload();
  if (!cur) return false;
  if (cur.owner_token && cur.owner_token !== ownerToken) return false;
  try {
    fs.writeFileSync(
      lock,
      JSON.stringify({
        pid: process.pid,
        at: new Date().toISOString(),
        owner_token: ownerToken,
      })
    );
    return true;
  } catch {
    return false;
  }
}

function writeNewLock(ownerToken) {
  const lock = inviteLadderLockPath();
  const fd = fs.openSync(lock, "wx");
  try {
    fs.writeFileSync(
      fd,
      JSON.stringify({
        pid: process.pid,
        at: new Date().toISOString(),
        owner_token: ownerToken,
      })
    );
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Sync exclusive lock — short fail-fast wait. Never steals/unlinks a live lock
 * (credit holds can outlive SYNC_LOCK_WAIT_MS; async path handles stale recovery).
 * @returns {{ release: () => void, ownerToken: string }}
 */
export function acquireInviteLadderLock({
  timeoutMs = SYNC_LOCK_WAIT_MS,
} = {}) {
  const start = Date.now();
  const ownerToken = randomUUID();
  fs.mkdirSync(path.dirname(inviteLadderLockPath()), { recursive: true });
  while (true) {
    try {
      writeNewLock(ownerToken);
      return {
        ownerToken,
        release: () => {
          try {
            const cur = readLockPayload();
            if (cur?.owner_token && cur.owner_token !== ownerToken) return;
            fs.unlinkSync(inviteLadderLockPath());
          } catch {
            /* ignore */
          }
        },
      };
    } catch (e) {
      if (e && (e.code === "EEXIST" || e.code === "EACCES")) {
        // Never unlink as stale on sync path — credit holder may still be live
        if (Date.now() - start > timeoutMs) {
          const err = new Error("invite_ladder_lock_timeout");
          err.code = "invite_ladder_lock_timeout";
          throw err;
        }
        const until = Date.now() + 20;
        while (Date.now() < until) {
          /* brief spin only within SYNC_LOCK_WAIT_MS */
        }
        continue;
      }
      throw e;
    }
  }
}

function emptyStore() {
  return {
    version: 1,
    next_id: 1,
    codes: {},
    code_by_alias: {},
    relations: {},
    qualifications: {},
    ledger: [],
    ledgerByKey: {},
    /** @deprecated alias — prefer tier_progress; kept for Agent2 readers */
    tiers: {},
    tier_progress: {},
    idempotency: {},
    /** New API single-winner fence per reward idempotency key */
    credit_fences: {},
    /** Idempotent New API credit tags already applied */
    credited_keys: {},
    dailySuccess: {},
    outbox: [],
    risk_decisions: [],
    audit_log: [],
    bind_failures: {},
    graph: {
      ip_binds: [],
      device_binds: [],
      pay_fingerprints: [],
    },
    budget: {
      day: null,
      day_deep: 0,
      week: null,
      week_deep: 0,
      fused: false,
      fused_at: null,
      fuse_reason: null,
    },
    updated_at: null,
    updatedAt: null,
  };
}

export function readInviteLadderStore() {
  try {
    const file = inviteLadderPath();
    if (!fs.existsSync(file)) return emptyStore();
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    const base = emptyStore();
    return {
      ...base,
      ...raw,
      codes: raw?.codes && typeof raw.codes === "object" ? raw.codes : {},
      code_by_alias:
        raw?.code_by_alias && typeof raw.code_by_alias === "object"
          ? raw.code_by_alias
          : {},
      relations:
        raw?.relations && typeof raw.relations === "object" ? raw.relations : {},
      qualifications:
        raw?.qualifications && typeof raw.qualifications === "object"
          ? raw.qualifications
          : {},
      ledger: Array.isArray(raw?.ledger) ? raw.ledger : [],
      ledgerByKey:
        raw?.ledgerByKey && typeof raw.ledgerByKey === "object"
          ? raw.ledgerByKey
          : {},
      tiers: raw?.tiers && typeof raw.tiers === "object" ? raw.tiers : {},
      tier_progress:
        raw?.tier_progress && typeof raw.tier_progress === "object"
          ? raw.tier_progress
          : raw?.tiers && typeof raw.tiers === "object"
            ? raw.tiers
            : {},
      idempotency:
        raw?.idempotency && typeof raw.idempotency === "object"
          ? raw.idempotency
          : {},
      credit_fences:
        raw?.credit_fences && typeof raw.credit_fences === "object"
          ? raw.credit_fences
          : {},
      credited_keys:
        raw?.credited_keys && typeof raw.credited_keys === "object"
          ? raw.credited_keys
          : {},
      dailySuccess:
        raw?.dailySuccess && typeof raw.dailySuccess === "object"
          ? raw.dailySuccess
          : {},
      outbox: Array.isArray(raw?.outbox) ? raw.outbox : [],
      risk_decisions: Array.isArray(raw?.risk_decisions)
        ? raw.risk_decisions
        : [],
      audit_log: Array.isArray(raw?.audit_log) ? raw.audit_log : [],
      bind_failures:
        raw?.bind_failures && typeof raw.bind_failures === "object"
          ? raw.bind_failures
          : {},
      graph: {
        ...base.graph,
        ...(raw?.graph && typeof raw.graph === "object" ? raw.graph : {}),
        ip_binds: Array.isArray(raw?.graph?.ip_binds) ? raw.graph.ip_binds : [],
        device_binds: Array.isArray(raw?.graph?.device_binds)
          ? raw.graph.device_binds
          : [],
        pay_fingerprints: Array.isArray(raw?.graph?.pay_fingerprints)
          ? raw.graph.pay_fingerprints
          : [],
      },
      budget: { ...base.budget, ...(raw?.budget || {}) },
      updatedAt: raw?.updatedAt || raw?.updated_at || null,
    };
  } catch {
    return emptyStore();
  }
}

export function writeInviteLadderStore(store) {
  const file = inviteLadderPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const now = new Date().toISOString();
  // Keep tiers ↔ tier_progress in sync for Agent2/3 parallel readers.
  if (store.tier_progress && typeof store.tier_progress === "object") {
    store.tiers = store.tiers || {};
    for (const [k, v] of Object.entries(store.tier_progress)) {
      store.tiers[k] = v;
    }
  }
  const next = { ...store, updated_at: now, updatedAt: now };
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  // A setgid data directory shares the file with the admin console's group.
  let mode = 0o600;
  try {
    if (fs.statSync(path.dirname(file)).mode & 0o2000) mode = 0o640;
  } catch {
    /* keep private */
  }
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", { mode });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, mode);
  } catch {
    /* best-effort */
  }
  return next;
}

/**
 * Mutate + persist invite-ladder store (atomic rename).
 * @template T
 * @param {(store: ReturnType<typeof readInviteLadderStore>) => T} mutator
 * @returns {T}
 */
export function withInviteLadderStore(mutator) {
  const { release } = acquireInviteLadderLock();
  try {
    const store = readInviteLadderStore();
    const result = mutator(store);
    writeInviteLadderStore(store);
    return result;
  } finally {
    release();
  }
}

/**
 * Lock + read-modify-write for Agent2 sync paths.
 * @template T
 * @param {(store: ReturnType<typeof readInviteLadderStore>) => T} mutator
 * @returns {T}
 */
export function mutateInviteLadderLocked(mutator) {
  return withInviteLadderStore(mutator);
}

/**
 * Async exclusive lock — yields via setTimeout so in-flight credit awaits can progress.
 * @returns {Promise<{ release: () => void, ownerToken: string }>}
 */
export async function acquireInviteLadderLockAsync({
  timeoutMs = DEFAULT_LOCK_WAIT_MS,
} = {}) {
  const start = Date.now();
  const ownerToken = randomUUID();
  fs.mkdirSync(path.dirname(inviteLadderLockPath()), { recursive: true });
  while (true) {
    try {
      writeNewLock(ownerToken);
      return {
        ownerToken,
        release: () => {
          try {
            const cur = readLockPayload();
            if (cur?.owner_token && cur.owner_token !== ownerToken) return;
            fs.unlinkSync(inviteLadderLockPath());
          } catch {
            /* ignore */
          }
        },
      };
    } catch (e) {
      if (e && (e.code === "EEXIST" || e.code === "EACCES")) {
        try {
          const st = fs.statSync(inviteLadderLockPath());
          if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
            try {
              fs.unlinkSync(inviteLadderLockPath());
            } catch {
              /* ignore */
            }
            continue;
          }
        } catch {
          /* ignore */
        }
        if (Date.now() - start > timeoutMs) {
          const err = new Error("invite_ladder_lock_timeout");
          err.code = "invite_ladder_lock_timeout";
          throw err;
        }
        await new Promise((r) => setTimeout(r, 20));
        continue;
      }
      throw e;
    }
  }
}

/**
 * Hold exclusive lock across an async mutator (e.g. reserve → New API → done).
 * Heartbeats only when lock owner_token matches.
 * Mutator receives (store, { flush, lockOwner }) — flush persists mid-hold.
 * @template T
 * @param {(
 *   store: ReturnType<typeof readInviteLadderStore>,
 *   ctx: { flush: () => void, lockOwner: string }
 * ) => Promise<T>|T} mutator
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<T>}
 */
export async function mutateInviteLadderLockedAsync(mutator, opts = {}) {
  const timeoutMs =
    Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : DEFAULT_LOCK_WAIT_MS;
  const { release, ownerToken } = await acquireInviteLadderLockAsync({
    timeoutMs,
  });
  const heartbeat = setInterval(() => {
    try {
      touchInviteLadderLock(ownerToken);
    } catch {
      /* ignore */
    }
  }, 5_000);
  try {
    touchInviteLadderLock(ownerToken);
    const store = readInviteLadderStore();
    if (!store.credit_fences || typeof store.credit_fences !== "object") {
      store.credit_fences = {};
    }
    if (!store.credited_keys || typeof store.credited_keys !== "object") {
      store.credited_keys = {};
    }
    const flush = () => writeInviteLadderStore(store);
    const result = await mutator(store, { flush, lockOwner: ownerToken });
    writeInviteLadderStore(store);
    return result;
  } finally {
    clearInterval(heartbeat);
    release();
  }
}

export function allocId(store) {
  const id = Number(store.next_id) || 1;
  store.next_id = id + 1;
  return String(id);
}

export function utcDay(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

export function utcWeek(d = new Date()) {
  // ISO week key YYYY-Www
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}
