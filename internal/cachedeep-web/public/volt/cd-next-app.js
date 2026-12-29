/**
 * CacheDeep v2 Interactive Controller for index.html and pricing/index.html.
 * Handles:
 *  - Short session-once preloader (<= 550ms, skipped on reduced motion)
 *  - Typewriter monospace kicker in Hero
 *  - Accessible tabs (Architecture Workbench, Pricing, Status/Ecosystem, Code snippets)
 *  - Live /api/public/pricing fallback + data-cd-price repaint + promo cacheHitFree
 *  - Interactive cache-hit cost calculator synced with live rates & model switcher
 *  - Home live status telemetry (GET /api/status-history?days=90 + manual probe)
 *  - Copy buttons + FAQ accordion
 */
import { copyToClipboard, dictFor, getLang } from "./cd-next-shell.js?v=v2-01";

const FALLBACK_RATES = {
  "deepseek-v4.1-flash": {
    miss: 0.075,
    hit: 0.0015,
    out: 0.3,
    peakMiss: 0.15,
    peakHit: 0.003,
    peakOut: 0.6,
  },
  "kimi-k3.2-flash": {
    miss: 0.15,
    hit: 0.003,
    out: 0.6,
  },
};

let liveRates = {
  "deepseek-v4.1-flash": { ...FALLBACK_RATES["deepseek-v4.1-flash"] },
  "kimi-k3.2-flash": { ...FALLBACK_RATES["kimi-k3.2-flash"] },
};
let activeWindow = "off_peak";
let cacheHitFree = false;

function money(n, minFrac = 2, maxFrac = 4) {
  const x = Number(n);
  if (!Number.isFinite(x)) return "";
  let s = x.toFixed(maxFrac);
  while (s.includes(".")) {
    const frac = s.split(".")[1] || "";
    if (frac.length <= minFrac || !s.endsWith("0")) break;
    s = s.slice(0, -1);
  }
  return `$${s}`;
}

function initPreloader() {
  const el = document.getElementById("cdPreloader");
  if (!el) return;
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let seen = false;
  try {
    seen = sessionStorage.getItem("cd_v2_pre_seen") === "1";
  } catch {
    seen = false;
  }
  if (reduce || seen) {
    el.remove();
    return;
  }
  try {
    sessionStorage.setItem("cd_v2_pre_seen", "1");
  } catch {
    /* ignore */
  }
  setTimeout(() => {
    el.classList.add("is-done");
    setTimeout(() => el.remove(), 360);
  }, 500);
}

function initTypewriter() {
  const el = document.getElementById("cdKickerText");
  if (!el) return;
  const phrases = [
    "OPENAI-COMPATIBLE GATEWAY",
    "DEEPSEEK-V4.1-FLASH · 50% OFF",
    "KIMI-K3.2-FLASH · 232K CTX",
    "CROSS-MODEL FAILOVER READY",
  ];
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) {
    el.textContent = phrases[0];
    return;
  }
  let pi = 0;
  let ci = phrases[0].length;
  let deleting = true;
  el.textContent = phrases[0];

  const tick = () => {
    const cur = phrases[pi];
    if (deleting) {
      ci -= 1;
      el.textContent = cur.slice(0, Math.max(0, ci));
      if (ci <= 0) {
        deleting = false;
        pi = (pi + 1) % phrases.length;
        el.textContent = phrases[pi].slice(0, 1);
        ci = 1;
        setTimeout(tick, 90);
        return;
      }
      setTimeout(tick, 22);
    } else {
      ci += 1;
      el.textContent = cur.slice(0, ci);
      if (ci >= cur.length) {
        deleting = true;
        setTimeout(tick, 2200);
        return;
      }
      setTimeout(tick, 38);
    }
  };
  setTimeout(tick, 2200);
}

