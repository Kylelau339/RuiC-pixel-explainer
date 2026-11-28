/**
 * Timed free-API promo (API-134).
 * Window: Asia/Hong_Kong wall clock. When active → GroupRatio forced to 0.
 * Config: /opt/cachedeep/config/free-api-promo.json
 */
import fs from "node:fs";
import path from "node:path";

const DEFAULT_RPM_TIERS = Object.freeze([
  { upto_tokens: 1_000_000, rpm: 100 },
  { upto_tokens: 25_000_000, rpm: 65 },
  { upto_tokens: 70_000_000, rpm: 40 },
  { upto_tokens: 300_000_000, rpm: 30 },
  { upto_tokens: null, rpm: 25 },
]);

const DEFAULT = Object.freeze({
  enabled: true,
  timezone: "Asia/Hong_Kong",
  starts_at: "2026-11-23T00:00:00+08:00",
  ends_at: "2026-11-25T23:59:59+08:00",
  rpm_limit: 100,
  rpm_enabled: true,
  rpm_tiers: DEFAULT_RPM_TIERS.map((t) => ({ ...t })),
  rpm_bypass_usernames: ["kylelau340", "kylelau339"],
  rpm_bypass_user_ids: [10, 3],
  force_active: null,
  force_inactive: false,
  note: "API-149 tiered free-window RPM",
});

function normalizeTiers(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_RPM_TIERS.map((t) => ({ ...t }));
  }
  const out = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const rpm = Number(row.rpm);
    if (!Number.isFinite(rpm) || rpm <= 0 || rpm > 1000) continue;
    let upto = row.upto_tokens;
    if (upto === null || upto === undefined || upto === "") {
      upto = null;
    } else {
      upto = Number(upto);
      if (!Number.isFinite(upto) || upto <= 0) continue;
      upto = Math.floor(upto);
    }
    out.push({ upto_tokens: upto, rpm: Math.floor(rpm) });
  }
  return out.length ? out : DEFAULT_RPM_TIERS.map((t) => ({ ...t }));
}

export function freeApiPromoPath() {
  return (
    process.env.CD_FREE_API_PROMO_PATH ||
    "/opt/cachedeep/config/free-api-promo.json"
  );
}

function ensureDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

export function defaultFreeApiPromo() {
  return { ...DEFAULT };
}

export function normalizeFreeApiPromo(raw) {
  const base = defaultFreeApiPromo();
  const r = raw && typeof raw === "object" ? raw : {};
  const rpm = Number(r.rpm_limit);
  const tiers = normalizeTiers(r.rpm_tiers ?? base.rpm_tiers);
  const entryRpm = tiers[0]?.rpm || 100;
  return {
    enabled: r.enabled !== false,
    timezone: String(r.timezone || base.timezone),
    starts_at: String(r.starts_at || base.starts_at),
    ends_at: String(r.ends_at || base.ends_at),
    rpm_limit:
      Number.isFinite(rpm) && rpm > 0 && rpm < 1000
        ? Math.floor(rpm)
        : entryRpm,
    rpm_enabled: r.rpm_enabled !== false,
    rpm_tiers: tiers,
    rpm_bypass_usernames: Array.isArray(r.rpm_bypass_usernames)
      ? r.rpm_bypass_usernames.map((s) => String(s || "").trim()).filter(Boolean)
      : [...base.rpm_bypass_usernames],
    rpm_bypass_user_ids: Array.isArray(r.rpm_bypass_user_ids)
      ? r.rpm_bypass_user_ids
          .map((n) => Math.floor(Number(n)))
          .filter((n) => Number.isFinite(n) && n > 0)
      : [...base.rpm_bypass_user_ids],
    force_active:
      r.force_active === true ? true : r.force_active === false ? false : null,
    force_inactive: Boolean(r.force_inactive),
    note: String(r.note || base.note),
  };
}

