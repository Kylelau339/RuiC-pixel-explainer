/** Product brand — CacheDeep (DeepSeek Flash API relay). */
export const BRAND = "CacheDeep";
export const PRODUCT = "DeepSeek Flash API";
export const MODEL = "deepseek-v4.1-flash";
export const API_BASE = "https://api.cachedeep.com/v1";
/** @deprecated use API_BASE — kept so older imports keep working */
export const API_BASE_PLACEHOLDER = API_BASE;

/** Cold fallback — live feed mutates nested fields after boot (API-103). */
export const PRICING = {
  standard: {
    groupRatio: 0.25,
    inputMissPer1M: 0.075,
    inputCacheHitPer1M: 0.0015,
    outputPer1M: 0.3,
    peak: {
      groupRatio: 0.5,
      inputMissPer1M: 0.15,
      inputCacheHitPer1M: 0.003,
      outputPer1M: 0.6,
    },
    offPeak: {
      groupRatio: 0.25,
      inputMissPer1M: 0.075,
      inputCacheHitPer1M: 0.0015,
      outputPer1M: 0.3,
    },
  },
  promo: {
    groupRatio: 0.225,
    inputMissPer1M: 0.0675,
    inputCacheHitPer1M: 0.00135,
    outputPer1M: 0.27,
  },
  officialPeak: {
    inputMissPer1M: 0.3,
    inputCacheHitPer1M: 0.006,
    outputPer1M: 1.2,
  },
  officialOffPeak: {
    inputMissPer1M: 0.15,
    inputCacheHitPer1M: 0.003,
    outputPer1M: 0.6,
  },
  activeWindow: "off_peak",
};