function wireTabGroup(selector, onSelect) {
  const tabs = Array.from(document.querySelectorAll(selector));
  if (!tabs.length) return;
  const select = (tab) => {
    tabs.forEach((t, idx) => {
      const active = t === tab;
      t.setAttribute("aria-selected", active ? "true" : "false");
      t.classList.toggle("is-active", active);
      t.tabIndex = active ? 0 : -1;
      const pid = t.getAttribute("aria-controls");
      if (pid) {
        const panel = document.getElementById(pid);
        if (panel) panel.hidden = !active;
      }
      if (active && onSelect) onSelect(idx, t);
    });
  };
  tabs.forEach((tab, idx) => {
    tab.addEventListener("click", () => select(tab));
    tab.addEventListener("keydown", (e) => {
      let next = null;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") next = tabs[(idx + 1) % tabs.length];
      if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = tabs[(idx - 1 + tabs.length) % tabs.length];
      if (e.key === "Home") next = tabs[0];
      if (e.key === "End") next = tabs[tabs.length - 1];
      if (!next) return;
      e.preventDefault();
      select(next);
      next.focus();
    });
  });
}

function ingestPricing(pricing) {
  if (!pricing?.standard) return;
  const std = pricing.standard;
  const off = std.off_peak || {};
  const peak = std.peak || {};
  liveRates["deepseek-v4.1-flash"] = {
    miss: Number(off.input_miss ?? 0.075),
    hit: pricing.cache_hit_free ? 0 : Number(off.input_cache_hit ?? 0.0015),
    out: Number(off.output ?? 0.3),
    peakMiss: Number(peak.input_miss ?? 0.15),
    peakHit: pricing.cache_hit_free ? 0 : Number(peak.input_cache_hit ?? 0.003),
    peakOut: Number(peak.output ?? 0.6),
  };
  const km = Array.isArray(pricing.models) ? pricing.models.find((m) => m?.model === "kimi-k3.2-flash") : null;
  liveRates["kimi-k3.2-flash"] = {
    miss: Number(km?.input_miss ?? peak.input_miss ?? 0.15),
    hit: pricing.cache_hit_free ? 0 : Number(km?.input_cache_hit ?? peak.input_cache_hit ?? 0.003),
    out: Number(km?.output ?? peak.output ?? 0.6),
  };
  activeWindow = pricing.active_window === "peak" ? "peak" : "off_peak";
  cacheHitFree = Boolean(pricing.cache_hit_free);

  paintPricingDom(pricing);
  highlightActiveWindow();
  updateCalculator();
}

function paintPricingDom(pricing) {
  const ds = liveRates["deepseek-v4.1-flash"];
  const km = liveRates["kimi-k3.2-flash"];
  const offOff = pricing.official_off_peak || { input_miss: 0.15, input_cache_hit: 0.003, output: 0.6 };
  const peakOff = pricing.official_peak || { input_miss: 0.3, input_cache_hit: 0.006, output: 1.2 };
  const map = {
    "ours.offpeak.miss": money(ds.miss, 3, 4),
    "ours.offpeak.hit": cacheHitFree ? "$0" : money(ds.hit, 4, 4),
    "ours.offpeak.out": money(ds.out, 2, 2),
    "ours.peak.miss": money(ds.peakMiss, 2, 3),
    "ours.peak.hit": cacheHitFree ? "$0" : money(ds.peakHit, 3, 4),
    "ours.peak.out": money(ds.peakOut, 2, 2),
    "official.offpeak.miss": money(offOff.input_miss, 2, 3),
    "official.offpeak.hit": money(offOff.input_cache_hit, 3, 4),
    "official.offpeak.out": money(offOff.output, 2, 2),
    "peak.miss": money(peakOff.input_miss, 2, 3),
    "peak.hit": money(peakOff.input_cache_hit, 3, 4),
    "peak.out": money(peakOff.output, 2, 2),
    "kimi.miss": money(km.miss, 2, 3),
    "kimi.hit": cacheHitFree ? "$0" : money(km.hit, 3, 4),
    "kimi.out": money(km.out, 2, 2),
  };
  document.querySelectorAll("[data-cd-price]").forEach((el) => {
    const key = el.getAttribute("data-cd-price");
    if (map[key] != null) el.textContent = map[key];
  });
}

