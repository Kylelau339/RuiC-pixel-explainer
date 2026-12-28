/**
 * Pricing rules for additional public models published from the admin console.
 * The sidecar keeps them aligned with the pricing window and the cache-hit-free
 * promo even while the console is stopped.
 */
import fs from "node:fs";
import path from "node:path";

const BUILT_IN = (id) => id === "kimi-k3.2-flash" || id === "deepseek-v4.1-flash" || id.startsWith("deepseek-v4.1-flash-");
const file = () => path.join(path.dirname(process.env.CD_PRICING_PATH || "/opt/cachedeep/config/pricing.json"), "console-models.json");

export function readConsoleModels() {
  try {
    const models = JSON.parse(fs.readFileSync(file(), "utf8")).models;
    return models && typeof models === "object" && !Array.isArray(models) ? models : {};
  } catch {
    return {};
  }
}

/** Returns the normalized map, or null when any entry is invalid. */
export function normalizeConsoleModels(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const out = {};
  for (const [id, m] of Object.entries(input)) {
    if (!/^[\w.:/-]{2,100}$/.test(id) || BUILT_IN(id) || !m || typeof m !== "object") return null;
    const cache = Number(m.cache_ratio);
    if (!(cache >= 0 && cache <= 10)) return null;
    const flat = m.flat_input == null ? null : Number(m.flat_input);
    if (flat != null && !(flat > 0 && flat <= 200)) return null;
    out[id] = { flat_input: flat, cache_ratio: cache, cache_free: m.cache_free !== false };
  }
  return out;
}

export function writeConsoleModels(models) {
  const target = file();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ models, updated_at: new Date().toISOString() }, null, 2) + "\n");
  fs.renameSync(tmp, target);
  return models;
}

/** ModelRatio that keeps a flat USD-per-1M input price under the active group ratio. */
export function consoleModelRatios(activeRatio) {
  const out = {};
  if (!(activeRatio > 0)) return out;
  for (const [id, m] of Object.entries(readConsoleModels())) {
    if (BUILT_IN(id) || !(m.flat_input > 0)) continue;
    out[id] = Math.round((m.flat_input / activeRatio / 2) * 1e9) / 1e9;
  }
  return out;
}

export function consoleCacheRatios(cacheHitFree) {
  const out = {};
  for (const [id, m] of Object.entries(readConsoleModels())) {
    if (BUILT_IN(id)) continue;
    out[id] = cacheHitFree && m.cache_free !== false ? 0 : m.cache_ratio;
  }
  return out;
}
