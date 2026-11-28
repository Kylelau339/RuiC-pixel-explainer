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


/** Steal lockfile only if mtime older than this (live holders heartbeat). */
export const LOCK_STALE_MS = 30_000;

export function inviteLadderLockPath() {
  return `${inviteLadderPath()}.lock`;
}

/** Refresh lockfile mtime/pid so long credit holds are not stolen as stale. */
export function touchInviteLadderLock() {
  const lock = inviteLadderLockPath();
  const payload = JSON.stringify({
    pid: process.pid,
    at: new Date().toISOString(),
  });
  try {
    fs.writeFileSync(lock, payload);
  } catch {
    try {
      fs.utimesSync(lock, new Date(), new Date());
    } catch {
      /* ignore */
    }
  }
}

/**
 * Exclusive lock via O_EXCL lockfile. Retries; steals only stale locks.
 * @returns {() => void} release
 */
export function acquireInviteLadderLock({ timeoutMs = 5000 } = {}) {
  const lock = inviteLadderLockPath();
  const start = Date.now();
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  while (true) {
    try {
      const fd = fs.openSync(lock, "wx");
      try {
        fs.writeFileSync(
          fd,
          JSON.stringify({ pid: process.pid, at: new Date().toISOString() })
        );
      } finally {
        fs.closeSync(fd);
      }
      return () => {
        try {
          fs.unlinkSync(lock);
        } catch {
          /* ignore */
        }
      };
    } catch (e) {
      if (e && (e.code === "EEXIST" || e.code === "EACCES")) {
        try {
          const st = fs.statSync(lock);
          if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
            try {
              fs.unlinkSync(lock);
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
        // busy wait ~20ms
        const until = Date.now() + 20;
        while (Date.now() < until) {
          /* spin */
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
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", {
    mode: 0o600,
  });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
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
  const release = acquireInviteLadderLock();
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
 * @returns {Promise<() => void>} release
 */
export async function acquireInviteLadderLockAsync({ timeoutMs = 5000 } = {}) {
  const lock = inviteLadderLockPath();
  const start = Date.now();
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  while (true) {
    try {
      const fd = fs.openSync(lock, "wx");
      try {
        fs.writeFileSync(
          fd,
          JSON.stringify({ pid: process.pid, at: new Date().toISOString() })
        );
      } finally {
        fs.closeSync(fd);
      }
      return () => {
        try {
          fs.unlinkSync(lock);
        } catch {
          /* ignore */
        }
      };
    } catch (e) {
      if (e && (e.code === "EEXIST" || e.code === "EACCES")) {
        try {
          const st = fs.statSync(lock);
          if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
            try {
              fs.unlinkSync(lock);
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
 * Heartbeats the lockfile so LOCK_STALE_MS cannot steal a live credit hold.
 * Uses async acquire so waiters do not busy-spin the event loop.
 * @template T
 * @param {(store: ReturnType<typeof readInviteLadderStore>) => Promise<T>|T} mutator
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<T>}
 */
export async function mutateInviteLadderLockedAsync(mutator, opts = {}) {
  const timeoutMs =
    Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : 120_000;
  const release = await acquireInviteLadderLockAsync({ timeoutMs });
  const heartbeat = setInterval(() => {
    try {
      touchInviteLadderLock();
    } catch {
      /* ignore */
    }
  }, 5_000);
  try {
    touchInviteLadderLock();
    const store = readInviteLadderStore();
    // Ensure maps exist for credit serialization
    if (!store.credit_fences || typeof store.credit_fences !== "object") {
      store.credit_fences = {};
    }
    if (!store.credited_keys || typeof store.credited_keys !== "object") {
      store.credited_keys = {};
    }
    const result = await mutator(store);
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