function highlightActiveWindow() {
  document.querySelectorAll("[data-win-col]").forEach((th) => {
    th.classList.toggle("is-active-win", th.getAttribute("data-win-col") === activeWindow);
  });
}

async function fetchPricingFallback() {
  try {
    const res = await fetch("/api/public/pricing", { cache: "no-cache" });
    if (!res.ok) return;
    const json = await res.json();
    if (json?.standard) {
      ingestPricing(json);
      document.dispatchEvent(new CustomEvent("cd:pricing", { detail: { pricing: json, source: "direct" } }));
    }
  } catch {
    /* keep static fallback */
  }
}

let calcModel = "deepseek-v4.1-flash";
function updateCalculator() {
  const inputEl = document.getElementById("calc-input");
  const hitEl = document.getElementById("calc-hit");
  const outEl = document.getElementById("calc-output");
  const totalEl = document.getElementById("calc-total");
  const sumEl = document.getElementById("calc-summary");
  if (!inputEl || !hitEl || !outEl || !totalEl || !sumEl) return;

  const r = liveRates[calcModel] || liveRates["deepseek-v4.1-flash"];
  const inputM = Number(inputEl.value);
  const hit = Number(hitEl.value) / 100;
  const outputM = Number(outEl.value);
  const blended = (1 - hit) * r.miss + hit * r.hit;
  const cost = inputM * blended + outputM * r.out;
  const baseline = inputM * r.miss + outputM * r.out;
  const saved = baseline > 0 ? Math.max(0, (baseline - cost) / baseline) : 0;

  const d = dictFor();
  document.getElementById("calc-input-out").textContent = `${inputM} M`;
  document.getElementById("calc-hit-out").textContent = `${Math.round(hit * 100)}%`;
  document.getElementById("calc-output-out").textContent = `${outputM} M`;

  const subEl = document.getElementById("calc-sub");
  const noteEl = document.getElementById("calc-note");
  if (subEl) subEl.innerHTML = calcModel === "kimi-k3.2-flash" ? d["calc.subKimi"] : d["calc.subDs"];
  if (noteEl) noteEl.textContent = calcModel === "kimi-k3.2-flash" ? d["calc.noteKimi"] : d["calc.noteDs"];

  totalEl.innerHTML = `$${cost.toFixed(2)}<small>${d["calc.est"]}</small>`;
  const saveHtml =
    saved > 0.001
      ? `${d["calc.saved"]} <b class="save">${Math.round(saved * 100)}%</b>`
      : d["calc.nosave"];
  sumEl.innerHTML = `${d["calc.blend"]} <b>${money(blended, 4, 4)}</b> / 1M · ${d["calc.nocache"]} <b>${money(baseline, 2, 2)}</b> · ${saveHtml}`;
}

function initCalculator() {
  const inputEl = document.getElementById("calc-input");
  if (!inputEl) return;
  document.querySelectorAll("[data-calc-model]").forEach((btn) => {
    btn.addEventListener("click", () => {
      calcModel = btn.getAttribute("data-calc-model") || "deepseek-v4.1-flash";
      document.querySelectorAll("[data-calc-model]").forEach((b) => {
        const on = b.getAttribute("data-calc-model") === calcModel;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
      updateCalculator();
    });
  });
  ["calc-input", "calc-hit", "calc-output"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", updateCalculator);
  });
  document.addEventListener("cd:next-lang", updateCalculator);
  updateCalculator();
}

function stateText(state, d) {
  if (state === "ok") return d["hero.telOk"];
  if (state === "degraded") return d["hero.telDegraded"];
  if (state === "down") return d["hero.telDown"];
  return d["hero.telNone"];
}

function renderMiniBar(barEl, segments, d) {
  if (!barEl) return;
  barEl.innerHTML = "";
  const list = Array.isArray(segments) ? segments : [];
  if (!list.length) {
    barEl.hidden = true;
    return;
  }
  barEl.hidden = false;
  list.forEach((seg) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cd-uptime-seg";
    const st = seg.state || "none";
    btn.dataset.state = st;
    const label = `${seg.date || ""} · ${stateText(st, d)}${seg.last_ms != null ? ` · ${seg.last_ms} ms` : ""}`;
    btn.title = label;
    btn.setAttribute("aria-label", label);
    li.appendChild(btn);
    barEl.appendChild(li);
  });
}

