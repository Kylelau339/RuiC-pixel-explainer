/**
 * Admin-tunable routing config (in-memory stub).
 * Persisted via BFF GET/PUT /api/admin/routing/settings.
 */

export const DEFAULT_WEIGHTS = Object.freeze({
  input_tokens: 25,
  output_demand: 15,
  structure: 20,
  multi_turn: 15,
  cognitive_verbs: 15,
  trivial: -20,
  tools: 10,
});

/** @type {{ enable_heuristic: boolean, T_simple: number, sticky_ttl_seconds: number, weights: typeof DEFAULT_WEIGHTS }} */
export const routingConfig = {
  enable_heuristic: true,
  // API-146 raised 65 → 75. API-311 raises 75 → 90 so ordinary DeepSeek text
  // stays on Eco; only a near-ceiling ComplexityScore leaves Eco for 1214.
  T_simple: 90,
  sticky_ttl_seconds: 3600,
  weights: { ...DEFAULT_WEIGHTS },
};

export function getRoutingSettings() {
  return {
    enable_heuristic: routingConfig.enable_heuristic,
    T_simple: routingConfig.T_simple,
    sticky_ttl_seconds: routingConfig.sticky_ttl_seconds,
    weights: { ...routingConfig.weights },
    public_model: "deepseek-v4.1-flash",
    pools: ["text_simple", "text_full", "vision"],
    same_session_downgrade: true,
    fail_open_pool: "text_full",
  };
}

/**
 * @param {Partial<{ enable_heuristic: boolean, T_simple: number, sticky_ttl_seconds: number, weights: Record<string, number> }>} patch
 */
export function putRoutingSettings(patch = {}) {
  if (typeof patch.enable_heuristic === "boolean") {
    routingConfig.enable_heuristic = patch.enable_heuristic;
  }
  if (patch.T_simple != null) {
    const t = Number(patch.T_simple);
    if (!Number.isFinite(t) || t < 0 || t > 100) {
      throw Object.assign(new Error("T_simple must be 0..100"), {
        status: 400,
        code: "invalid_t_simple",
      });
    }
    routingConfig.T_simple = t;
  }
  if (patch.sticky_ttl_seconds != null) {
    const ttl = Number(patch.sticky_ttl_seconds);
    if (!Number.isFinite(ttl) || ttl < 60 || ttl > 86400) {
      throw Object.assign(new Error("sticky_ttl_seconds must be 60..86400"), {
        status: 400,
        code: "invalid_sticky_ttl",
      });
    }
    routingConfig.sticky_ttl_seconds = Math.floor(ttl);
  }
  if (patch.weights && typeof patch.weights === "object") {
    for (const key of Object.keys(DEFAULT_WEIGHTS)) {
      if (patch.weights[key] != null) {
        const w = Number(patch.weights[key]);
        if (!Number.isFinite(w)) {
          throw Object.assign(new Error(`invalid weight ${key}`), {
            status: 400,
            code: "invalid_weight",
          });
        }
        routingConfig.weights[key] = w;
      }
    }
  }
  return getRoutingSettings();
}
