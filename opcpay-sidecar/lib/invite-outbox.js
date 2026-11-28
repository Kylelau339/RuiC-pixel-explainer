/**
 * Invite ladder local outbox (Phase 1).
 * JSON file under CD_PAY_DATA_DIR; Agent2 may extend consumers.
 * Status: pending | done | dead
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const MAX_ATTEMPTS = 8;
const BASE_BACKOFF_MS = 5_000;

function dataDir() {
  return process.env.CD_PAY_DATA_DIR || path.join(process.cwd(), "data");
}

export function inviteOutboxPath() {
  return (
    process.env.CD_INVITE_OUTBOX_PATH ||
    path.join(dataDir(), "invite-outbox.json")
  );
}

function emptyStore() {
  return { version: 1, events: [] };
}

function ensureDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function readStore() {
  const file = inviteOutboxPath();
  try {
    if (!fs.existsSync(file)) return emptyStore();
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!raw || !Array.isArray(raw.events)) return emptyStore();
    return { version: 1, events: raw.events };
  } catch {
    return emptyStore();
  }
}

function writeStore(store) {
  const file = inviteOutboxPath();
  ensureDir(file);
  const tmp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}

function backoffMs(attempts) {
  const n = Math.max(0, Number(attempts) || 0);
  return Math.min(BASE_BACKOFF_MS * 2 ** n, 15 * 60_000);
}

/**
 * @param {{ type: string, payload?: object, idempotency_key?: string }} evt
 */
export function enqueueOutbox(evt) {
  const store = readStore();
  const type = String(evt?.type || "").trim();
  if (!type) throw new Error("outbox_type_required");
  const idKey = evt?.idempotency_key ? String(evt.idempotency_key) : "";
  if (idKey) {
    const existing = store.events.find(
      (e) => e.idempotency_key === idKey && e.status !== "dead"
    );
    if (existing) return existing;
  }
  const now = new Date().toISOString();
  const row = {
    id: `obx_${randomUUID().replace(/-/g, "").slice(0, 16)}`,
    type,
    payload: evt?.payload && typeof evt.payload === "object" ? evt.payload : {},
    status: "pending",
    attempts: 0,
    next_run_at: now,
    last_error: null,
    idempotency_key: idKey || null,
    created_at: now,
    updated_at: now,
  };
  store.events.push(row);
  writeStore(store);
  return row;
}

export function markOutboxDone(id) {
  const store = readStore();
  const row = store.events.find((e) => e.id === id);
  if (!row) return null;
  row.status = "done";
  row.updated_at = new Date().toISOString();
  row.last_error = null;
  writeStore(store);
  return row;
}

/** Find non-dead outbox row by idempotency key (resume / mark-done helpers). */
export function findOutboxByIdempotencyKey(key) {
  const idKey = String(key || "");
  if (!idKey) return null;
  const store = readStore();
  return (
    store.events.find(
      (e) => e.idempotency_key === idKey && e.status !== "dead"
    ) || null
  );
}

export function markOutboxRetry(id, errorMessage) {
  return markOutboxRetryAt(id, errorMessage, null, { countAttempt: true });
}

/**
 * Soft hold: reschedule without advancing attempts toward dead-letter.
 * Use for pause / no_inviter / pending_risk / in_flight / resolve miss.
 */
export function markOutboxHold(id, errorMessage, nextRunAt = null) {
  const when =
    nextRunAt ||
    new Date(Date.now() + Math.min(BASE_BACKOFF_MS * 4, 60_000)).toISOString();
  return markOutboxRetryAt(id, errorMessage, when, { countAttempt: false });
}

/** Next UTC midnight ISO string (for daily-cap hold). */
export function nextUtcMidnightIso(from = new Date()) {
  const d = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + 1)
  );
  return d.toISOString();
}

/**
 * Retry with explicit next_run_at. When countAttempt is false (e.g. daily cap),
 * do not advance attempts toward dead-letter.
 * @param {string} id
 * @param {string} [errorMessage]
 * @param {string|null} [nextRunAt] ISO; null → exponential backoff from attempts
 * @param {{ countAttempt?: boolean }} [opts]
 */
export function markOutboxRetryAt(id, errorMessage, nextRunAt = null, opts = {}) {
  const countAttempt = opts.countAttempt !== false;
  const store = readStore();
  const row = store.events.find((e) => e.id === id);
  if (!row) return null;
  if (countAttempt) {
    row.attempts = (Number(row.attempts) || 0) + 1;
  }
  row.updated_at = new Date().toISOString();
  row.last_error = String(errorMessage || "retry").slice(0, 500);
  if (countAttempt && row.attempts >= MAX_ATTEMPTS) {
    row.status = "dead";
    row.next_run_at = null;
  } else {
    row.status = "pending";
    row.next_run_at = nextRunAt
      ? String(nextRunAt)
      : new Date(Date.now() + backoffMs(row.attempts || 1)).toISOString();
  }
  writeStore(store);
  return row;
}

/** Patch payload fields on an existing outbox row (e.g. fill inviter_id). */
export function patchOutboxPayload(id, patch) {
  const store = readStore();
  const row = store.events.find((e) => e.id === id);
  if (!row) return null;
  row.payload = {
    ...(row.payload && typeof row.payload === "object" ? row.payload : {}),
    ...(patch && typeof patch === "object" ? patch : {}),
  };
  row.updated_at = new Date().toISOString();
  writeStore(store);
  return row;
}

/**
 * Due pending events (for Agent2 worker / manual scan).
 * @param {{ limit?: number, now?: Date }} opts
 */
export function listDueOutbox(opts = {}) {
  const store = readStore();
  const now = (opts.now || new Date()).toISOString();
  const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
  return store.events
    .filter(
      (e) =>
        e.status === "pending" &&
        (!e.next_run_at || String(e.next_run_at) <= now)
    )
    .slice(0, limit);
}

export function countOutboxByStatus() {
  const store = readStore();
  const counts = { pending: 0, done: 0, dead: 0 };
  for (const e of store.events) {
    if (counts[e.status] != null) counts[e.status] += 1;
  }
  return counts;
}

/**
 * Sync hint for console summary for one inviter New API id.
 * pending → syncing; dead for this user → error; else ready.
 */
export function syncStateForInviter(inviterId) {
  const id = String(inviterId || "").trim();
  if (!id) return "ready";
  const store = readStore();
  let hasPending = false;
  let hasDead = false;
  for (const e of store.events) {
    const p = e.payload || {};
    const match =
      String(p.inviter_id || "") === id ||
      String(p.user_id || "") === id ||
      (e.idempotency_key &&
        (String(e.idempotency_key).includes(`:${id}:`) ||
          String(e.idempotency_key).endsWith(`:${id}`) ||
          String(e.idempotency_key).startsWith(`invite_tier:${id}:`)));
    if (!match) continue;
    if (e.status === "pending") hasPending = true;
    if (e.status === "dead") hasDead = true;
  }
  if (hasPending) return "syncing";
  if (hasDead) return "error";
  return "ready";
}

/**
 * Force re-queue dead events for an inviter (console / admin retry hook).
 */
export function retryDeadForInviter(inviterId) {
  const id = String(inviterId || "").trim();
  const store = readStore();
  const now = new Date().toISOString();
  let n = 0;
  for (const e of store.events) {
    const p = e.payload || {};
    const match =
      String(p.inviter_id || "") === id || String(p.user_id || "") === id;
    if (!match || e.status !== "dead") continue;
    e.status = "pending";
    e.next_run_at = now;
    e.updated_at = now;
    e.last_error = null;
    n += 1;
  }
  if (n) writeStore(store);
  return { retried: n };
}
