// Presentation of OpenDesign quota figures. No DOM access, so tests can import it.

export const SOURCE = { live: ["即時讀數", "ok"], estimate: ["估算", ""] };

export const LIVE_STATE = {
  disconnected: ["未連接", ""],
  off: ["已停用", ""],
  pending: ["等待首次讀取", "info"],
  live: ["即時", "ok"],
  stale: ["讀數已過期", "warn"],
  error: ["讀取失敗", "bad"],
};

export const STALE_REASON = {
  age: "已超過更新時限",
  reset: "額度週期已重置，等待下一次讀取",
  exhausted: "上游已回報額度耗盡，等待下一次讀取",
};

export const FUNDING = { coding_plan: "Coding Plan", wallet: "錢包", gateway: "由 OpenDesign 判定" };

/** One decimal place for every quota percentage. Missing values stay missing. */
export function pctText(v) {
  if (v == null || v === "" || !Number.isFinite(Number(v))) return "—";
  return `${Number(v).toFixed(1)}%`;
}

export function windowText(seconds) {
  if (!seconds) return "";
  if (seconds % 86400 === 0) return `${seconds / 86400} 天`;
  if (seconds % 3600 === 0) return `${seconds / 3600} 小時`;
  return `${Math.round(seconds / 60)} 分鐘`;
}

export function tierText(tier, tiers = {}) {
  if (!tier) return "未知";
  return tiers[tier]?.label || tier;
}

/**
 * What an account card shows: the primary figure with its source, and the other
 * figure as a labelled secondary line.
 */
export function quotaSummary(a) {
  const e = a.estimate || {};
  const l = a.liveQuota || { connected: false, state: "disconnected" };
  const q = a.quota || { source: "estimate", remainingPct: e.remainingPct ?? null, resetsAt: e.resetsAt || null };
  const live = q.source === "live";
  const [label, tone] = SOURCE[live ? "live" : "estimate"];
  const [stateLabel, stateTone] = LIVE_STATE[l.state] || LIVE_STATE.disconnected;
  let secondary = null;
  if (live) secondary = { source: "estimate", label: "估算", text: pctText(e.remainingPct) };
  else if (l.connected && l.remainingPct != null) secondary = { source: "stale", label: "上次即時讀數", text: pctText(l.remainingPct) };
  return {
    live,
    source: live ? "live" : "estimate",
    label,
    tone,
    value: q.remainingPct ?? null,
    text: pctText(q.remainingPct),
    resetsAt: q.resetsAt || null,
    window: live ? windowText(q.durationSeconds) : "",
    secondary,
    state: l.state,
    stateLabel,
    stateTone,
    problem: l.state === "error" ? l.error?.text || "讀取失敗" : l.state === "stale" ? STALE_REASON[l.reason] || "讀數已過期" : "",
  };
}

/** mm:ss left until `iso`. */
export function countdownText(iso, now = Date.now()) {
  const left = Math.max(0, Math.ceil((Date.parse(iso) - now) / 1000)) || 0;
  return `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
}

export const WORKSPACE_TYPE = { personal: "個人", team: "團隊" };
export const WORKSPACE_ROLE = { owner: "擁有者", admin: "管理員", member: "成員" };
