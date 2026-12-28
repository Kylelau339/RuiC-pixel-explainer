/**
 * Coding Plan accounts behind the shared pool, counted from the key-free
 * channel snapshot that od-channels-status.py refreshes from New API, with
 * each account's tier and credits from the pass engine config.
 */
import { channelIsActive, readUpstreamChannelsStatus } from "./admin-detectors.js";
import { channelCredits } from "./pass-engine-config.js";

const SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60_000;

const sourceOf = (channel) => {
  const m = /^cd-kimi-(\d+)$/.exec(String(channel.tag || ""));
  return m ? m[1] : null;
};

/**
 * source: "channels" (snapshot) or "default" (snapshot missing or older than 24 hours,
 * so every configured channel counts). `list` holds the counted accounts with their credits.
 * inactive holds the channel ids whose usage belongs to no counted account.
 * fiveHourOnly holds the ids of accounts with a 5-hour window and their Kimi clones.
 */
export function poolAccounts(config, nowMs = Date.now()) {
  // A channel missing from the map counts as Go.
  const account = (id) => ({ id: String(id), ...(config.pool.channels?.[String(id)] || channelCredits("go")) });
  const snapshot = readUpstreamChannelsStatus();
  const age = nowMs - Date.parse(snapshot.at || "");
  let ids;
  let source = "channels";
  const inactive = new Set();
  const clones = [];
  if (!snapshot.ok || !snapshot.channels.length || !(age < SNAPSHOT_MAX_AGE_MS)) {
    ids = Object.keys(config.pool.channels || {});
    source = "default";
  } else {
    ids = [];
    for (const channel of snapshot.channels) {
      // Kimi clones run on the key of another listed channel: not an account, but their usage counts.
      const cloneOf = sourceOf(channel);
      if (cloneOf) {
        clones.push([String(channel.id), cloneOf]);
        continue;
      }
      const codingPlan = channel.provider == null || channel.provider === "od";
      if (codingPlan && channelIsActive(channel)) ids.push(String(channel.id));
      else inactive.add(String(channel.id));
    }
  }
  const counted = new Set(ids);
  const list = ids.map(account);
  const fiveHour = new Set(list.filter((a) => a.credits_5h != null).map((a) => a.id));
  for (const [clone, src] of clones) {
    if (counted.has(src)) {
      if (fiveHour.has(src)) fiveHour.add(clone);
    } else if (inactive.has(src)) inactive.add(clone);
  }
  const tiers = {};
  for (const a of list) tiers[a.tier] = (tiers[a.tier] || 0) + 1;
  return {
    count: list.length,
    source,
    inactive,
    list,
    tiers,
    fiveHourOnly: fiveHour,
    // The 5-hour window limits passes only while every counted account has one.
    fiveHourApplies: list.length > 0 && list.every((a) => a.credits_5h != null),
  };
}
