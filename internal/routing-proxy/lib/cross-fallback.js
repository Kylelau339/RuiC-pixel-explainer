/**
 * Last-resort cross-model failover (DeepSeek <-> Kimi) with per-family circuit breakers.
 * Runs only on /v1/chat/completions after per-model retries (including Eco -> 1214) fail.
 */
import { kimiUnsupportedRequest, KIMI_CONTEXT_BUDGET, KIMI_MAX_OUTPUT, foldKimiKeys } from "./kimi.js";

const DEFAULT_FAILURES = 3;
const DEFAULT_COOLDOWN_MS = 60_000;

export function estimatePromptTokensQuick(payload) {
  let chars = 0;
  const msgs = Array.isArray(payload?.messages) ? payload.messages : [];
  for (const m of msgs) {
    if (typeof m?.content === "string") chars += m.content.length;
    else if (Array.isArray(m?.content)) {
      for (const p of m.content) {
        if (typeof p?.text === "string") chars += p.text.length;
        else if (p?.type === "image_url" || p?.type === "input_image" || p?.type === "image") chars += 1200;
      }
    }
  }
  if (Array.isArray(payload?.tools)) {
    try {
      chars += JSON.stringify(payload.tools).length;
    } catch {
      /* ignore */
    }
  }
  return Math.ceil(chars / 4);
}

export function requestedMaxOutput(payload) {
  let max = 0;
  for (const k of ["max_tokens", "max_completion_tokens", "max_output_tokens"]) {
    const n = Number(payload?.[k]);
    if (Number.isFinite(n) && n > max) max = Math.floor(n);
  }
  return max;
}

/**
 * Decide whether a failed DeepSeek chat request may fall back to Kimi.
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function canFallbackToKimi(payload, opts = {}) {
  if (!opts.enabled) return { ok: false, reason: "disabled" };
  if (opts.passActive) return { ok: false, reason: "pass_only" };
  if (opts.targetOpen) return { ok: false, reason: "target_open" };
  const probe = structuredClone(payload || {});
  foldKimiKeys(probe);
  if (kimiUnsupportedRequest(probe)) return { ok: false, reason: "json_schema" };
  if (estimatePromptTokensQuick(probe) > KIMI_CONTEXT_BUDGET) return { ok: false, reason: "context_limit" };
  const cap = Math.min(KIMI_MAX_OUTPUT, opts.maxTokensCap > 0 ? opts.maxTokensCap : KIMI_MAX_OUTPUT);
  const reqOut = requestedMaxOutput(probe);
  if (!opts.clampMaxTokens && reqOut > cap) return { ok: false, reason: "max_tokens" };
  return { ok: true };
}

/**
 * Decide whether a failed Kimi chat request may fall back to DeepSeek 1214.
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function canFallbackToDeepSeek(opts = {}) {
  if (!opts.enabled) return { ok: false, reason: "disabled" };
  if (opts.targetOpen) return { ok: false, reason: "target_open" };
  return { ok: true };
}

function freshFamily() {
  return {
    failures: 0,
    openUntil: 0,
    lastError: "",
    lastTripAt: null,
  };
}

/**
 * Lightweight in-memory circuit breaker tracking deepseek and kimi independently.
 */
export function createCrossBreaker(initial = {}) {
  let failureThreshold = Math.max(1, Math.floor(Number(initial.failureThreshold) || DEFAULT_FAILURES));
  let cooldownMs = Math.max(10_000, Math.floor(Number(initial.cooldownMs) || DEFAULT_COOLDOWN_MS));
  const nowFn = typeof initial.now === "function" ? initial.now : () => Date.now();

  const families = {
    deepseek: freshFamily(),
    kimi: freshFamily(),
  };

  const counts = {
    deepseek_to_kimi: 0,
    kimi_to_deepseek: 0,
    deepseek_to_kimi_ok: 0,
    kimi_to_deepseek_ok: 0,
    skipped: {
      disabled: 0,
      pass_only: 0,
      json_schema: 0,
      context_limit: 0,
      max_tokens: 0,
      target_open: 0,
    },
  };

  function configure(cfg = {}) {
    if (cfg.failureThreshold != null) failureThreshold = Math.max(1, Math.floor(Number(cfg.failureThreshold) || DEFAULT_FAILURES));
    if (cfg.cooldownMs != null) cooldownMs = Math.max(10_000, Math.floor(Number(cfg.cooldownMs) || DEFAULT_COOLDOWN_MS));
  }

  function isOpen(family) {
    const f = families[family];
    if (!f) return false;
    if (!f.openUntil) return false;
    if (nowFn() >= f.openUntil) {
      f.openUntil = 0;
      f.failures = 0;
      return false;
    }
    return true;
  }

  function recordSuccess(family) {
    const f = families[family];
    if (!f) return;
    f.failures = 0;
    f.openUntil = 0;
  }

  function recordFailure(family, errorLabel = "") {
    const f = families[family];
    if (!f) return;
    const t = nowFn();
    if (f.openUntil && t >= f.openUntil) {
      f.openUntil = 0;
      f.failures = 0;
    }
    f.failures += 1;
    f.lastError = String(errorLabel || "").slice(0, 120);
    if (f.failures >= failureThreshold) {
      f.openUntil = t + cooldownMs;
      f.lastTripAt = new Date(t).toISOString();
    }
  }

  function recordFallbackAttempt(dir, ok) {
    if (dir === "deepseek_to_kimi") {
      counts.deepseek_to_kimi += 1;
      if (ok) counts.deepseek_to_kimi_ok += 1;
    } else if (dir === "kimi_to_deepseek") {
      counts.kimi_to_deepseek += 1;
      if (ok) counts.kimi_to_deepseek_ok += 1;
    }
  }

  function recordSkip(reason) {
    if (reason in counts.skipped) counts.skipped[reason] += 1;
  }

  function reset(family) {
    if (!family || family === "all") {
      families.deepseek = freshFamily();
      families.kimi = freshFamily();
      return;
    }
    if (families[family]) families[family] = freshFamily();
  }

  function familySnapshot(name) {
    const open = isOpen(name);
    const f = families[name];
    return {
      state: open ? "open" : f.failures > 0 ? "degraded" : "closed",
      failures: f.failures,
      open_until: open ? new Date(f.openUntil).toISOString() : null,
      cooldown_remaining_ms: open ? Math.max(0, f.openUntil - nowFn()) : 0,
      last_error: f.lastError || null,
      last_trip_at: f.lastTripAt,
    };
  }

  function snapshot() {
    return {
      failure_threshold: failureThreshold,
      cooldown_ms: cooldownMs,
      deepseek: familySnapshot("deepseek"),
      kimi: familySnapshot("kimi"),
      counts: {
        deepseek_to_kimi: counts.deepseek_to_kimi,
        kimi_to_deepseek: counts.kimi_to_deepseek,
        deepseek_to_kimi_ok: counts.deepseek_to_kimi_ok,
        kimi_to_deepseek_ok: counts.kimi_to_deepseek_ok,
        skipped: { ...counts.skipped },
      },
    };
  }

  return {
    configure,
    isOpen,
    recordSuccess,
    recordFailure,
    recordFallbackAttempt,
    recordSkip,
    reset,
    snapshot,
  };
}
