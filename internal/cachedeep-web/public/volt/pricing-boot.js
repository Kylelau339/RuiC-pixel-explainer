/**
 * Boot public pricing feed without owning overlay/dictionaries.
 * Mutates brand.js PRICING object in place (nested fields), then refreshes
 * visible amounts / locked headline. Safe alongside sibling overlay work.
 */
import { PRICING } from "./brand.js?v=api103-01";
import {
  loadPublicPricing,
  toBrandPricing,
  headlineFor,
  applyPricingToDom,
  PRICING_HEADLINE,
} from "./pricing-feed.js?v=hitfree-01";
import {
  fetchSiteConfig,
  applyPromoPricing,
  renderPromoCopy,
} from "./site-announce.js?v=live-20261231";

function mergeIntoBrand(pricing) {
  const mapped = toBrandPricing(pricing);
  Object.assign(PRICING.standard, mapped.standard);
  if (mapped.standard.peak) {
    PRICING.standard.peak = {
      ...(PRICING.standard.peak || {}),
      ...mapped.standard.peak,
    };
  }
  if (mapped.standard.offPeak) {
    PRICING.standard.offPeak = {
      ...(PRICING.standard.offPeak || {}),
      ...mapped.standard.offPeak,
    };
  }
  Object.assign(PRICING.promo, mapped.promo);
  Object.assign(PRICING.officialPeak, mapped.officialPeak);
  if (mapped.officialOffPeak) {
    PRICING.officialOffPeak = {
      ...(PRICING.officialOffPeak || {}),
      ...mapped.officialOffPeak,
    };
  }
  if (mapped.activeWindow) PRICING.activeWindow = mapped.activeWindow;
}

function lockHeadline(pricing) {
  const lang = document.documentElement.lang || "zh-Hant";
  const text = headlineFor(lang, pricing) || PRICING_HEADLINE["zh-Hant"];
  const nodes = document.querySelectorAll(
    '[data-i18n="pricing.heading"], .pricing_heading, .cd-pricing_headline'
  );
  nodes.forEach((el) => {
    el.textContent = text;
  });
}

function scrubAdminFootnotes() {
  // Strip leftover admin marketing footnotes if any sibling left them in docs/landing.
  const banned = /全網最低|0\.45\s*×\s*活動|活动码脚注|admin footnote/i;
  document.querySelectorAll("p, li, small, .docs-note, .pricing_note").forEach((el) => {
    const t = el.textContent || "";
    if (banned.test(t) && t.length < 160) {
      el.remove();
    }
  });
}

function paintBadge(pricing) {
  const badge = pricing.active_campaign;
  let el = document.querySelector("[data-cd-campaign-badge]");
  if (!badge) {
    if (el) el.hidden = true;
    return;
  }
  if (!el) {
    const host =
      document.querySelector(".pricing_panel .pricing_price.is-active") ||
      document.querySelector(".pricing_panel") ||
      document.querySelector("[data-pricing]");
    if (!host) return;
    el = document.createElement("span");
    el.setAttribute("data-cd-campaign-badge", "");
    el.className = "cd-admin_badge";
    el.style.cssText =
      "display:inline-block;margin:0 0 8px;padding:4px 10px;background:#c4f041;border:1px solid #000;border-radius:999px;font-size:12px;";
    host.prepend(el);
  }
  el.hidden = false;
  el.textContent = badge.badge_label || badge.name || "";
}

let siteCfg = null;
try {
  siteCfg = await fetchSiteConfig();
} catch {
  siteCfg = null;
}

let { pricing, source } = await loadPublicPricing();
pricing = applyPromoPricing(siteCfg, pricing) || pricing;
mergeIntoBrand(pricing);
lockHeadline(pricing);
applyPricingToDom(pricing);
paintBadge(pricing);
renderPromoCopy(siteCfg);
scrubAdminFootnotes();
document.documentElement.dataset.cdPricingSource = source;
document.dispatchEvent(new CustomEvent("cd:pricing", { detail: { pricing, source, siteCfg } }));

// Re-apply after overlay i18n paints (sibling-owned timing).
const refresh = () => {
  lockHeadline(pricing);
  paintBadge(pricing);
  renderPromoCopy(siteCfg);
  scrubAdminFootnotes();
};
queueMicrotask(refresh);
setTimeout(refresh, 400);
setTimeout(refresh, 1200);

document.addEventListener("cd:lang-pricing", () => {
  applyPricingToDom(pricing);
  lockHeadline(pricing);
});
document.addEventListener("cd:od-calc-i18n", () => {
  // i18n may rewrite HTML that contains data-cd-price nodes — repaint amounts.
  applyPricingToDom(pricing);
});