export function readFreeApiPromo() {
  const file = freeApiPromoPath();
  try {
    if (!fs.existsSync(file)) {
      const d = defaultFreeApiPromo();
      writeFreeApiPromo(d);
      return d;
    }
    return normalizeFreeApiPromo(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return defaultFreeApiPromo();
  }
}

export function writeFreeApiPromo(cfg) {
  const file = freeApiPromoPath();
  ensureDir(file);
  const next = normalizeFreeApiPromo(cfg);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
  return next;
}

/** Resolve "now" — env CD_FREE_API_NOW (ISO) overrides for smoke. */
export function freeApiNow(now = new Date()) {
  const override = process.env.CD_FREE_API_NOW;
  if (override) {
    const d = new Date(override);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return now instanceof Date ? now : new Date(now);
}

/**
 * @returns {{ active: boolean, reason: string, cfg: object, now: string, starts_ms: number, ends_ms: number }}
 */
export function resolveFreeApiPromo(now = freeApiNow()) {
  const cfg = readFreeApiPromo();
  const t = freeApiNow(now);
  const starts = Date.parse(cfg.starts_at);
  const ends = Date.parse(cfg.ends_at);
  const starts_ms = Number.isFinite(starts) ? starts : 0;
  // Inclusive end: ends_at second is still active
  const ends_ms = Number.isFinite(ends) ? ends + 999 : 0;

  if (cfg.force_inactive) {
    return {
      active: false,
      reason: "force_inactive",
      cfg,
      now: t.toISOString(),
      starts_ms,
      ends_ms,
    };
  }
  if (cfg.force_active === true) {
    return {
      active: true,
      reason: "force_active",
      cfg,
      now: t.toISOString(),
      starts_ms,
      ends_ms,
    };
  }
  if (cfg.force_active === false) {
    return {
      active: false,
      reason: "force_active_false",
      cfg,
      now: t.toISOString(),
      starts_ms,
      ends_ms,
    };
  }
  if (!cfg.enabled) {
    return {
      active: false,
      reason: "disabled",
      cfg,
      now: t.toISOString(),
      starts_ms,
      ends_ms,
    };
  }
  const ms = t.getTime();
  if (ms < starts_ms) {
    return {
      active: false,
      reason: "before_window",
      cfg,
      now: t.toISOString(),
      starts_ms,
      ends_ms,
    };
  }
  if (ms > ends_ms) {
    return {
      active: false,
      reason: "after_window",
      cfg,
      now: t.toISOString(),
      starts_ms,
      ends_ms,
    };
  }
  return {
    active: true,
    reason: "in_window",
    cfg,
    now: t.toISOString(),
    starts_ms,
    ends_ms,
  };
}

/** Public shape for site-config / popup. */
export function publicFreeApiPromo(now = freeApiNow()) {
  const r = resolveFreeApiPromo(now);
  const rpmOn = r.cfg.rpm_enabled !== false;
  return {
    active: r.active,
    rpm_enabled: rpmOn,
    rpm_limit: rpmOn ? r.cfg.rpm_limit : null,
    rpm_tiers: rpmOn
      ? (r.cfg.rpm_tiers || []).map((t) => ({
          upto_tokens: t.upto_tokens,
          rpm: t.rpm,
        }))
      : [],
    starts_at: r.cfg.starts_at,
    ends_at: r.cfg.ends_at,
    timezone: r.cfg.timezone,
  };
}

let _timer = null;
let _lastActive = null;

export function getFreeApiPromoSyncStatus() {
  return {
    running: Boolean(_timer),
    last_active: _lastActive,
    interval_ms: Number(process.env.CD_FREE_API_SYNC_MS || 30_000),
    resolve: resolveFreeApiPromo(),
  };
}

/**
 * Public / health shape — never expose bypass lists, force flags, or ops notes.
 */
export function publicFreeApiPromoSyncStatus() {
  const r = resolveFreeApiPromo();
  return {
    running: Boolean(_timer),
    last_active: _lastActive,
    active: Boolean(r.active),
    reason: r.reason,
  };
}

/**
 * Keep New API GroupRatio at 0 while free window is active; restore on exit.
 * @param {{ syncGroupRatio: (pricing?: any, now?: Date) => Promise<any>, force?: boolean }} deps
 */
export async function runFreeApiPromoSyncOnce(deps = {}) {
  const syncGroupRatio = deps.syncGroupRatio;
  if (typeof syncGroupRatio !== "function") {
    throw new Error("syncGroupRatio required");
  }
  const force = deps.force === true;
  const resolved = resolveFreeApiPromo();
  const active = resolved.active;
  const prev = _lastActive;
  // Re-assert GroupRatio=0 every tick while active (peak/off-peak flip or ops
  // overwrite cannot leave paid ratios mid-promo). Sync once on exit to restore.
  const needSync = force || active || prev === true;
  if (!needSync && prev === active) {
    return {
      flipped: false,
      active,
      reason: resolved.reason,
      sync: null,
    };
  }
  if (!needSync) {
    _lastActive = active;
    return {
      flipped: false,
      active,
      reason: resolved.reason,
      sync: null,
    };
  }
  const sync = await syncGroupRatio(undefined, freeApiNow());
  _lastActive = active;
  return {
    flipped: prev !== active,
    active,
    reason: resolved.reason,
    prev_active: prev,
    sync,
  };
}

export function startFreeApiPromoSync(deps = {}) {
  if (_timer) return getFreeApiPromoSyncStatus();
  const ms = Math.max(
    10_000,
    Number(process.env.CD_FREE_API_SYNC_MS || 30_000) || 30_000
  );
  runFreeApiPromoSyncOnce({ ...deps, force: true }).catch((e) => {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "free_api_promo_sync_boot_failed",
        error: e.message,
      })
    );
  });
  _timer = setInterval(() => {
    runFreeApiPromoSyncOnce(deps).catch((e) => {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "free_api_promo_sync_tick_failed",
          error: e.message,
        })
      );
    });
  }, ms);
  if (typeof _timer.unref === "function") _timer.unref();
  return getFreeApiPromoSyncStatus();
}