let cachedHistory = null;
function paintHomeStatus(history) {
  const d = dictFor();
  const dsDot = document.getElementById("heroDsDot");
  const dsVal = document.getElementById("heroDsVal");
  const kmDot = document.getElementById("heroKmDot");
  const kmVal = document.getElementById("heroKmVal");

  if (!history) {
    if (dsVal) dsVal.textContent = d["hero.telUnavail"];
    if (kmVal) kmVal.textContent = d["hero.telUnavail"];
    return;
  }

  const dsState = ["ok", "degraded", "down"].includes(history.overall) ? history.overall : "none";
  const dsMs = history.latest?.ms;
  if (dsDot) dsDot.dataset.state = dsState;
  if (dsVal) dsVal.textContent = `${stateText(dsState, d)}${dsMs != null ? ` · ${dsMs} ms` : ""}`;

  const kimi = (Array.isArray(history.models) ? history.models : []).find(
    (m) => m?.model === "kimi-k3.2-flash"
  );
  const kmState = ["ok", "degraded", "down"].includes(kimi?.overall) ? kimi.overall : "none";
  const kmMs = kimi?.latest?.ms;
  if (kmDot) kmDot.dataset.state = kmState;
  if (kmVal) kmVal.textContent = `${stateText(kmState, d)}${kmMs != null ? ` · ${kmMs} ms` : ""}`;

  // Home #status 90-day bars
  const dsPct = document.getElementById("homeDsPct");
  const dsBar = document.getElementById("homeDsBar");
  const dsEmpty = document.getElementById("homeDsEmpty");
  const dsCheck = document.getElementById("homeDsCheck");
  const dsMeta = document.getElementById("homeDsMeta");
  if (dsCheck) dsCheck.dataset.state = dsState;
  if (dsPct) dsPct.textContent = history.has_history && history.uptime_pct != null ? `${Number(history.uptime_pct).toFixed(2)}%` : "—";
  if (dsMeta) {
    const loc = getLang() === "en" ? "en-HK" : getLang() === "zh-Hans" ? "zh-CN" : "zh-HK";
    const when = history.latest?.at
      ? new Date(history.latest.at).toLocaleString(loc, { hour12: false, timeZone: "Asia/Hong_Kong" })
      : "";
    dsMeta.textContent = `${stateText(dsState, d)}${dsMs != null ? ` · ${dsMs} ms` : ""}${when ? ` · ${when} HKT` : ""}`;
  }
  if (dsBar && dsEmpty) {
    const has = Boolean(history.has_history);
    renderMiniBar(dsBar, has ? history.segments : [], d);
    dsEmpty.hidden = has;
  }

  const kmPct = document.getElementById("homeKmPct");
  const kmBar = document.getElementById("homeKmBar");
  const kmEmpty = document.getElementById("homeKmEmpty");
  const kmCheck = document.getElementById("homeKmCheck");
  const kmMeta = document.getElementById("homeKmMeta");
  if (kmCheck) kmCheck.dataset.state = kmState;
  if (kmPct) kmPct.textContent = kimi?.has_history && kimi?.uptime_pct != null ? `${Number(kimi.uptime_pct).toFixed(2)}%` : "—";
  if (kmMeta) kmMeta.textContent = `${stateText(kmState, d)}${kmMs != null ? ` · ${kmMs} ms` : ""}`;
  if (kmBar && kmEmpty) {
    const has = Boolean(kimi?.has_history);
    renderMiniBar(kmBar, has ? kimi.segments : [], d);
    kmEmpty.hidden = has;
  }
}

