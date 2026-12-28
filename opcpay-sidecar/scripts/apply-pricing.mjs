#!/usr/bin/env node
/**
 * One-shot pricing apply: write SSOT + sync New API GroupRatio for *current* window.
 *
 * Usage:
 *   node scripts/apply-pricing.mjs --sync
 *   node scripts/apply-pricing.mjs --peak-ratio 0.5 --offpeak-ratio 0.25 --promo-ratio 0.225 --sync
 *   node scripts/apply-pricing.mjs --etag pricing-v3-half-official --sync
 *   node scripts/apply-pricing.mjs --dry-run
 *   node scripts/apply-pricing.mjs --force-window peak --sync   # test only
 *
 * Env: CD_PRICING_PATH, CD_NEWAPI_BASE, CD_NEWAPI_ADMIN_TOKEN
 */
import {
  readPricing,
  mergePricing,
  publicPricingPayload,
  syncNewApiGroupRatio,
  dollarsFromRatio,
  STANDARD_PEAK_RATIO,
  STANDARD_OFF_PEAK_RATIO,
  HEADLINE,
} from "../lib/pricing.js";

function arg(name) {
  const i = process.argv.indexOf(name);
  if (i === -1) return null;
  return process.argv[i + 1] ?? null;
}

function has(flag) {
  return process.argv.includes(flag);
}

function num(name) {
  const v = arg(name);
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

async function main() {
  const dry = has("--dry-run");
  const doSync = has("--sync") || has("--force-sync");
  const peakRatio = num("--peak-ratio") ?? num("--standard-peak-ratio");
  const offPeakRatio =
    num("--offpeak-ratio") ??
    num("--off-peak-ratio") ??
    num("--standard-ratio"); // legacy flag → off-peak
  const promoRatio = num("--promo-ratio");
  const forceWindow = arg("--force-window");

  const partial = {
    headline: { ...HEADLINE },
    etag: arg("--etag") || "pricing-v3-half-official",
  };
  partial.standard = {};
  if (peakRatio != null) {
    partial.standard.peak = { group_ratio: peakRatio };
  } else {
    partial.standard.peak = { group_ratio: STANDARD_PEAK_RATIO };
  }
  if (offPeakRatio != null) {
    partial.standard.off_peak = { group_ratio: offPeakRatio };
  } else {
    partial.standard.off_peak = { group_ratio: STANDARD_OFF_PEAK_RATIO };
  }
  if (promoRatio != null) partial.promo = { group_ratio: promoRatio };
  if (forceWindow === "peak" || forceWindow === "off_peak") {
    partial.force_window = forceWindow;
  }

  let pricing;
  if (dry) {
    const cur = readPricing();
    const preview = {
      ...cur,
      ...partial,
      standard: {
        ...cur.standard,
        peak: {
          ...cur.standard.peak,
          ...(partial.standard.peak || {}),
          ...dollarsFromRatio(
            partial.standard.peak?.group_ratio ?? STANDARD_PEAK_RATIO
          ),
        },
        off_peak: {
          ...cur.standard.off_peak,
          ...(partial.standard.off_peak || {}),
          ...dollarsFromRatio(
            partial.standard.off_peak?.group_ratio ?? STANDARD_OFF_PEAK_RATIO
          ),
        },
      },
      promo: {
        ...cur.promo,
        ...(partial.promo || {}),
      },
      headline: partial.headline,
      etag: partial.etag,
      force_window: partial.force_window,
    };
    pricing = preview;
  } else {
    pricing = mergePricing(partial);
  }

  const payload = publicPricingPayload(pricing);
  console.log(
    JSON.stringify(
      {
        dry_run: dry,
        pricing: payload,
        active_window: payload.active_window,
        standard_group_ratio: payload.standard.group_ratio,
        peak_group_ratio: payload.standard.peak.group_ratio,
        off_peak_group_ratio: payload.standard.off_peak.group_ratio,
        promo_group_ratio: payload.promo.group_ratio,
      },
      null,
      2
    )
  );

  if (!doSync) {
    console.error(
      "Note: pass --sync to PUT New API GroupRatio for the *current* window (or --dry-run to preview only)."
    );
    return;
  }

  if (dry) {
    console.error("dry-run: skipping GroupRatio sync");
    return;
  }

  const sync = await syncNewApiGroupRatio(pricing);
  const next = mergePricing({
    billing_hook: {
      last_sync: new Date().toISOString(),
      last_error: sync.ok ? null : sync.detail,
      last_window: payload.active_window,
    },
    etag: pricing.etag || "pricing-v3-half-official",
  });
  void next;

  console.log(JSON.stringify({ billing_sync: sync }, null, 2));
  if (!sync.ok && sync.attempted) process.exitCode = 2;
  if (!sync.attempted) process.exitCode = 3;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
