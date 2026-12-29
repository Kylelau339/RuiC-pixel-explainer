/**
 * Official-equivalent cost in integer micro-USD.
 * 1 USD = 1_000_000 micro-USD. Upstream cost = official face × model multiplier.
 */
import { ecoMultiplier, readPassEngineConfig } from "./pass-engine-config.js";
import { QUOTA_PER_USD } from "./newapi.js";
import { KIMI_MULTIPLIER } from "./route-mix.js";

export function officialMicroUsd(tokens, config = readPassEngineConfig()) {
  const miss = Math.max(0, Math.floor(Number(tokens?.miss) || 0));
  const hit = Math.max(0, Math.floor(Number(tokens?.hit) || 0));
  const output = Math.max(0, Math.floor(Number(tokens?.output) || 0));
  const price = config.official_usd_per_1m;
  // price is USD per 1M tokens; USD * 1e6 micro / 1e6 tokens = price micro-USD per token.
  const micro =
    miss * price.miss +
    hit * price.hit +
    output * price.output;
  return Math.max(0, Math.round(micro));
}

export function multiplierForModel(model, config = readPassEngineConfig()) {
  const name = String(model || "");
  if (name.startsWith("kimi-")) return KIMI_MULTIPLIER;
  if (name.endsWith("-eco") || name === config.models.eco) return ecoMultiplier(config);
  return config.multipliers.flash_1214;
}

export function upstreamMicroUsd(tokens, model, config = readPassEngineConfig()) {
  const face = officialMicroUsd(tokens, config);
  const mult = multiplierForModel(model, config);
  return {
    official_micro_usd: face,
    multiplier: mult,
    upstream_micro_usd: Math.round(face * mult),
  };
}

export function quotaToMicroUsd(quota) {
  const n = Math.max(0, Math.round(Number(quota) || 0));
  return Math.round((n / QUOTA_PER_USD) * 1_000_000);
}

export function isPassChatModel(model, config = readPassEngineConfig()) {
  const name = String(model || "");
  return name === config.models.public || name === config.models.fast || name === config.models.eco;
}

export function usdToMicro(usd) {
  const n = Number(usd);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 1_000_000);
}

export function microToUsd(micro) {
  return Math.round(Number(micro) || 0) / 1_000_000;
}

/** The model id a consume log carries once internal eco ids are scrubbed. */
export function publicModelName(model, config = readPassEngineConfig()) {
  const name = String(model || "");
  if (!name) return name;
  if (name.startsWith("kimi-")) return "kimi-k3.2-flash";
  if (name === config.models.eco || name === config.models.fast || name.endsWith("-eco")) return config.models.public;
  return name;
}