async function initHomeStatus() {
  if (!document.getElementById("heroDsDot") && !document.getElementById("homeDsBar")) return;
  try {
    const res = await fetch("/api/status-history?days=90", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    cachedHistory = await res.json();
    paintHomeStatus(cachedHistory);
  } catch {
    paintHomeStatus(null);
  }

  const probeBtn = document.getElementById("homeProbeBtn");
  const probeNote = document.getElementById("homeProbeNote");
  if (probeBtn) {
    probeBtn.addEventListener("click", async () => {
      const d = dictFor();
      probeBtn.disabled = true;
      if (probeNote) probeNote.textContent = d["status.probing"];
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 58000);
      try {
        const res = await fetch("/api/status-history/probe", {
          method: "POST",
          cache: "no-store",
          signal: ctrl.signal,
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json) throw new Error("probe fail");
        if (json.history) {
          cachedHistory = json.history;
          paintHomeStatus(cachedHistory);
        }
        if (probeNote) probeNote.textContent = d["status.probeDoneOk"];
      } catch {
        if (probeNote) probeNote.textContent = d["status.probeDoneFail"];
      } finally {
        clearTimeout(timer);
        probeBtn.disabled = false;
      }
    });
  }

  document.addEventListener("cd:next-lang", () => {
    paintHomeStatus(cachedHistory);
  });
}

function initCodeAndCopy() {
  document.querySelectorAll("[data-copy]").forEach((btn) => {
    btn.addEventListener("click", () => copyToClipboard(btn.getAttribute("data-copy") || "", btn));
  });

  const copyCodeBtn = document.getElementById("copy-code");
  if (copyCodeBtn) {
    copyCodeBtn.addEventListener("click", () => {
      const activePanel = document.querySelector(".cd-code-panel:not([hidden]) pre");
      if (activePanel) copyToClipboard(activePanel.textContent || "", copyCodeBtn);
    });
  }

  const modelBtns = Array.from(document.querySelectorAll("[data-code-model]"));
  const kimiNote = document.getElementById("codeKimiNote");
  modelBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const model = btn.getAttribute("data-code-model") || "deepseek-v4.1-flash";
      const isKimi = model === "kimi-k3.2-flash";
      document.querySelectorAll("[data-code-model-val]").forEach((el) => {
        el.textContent = `"${model}"`;
      });
      document.querySelectorAll("[data-code-model-raw]").forEach((el) => {
        el.textContent = model;
      });
      modelBtns.forEach((b) => {
        const on = b.getAttribute("data-code-model") === model;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
      if (kimiNote) kimiNote.hidden = !isKimi;
    });
  });
}

function initFaq() {
  const buttons = Array.from(document.querySelectorAll(".cd-faq-q"));
  if (!buttons.length) return;
  const close = (btn) => {
    btn.setAttribute("aria-expanded", "false");
    const panel = document.getElementById(btn.getAttribute("aria-controls"));
    if (panel) panel.style.maxHeight = "0px";
  };
  const open = (btn) => {
    btn.setAttribute("aria-expanded", "true");
    const panel = document.getElementById(btn.getAttribute("aria-controls"));
    if (panel) panel.style.maxHeight = `${panel.scrollHeight}px`;
  };
  buttons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const isOpen = btn.getAttribute("aria-expanded") === "true";
      buttons.forEach(close);
      if (!isOpen) open(btn);
    });
  });
  window.addEventListener("resize", () => {
    buttons.forEach((btn) => {
      if (btn.getAttribute("aria-expanded") === "true") {
        const panel = document.getElementById(btn.getAttribute("aria-controls"));
        if (panel) panel.style.maxHeight = `${panel.scrollHeight}px`;
      }
    });
  });
}

// Boot page interactions
initPreloader();
initTypewriter();
wireTabGroup(".cd-ws-tab");
wireTabGroup(".cd-price-tab");
wireTabGroup(".cd-code-tab");
wireTabGroup(".cd-track-btn", (idx) => {
  const bar = document.getElementById("cdTrackProgress");
  if (bar) bar.style.transform = `translateX(${idx * 100}%)`;
});
initCalculator();
initCodeAndCopy();
initFaq();
initHomeStatus();

document.addEventListener("cd:pricing", (ev) => {
  if (ev?.detail?.pricing) ingestPricing(ev.detail.pricing);
});
// Direct fallback when brand.js is absent (e.g. local preview) or pricing-boot finishes later
fetchPricingFallback();
