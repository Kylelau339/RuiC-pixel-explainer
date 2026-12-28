/**
 * Coding Plan accounts behind the shared pool, counted from the key-free
 * channel snapshot that od-channels-status.py refreshes from New API.
 */
import { channelIsActive, readUpstreamChannelsStatus } from "./admin-detectors.js";

const FALLBACK_ACCOUNTS = 5;
const SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60_000;

/**
 * source: "admin" (configured count), "channels" (snapshot) or "default".
 * inactive holds the channel ids whose usage belongs to no enabled account.
 */
export function poolAccounts(config, nowMs = Date.now()) {
  const configured = Math.floor(Number(config.pool.accounts) || 0);
  if (configured > 0) return { count: configured, source: "admin", inactive: new Set() };
  const snapshot = readUpstreamChannelsStatus();
  const age = nowMs - Date.parse(snapshot.at || "");
  if (!snapshot.ok || !snapshot.channels.length || !(age < SNAPSHOT_MAX_AGE_MS)) {
    return { count: FALLBACK_ACCOUNTS, source: "default", inactive: new Set() };
  }
  const inactive = new Set();
  let count = 0;
  for (const channel of snapshot.channels) {
    // Kimi clones run on the key of another listed channel: not an account, but their usage counts.
    if (String(channel.tag || "").startsWith("cd-kimi-")) continue;
    const codingPlan = channel.provider == null || channel.provider === "od";
    if (codingPlan && channelIsActive(channel)) count += 1;
    else inactive.add(String(channel.id));
  }
  return { count, source: "channels", inactive };
}
