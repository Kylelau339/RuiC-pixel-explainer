/**
 * CacheDeep v7-02 — Authentic Lenis + GSAP ScrollTrigger 2-Stage Cinema Controller
 * Buyer-first flow with exact 2 .pin-spacer integrity (01..08):
 *   - Stage 1 (#cdStageHeroModels): pinned 100svh, 01 Hero -> 02 Models 3D horizontal glide
 *   - Middle normal Lenis flow: 03 Pricing & Workload Estimator -> 04 Network & 24H Streaming
 *   - Stage 2 (#cdStageArchStatus): pinned 100svh, 05 Architecture 3 chapters -> 06 Status & Support
 *   - Lower normal Lenis flow: 07 DeepSelect -> 08 Quickstart & FAQ -> Outro
 */
import { copyToClipboard, dictFor, getLang } from "./cd-next-shell.js?v=mobile-tap-01";

const DEFAULT_RATES = {
  "deepseek-v4.1-flash": {
    miss: 0.075,
    hit: 0,
    out: 0.3,
    peakMiss: 0.15,
    peakHit: 0,
    peakOut: 0.6,
    offMiss: 0.15,
    offHit: 0.003,
    offOut: 0.6,
  },
  "kimi-k3.2-flash": {
    miss: 0.15,
    hit: 0,
    out: 0.6,
  },
};

let liveRates = {
  "deepseek-v4.1-flash": { ...DEFAULT_RATES["deepseek-v4.1-flash"] },
  "kimi-k3.2-flash": { ...DEFAULT_RATES["kimi-k3.2-flash"] },
};
let activeWindow = "off_peak";
let cacheHitFree = true;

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
    seen = sessionStorage.getItem("cd_v5_pre_seen") === "1";
  } catch {
    seen = false;
  }
  if (reduce || seen) {
    el.remove();
    return;
  }
  try {
    sessionStorage.setItem("cd_v5_pre_seen", "1");
  } catch {
    /* ignore */
  }
  setTimeout(() => {
    el.classList.add("is-done");
    setTimeout(() => el.remove(), 360);
  }, 480);
}

function initTypewriter() {
  const el = document.getElementById("cdKickerText");
  if (!el) return;
  const byLocale = {
    "zh-Hant": [
      "OPENAI /V1 相容閘道",
      "DEEPSEEK 離峰 0.25× 官方高峰",
      "快取命中永久 $0 免費",
      "KIMI 232K 全日固定價",
    ],
    "zh-Hans": [
      "OPENAI /V1 兼容网关",
      "DEEPSEEK 离峰 0.25× 官方高峰",
      "缓存命中永久 $0 免费",
      "KIMI 232K 全日固定价",
    ],
    en: [
      "OPENAI /V1 COMPATIBLE",
      "DEEPSEEK · OFF-PEAK 0.25× OFFICIAL PEAK",
      "CACHE HITS FREE ($0) FOREVER",
      "KIMI · 232K FLAT RATE",
    ],
  };
  let phrases = byLocale[getLang()] || byLocale["zh-Hant"];
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let pi = 0;
  let ci = phrases[0].length;
  let deleting = true;
  el.textContent = phrases[0];

  document.addEventListener("cd:next-lang", () => {
    phrases = byLocale[getLang()] || byLocale["zh-Hant"];
    pi = 0;
    ci = phrases[0].length;
    deleting = true;
    el.textContent = phrases[0];
  });

  if (reduce) return;

  const tick = () => {
    const cur = phrases[pi] || phrases[0];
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

function wireTabGroup(selector) {
  const tabs = Array.from(document.querySelectorAll(selector));
  if (!tabs.length) return;
  const select = (tab) => {
    tabs.forEach((t) => {
      const active = t === tab;
      t.setAttribute("aria-selected", active ? "true" : "false");
      t.classList.toggle("is-active", active);
      t.tabIndex = active ? 0 : -1;
      const pid = t.getAttribute("aria-controls");
      if (pid) {
        const panel = document.getElementById(pid);
        if (panel) panel.hidden = !active;
      }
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
  const offOff = pricing.official_off_peak || { input_miss: 0.15, input_cache_hit: 0.003, output: 0.6 };
  const peakOff = pricing.official_peak || { input_miss: 0.3, input_cache_hit: 0.006, output: 1.2 };
  const hitFree = pricing.cache_hit_free !== false;
  liveRates["deepseek-v4.1-flash"] = {
    miss: Number(off.input_miss ?? 0.075),
    hit: hitFree ? 0 : Number(off.input_cache_hit ?? 0),
    out: Number(off.output ?? 0.3),
    peakMiss: Number(peak.input_miss ?? 0.15),
    peakHit: hitFree ? 0 : Number(peak.input_cache_hit ?? 0),
    peakOut: Number(peak.output ?? 0.6),
    offMiss: Number(offOff.input_miss ?? 0.15),
    offHit: Number(offOff.input_cache_hit ?? 0.003),
    offOut: Number(offOff.output ?? 0.6),
  };
  const km = Array.isArray(pricing.models) ? pricing.models.find((m) => m?.model === "kimi-k3.2-flash") : null;
  liveRates["kimi-k3.2-flash"] = {
    miss: Number(km?.input_miss ?? peak.input_miss ?? 0.15),
    hit: hitFree ? 0 : Number(km?.input_cache_hit ?? 0),
    out: Number(km?.output ?? peak.output ?? 0.6),
  };
  activeWindow = pricing.active_window === "peak" ? "peak" : "off_peak";
  cacheHitFree = hitFree;

  const ds = liveRates["deepseek-v4.1-flash"];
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
    "kimi.miss": money(liveRates["kimi-k3.2-flash"].miss, 2, 3),
    "kimi.hit": cacheHitFree ? "$0" : money(liveRates["kimi-k3.2-flash"].hit, 3, 4),
    "kimi.out": money(liveRates["kimi-k3.2-flash"].out, 2, 2),
  };
  document.querySelectorAll("[data-cd-price]").forEach((el) => {
    const key = el.getAttribute("data-cd-price");
    if (map[key] != null) el.textContent = map[key];
  });
  document.querySelectorAll("[data-win-col]").forEach((th) => {
    th.classList.toggle("is-active-win", th.getAttribute("data-win-col") === activeWindow);
  });
  updateCalculator();
}

async function fetchPricingDirect() {
  try {
    const res = await fetch("/api/public/pricing", { cache: "no-cache" });
    if (!res.ok) return;
    const json = await res.json();
    if (json?.standard) {
      ingestPricing(json);
      document.dispatchEvent(new CustomEvent("cd:pricing", { detail: { pricing: json, source: "direct" } }));
    }
  } catch {
    /* keep static defaults */
  }
}

let calcModel = "deepseek-v4.1-flash";
function updateCalculator() {
  const inputEl = document.getElementById("calc-input");
  const hitEl = document.getElementById("calc-hit");
  const outEl = document.getElementById("calc-output");
  const totalEl = document.getElementById("calc-total");
  const cmpEl = document.getElementById("calc-compare");
  const sumEl = document.getElementById("calc-summary");
  if (!inputEl || !hitEl || !outEl || !totalEl || !sumEl) return;

  const isDs = calcModel === "deepseek-v4.1-flash";
  const r = liveRates[calcModel] || liveRates["deepseek-v4.1-flash"];
  const inputM = Number(inputEl.value);
  const hit = Number(hitEl.value) / 100;
  const outputM = Number(outEl.value);
  const blended = (1 - hit) * r.miss + hit * r.hit;
  const cost = inputM * blended + outputM * r.out;
  const deepEq = cost / 0.1;
  const baseline = inputM * r.miss + outputM * r.out;
  const saved = baseline > 0 ? Math.max(0, (baseline - cost) / baseline) : 0;

  const d = dictFor();
  document.getElementById("calc-input-out").textContent = `${inputM} M`;
  document.getElementById("calc-hit-out").textContent = `${Math.round(hit * 100)}%`;
  document.getElementById("calc-output-out").textContent = `${outputM} M`;
  const subEl = document.getElementById("calc-sub");
  const noteEl = document.getElementById("calc-note");
  if (subEl) subEl.innerHTML = isDs ? d["calc.subDs"] : d["calc.subKimi"];
  if (noteEl) noteEl.textContent = isDs ? d["calc.noteDs"] : d["calc.noteKimi"];
  const roundHalfUp = (val, digits) => {
    const f = 10 ** digits;
    return (Math.round((Number(val) + 1e-12) * f) / f).toFixed(digits);
  };
  totalEl.innerHTML = `$${roundHalfUp(cost, 2)}<small>${d["calc.est"]} · ≈ ${roundHalfUp(deepEq, 1)} ${d["calc.deepUnit"]}</small>`;

  if (cmpEl) {
    if (isDs && r.offMiss != null) {
      const offBlended = (1 - hit) * r.offMiss + hit * r.offHit;
      const offCost = inputM * offBlended + outputM * r.offOut;
      const offSaved = Math.max(0, offCost - cost);
      const offPct = offCost > 0 ? Math.round((offSaved / offCost) * 100) : 0;
      cmpEl.hidden = false;
      cmpEl.textContent = (d["calc.savedOfficial"] || "")
        .replace("{official}", `$${roundHalfUp(offCost, 2)}`)
        .replace("{saved}", `$${roundHalfUp(offSaved, 2)}`)
        .replace("{pct}", String(offPct));
    } else {
      cmpEl.hidden = true;
      cmpEl.textContent = "";
    }
  }

  const saveHtml =
    saved > 0.001
      ? `${d["calc.saved"]} <b class="save">${Math.round(saved * 100)}%</b>`
      : d["calc.nosave"];
  sumEl.innerHTML = `${d["calc.blend"]} <b>${money(blended, 4, 4)}</b> / 1M · ${d["calc.nocache"]} <b>${money(baseline, 2, 2)}</b> · ${saveHtml}`;
}

function initCalculator() {
  if (!document.getElementById("calc-input")) return;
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
    dsMeta.textContent = `${stateText(dsState, d)}${dsMs != null ? ` · ${dsMs} ms` : ""}${when ? ` · ${when} UTC+8` : ""}`;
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

  document.addEventListener("cd:next-lang", () => paintHomeStatus(cachedHistory));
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

/* =========================================================
   Word Illumination Split (preserves <strong> weights)
   ========================================================= */
let cachedLitWords = [];
function splitLitWords() {
  document.querySelectorAll("[data-lit-statement]").forEach((el) => {
    if (el.dataset.litSplit === "1") return;
    el.dataset.litSplit = "1";
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const raw = node.textContent || "";
        if (!raw.trim()) return;
        const tokens = /[\u4e00-\u9fff]/.test(raw)
          ? raw.match(/[\u4e00-\u9fff]{1,2}|[A-Za-z0-9./-]+|\s+|[^\s]/g) || [raw]
          : raw.split(/(\s+)/);
        const frag = document.createDocumentFragment();
        tokens.forEach((tk) => {
          if (/^\s+$/.test(tk)) {
            frag.appendChild(document.createTextNode(tk));
          } else {
            const sp = document.createElement("span");
            sp.className = "cd-lit-word";
            sp.textContent = tk;
            frag.appendChild(sp);
          }
        });
        node.parentNode?.replaceChild(frag, node);
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        Array.from(node.childNodes).forEach(walk);
      }
    };
    Array.from(el.childNodes).forEach(walk);
  });
  cachedLitWords = Array.from(document.querySelectorAll(".cd-lit-word"));
}

function selectTabVisual(selector, idx) {
  const tabs = Array.from(document.querySelectorAll(selector));
  const target = tabs[Math.max(0, Math.min(tabs.length - 1, idx))];
  if (!target) return;
  tabs.forEach((t, i) => {
    const active = t === target;
    t.setAttribute("aria-selected", active ? "true" : "false");
    t.classList.toggle("is-active", active);
    t.tabIndex = active ? 0 : -1;
    if (selector === ".cd-ws-tab") {
      const slide = document.querySelector(`.cd-arch-slide[data-slide-idx="${i}"]`);
      if (slide) slide.classList.toggle("is-mobile-active", active);
    }
  });
  if (selector === ".cd-track-btn") {
    const bar = document.getElementById("cdTrackProgress");
    if (bar) bar.style.transform = `translateX(${idx * 100}%)`;
  }
}

/* =========================================================
   Real Lenis + GSAP ScrollTrigger 2-Stage Cinema Choreography
   Buyer-first sequence:
     Stage 1 (#cdStageHeroModels): 01 Hero -> 02 Models glide
     Flow: 03 Pricing & Workload Estimator
     Stage 2 (#cdStageArchStatus): 04 Architecture 3 chapters -> 05 Status & Support
     Flow: 06 DeepSelect -> 07 Quickstart & FAQ -> Outro
   ========================================================= */
function initCinemaStages() {
  splitLitWords();
  const stage1 = document.getElementById("cdStageHeroModels");
  const stage2 = document.getElementById("cdStageArchStatus");
  const railFill = document.getElementById("cdScrollRailFill");
  const railNum = document.getElementById("cdScrollRailNum");
  const railDots = Array.from(document.querySelectorAll(".cd-scroll-rail__dots a"));

  const hasLib = typeof window.Lenis === "function" && window.gsap && window.ScrollTrigger;
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const desktop = window.innerWidth >= 960 && window.innerHeight >= 640;

  // Mobile / reduced-motion tab clicks
  if (!hasLib || reduce || !desktop || !stage1 || !stage2) {
    document.querySelectorAll(".cd-ws-tab").forEach((t, idx) => {
      t.addEventListener("click", () => {
        selectTabVisual(".cd-ws-tab", idx);
        document.querySelectorAll(".cd-arch-focus-stack > .cd-arch-focus").forEach((ch, i) => {
          ch.hidden = i !== idx;
        });
      });
    });
    document.querySelectorAll(".cd-track-btn").forEach((t, idx) => {
      t.addEventListener("click", () => {
        selectTabVisual(".cd-track-btn", idx);
        document.querySelectorAll(".cd-track-panel-stack > .cd-track-panel").forEach((p, i) => {
          p.hidden = i !== idx;
        });
      });
    });
    selectTabVisual(".cd-ws-tab", 0);
    selectTabVisual(".cd-track-btn", 0);
    return;
  }

  const gsap = window.gsap;
  const ScrollTrigger = window.ScrollTrigger;
  gsap.registerPlugin(ScrollTrigger);

  const lenis = new window.Lenis({
    lerp: 0.085,
    smoothWheel: true,
    wheelMultiplier: 1,
    syncTouch: false,
  });
  window.__cdLenis = lenis;
  lenis.on("scroll", ScrollTrigger.update);
  gsap.ticker.add((time) => {
    lenis.raf(time * 1000);
  });
  gsap.ticker.lagSmoothing(0);

  const cmdDialog = document.getElementById("cdCmdDialog");
  if (cmdDialog) {
    new MutationObserver(() => {
      if (cmdDialog.open) lenis.stop();
      else lenis.start();
    }).observe(cmdDialog, { attributes: true, attributeFilter: ["open"] });
  }

  const updateRail = (idx) => {
    if (railNum) railNum.textContent = `0${idx + 1}`;
    railDots.forEach((a, i) => a.classList.toggle("is-active", i === idx));
  };

  if (railFill) {
    gsap.to(railFill, {
      scaleY: 1,
      ease: "none",
      scrollTrigger: { trigger: document.body, start: "top top", end: "bottom bottom", scrub: 0.1 },
    });
  }

  /* ---------------------------------------------------------
     STAGE 1: Pinned 100svh — 01 Hero -> 02 Models Glide
     --------------------------------------------------------- */
  const heroLayer = stage1.querySelector(".cd-stage-layer--hero");
  const modelsLayer = stage1.querySelector(".cd-stage-layer--models");
  const dropsTrack = document.getElementById("cdDropsTrack");

  const st1 = gsap.timeline({
    scrollTrigger: {
      trigger: stage1,
      start: "top 72px",
      end: "+=2100",
      pin: true,
      scrub: 0.55,
      anticipatePin: 1,
      onUpdate: (self) => {
        const p = self.progress;
        updateRail(p < 0.22 ? 0 : 1);
        const heroOn = p < 0.22;
        if (heroLayer) heroLayer.style.pointerEvents = heroOn ? "auto" : "none";
        if (modelsLayer) modelsLayer.style.pointerEvents = heroOn ? "none" : "auto";
      },
    },
  });

  st1.to(heroLayer, { opacity: 0, y: -38, scale: 0.985, duration: 0.24, ease: "power2.out" }, 0);
  st1.fromTo(modelsLayer, { opacity: 0, y: 34 }, { opacity: 1, y: 0, duration: 0.24, ease: "power2.out" }, 0.12);
  if (dropsTrack) {
    st1.fromTo(
      dropsTrack,
      { xPercent: 3, rotation: -1.4 },
      { xPercent: -26, rotation: -0.6, duration: 0.72, ease: "none" },
      0.24
    );
  }

  /* ---------------------------------------------------------
     STAGE 2: Pinned 100svh — 04 Architecture -> 05 Status & Support
     --------------------------------------------------------- */
  const archLayer = stage2.querySelector(".cd-stage-layer--arch");
  const archChapters = Array.from(stage2.querySelectorAll(".cd-arch-focus-stack > .cd-arch-focus"));
  const archPinBar = document.querySelector("#cdArchPinBar span");
  const statusLayer = stage2.querySelector(".cd-stage-layer--status");
  const statusPanels = Array.from(stage2.querySelectorAll(".cd-track-panel-stack > .cd-track-panel"));

  const st2 = gsap.timeline({
    scrollTrigger: {
      trigger: stage2,
      start: "top 72px",
      end: "+=3400",
      pin: true,
      scrub: 0.55,
      anticipatePin: 1,
      onUpdate: (self) => {
        const p = self.progress;
        updateRail(p < 0.48 ? 4 : 5);
        const archOn = p < 0.48;
        if (archLayer) archLayer.style.pointerEvents = archOn ? "auto" : "none";
        if (statusLayer) statusLayer.style.pointerEvents = archOn ? "none" : "auto";
        if (archOn) {
          const idx = p < 0.16 ? 0 : p < 0.32 ? 1 : 2;
          selectTabVisual(".cd-ws-tab", idx);
          archChapters.forEach((ch, i) => {
            ch.style.pointerEvents = i === idx ? "auto" : "none";
          });
        } else {
          const sp = (p - 0.48) / 0.52;
          const idx = sp < 0.34 ? 0 : sp < 0.68 ? 1 : 2;
          selectTabVisual(".cd-track-btn", idx);
          statusPanels.forEach((panel, i) => {
            panel.style.pointerEvents = i === idx ? "auto" : "none";
          });
        }
        const n = cachedLitWords.length;
        if (n) {
          const litP = Math.max(0.2, Math.min(1, p / 0.14 + 0.2));
          for (let i = 0; i < n; i++) {
            const lit = Math.max(0.28, Math.min(1, (litP - i / n) * 5.2 + 0.28));
            cachedLitWords[i].style.opacity = lit.toFixed(2);
          }
        }
      },
    },
  });

  if (archChapters.length === 3) {
    gsap.set(archChapters[0], { opacity: 1, y: 0 });
    gsap.set([archChapters[1], archChapters[2]], { opacity: 0, y: 26 });
    st2.to(archChapters[0], { opacity: 0, y: -24, duration: 0.08 }, 0.14);
    st2.to(archChapters[1], { opacity: 1, y: 0, duration: 0.08 }, 0.16);
    st2.to(archChapters[1], { opacity: 0, y: -24, duration: 0.08 }, 0.3);
    st2.to(archChapters[2], { opacity: 1, y: 0, duration: 0.08 }, 0.32);
  }
  if (archPinBar) {
    st2.fromTo(archPinBar, { scaleX: 0 }, { scaleX: 1, duration: 0.45, ease: "none" }, 0);
  }
  st2.to(archLayer, { opacity: 0, y: -32, duration: 0.09, ease: "power2.inOut" }, 0.44);
  st2.fromTo(statusLayer, { opacity: 0, y: 36 }, { opacity: 1, y: 0, duration: 0.09, ease: "power2.inOut" }, 0.47);

  if (statusPanels.length === 3) {
    gsap.set(statusPanels[0], { opacity: 1, y: 0 });
    gsap.set([statusPanels[1], statusPanels[2]], { opacity: 0, y: 28 });

    st2.to(statusPanels[0], { opacity: 0, y: -24, duration: 0.07 }, 0.64);
    st2.to(statusPanels[1], { opacity: 1, y: 0, duration: 0.07 }, 0.66);

    st2.to(statusPanels[1], { opacity: 0, y: -24, duration: 0.07 }, 0.81);
    st2.to(statusPanels[2], { opacity: 1, y: 0, duration: 0.07 }, 0.83);
  }

  // Click tabs / nav anchors via Lenis
  const scrollToStageFrac = (st, frac) => {
    const dest = st.start + (st.end - st.start) * frac;
    lenis.scrollTo(dest, { duration: 0.9 });
  };
  document.querySelectorAll(".cd-ws-tab").forEach((t, idx) => {
    t.addEventListener("click", () => {
      if (st2.scrollTrigger) scrollToStageFrac(st2.scrollTrigger, [0.06, 0.24, 0.4][idx] ?? 0.06);
    });
  });
  document.querySelectorAll(".cd-track-btn").forEach((t, idx) => {
    t.addEventListener("click", () => {
      if (st2.scrollTrigger) scrollToStageFrac(st2.scrollTrigger, [0.58, 0.76, 0.94][idx] ?? 0.58);
    });
  });

  // Rail updates for normal-flow sections
  const pricingSec = document.getElementById("pricing");
  const netSec = document.getElementById("network");
  const extSec = document.getElementById("deepselect");
  const qsSec = document.getElementById("quickstart");
  if (pricingSec) {
    ScrollTrigger.create({ trigger: pricingSec, start: "top 45%", end: "bottom 45%", onEnter: () => updateRail(2), onEnterBack: () => updateRail(2) });
  }
  if (netSec) {
    ScrollTrigger.create({ trigger: netSec, start: "top 45%", end: "bottom 45%", onEnter: () => updateRail(3), onEnterBack: () => updateRail(3) });
  }
  if (extSec) {
    ScrollTrigger.create({ trigger: extSec, start: "top 45%", end: "bottom 45%", onEnter: () => updateRail(6), onEnterBack: () => updateRail(6) });
  }
  if (qsSec) {
    ScrollTrigger.create({ trigger: qsSec, start: "top 45%", end: "bottom 45%", onEnter: () => updateRail(7), onEnterBack: () => updateRail(7) });
  }

  document.querySelectorAll('a[href^="#"]').forEach((a) => {
    a.addEventListener("click", (e) => {
      const id = a.getAttribute("href").slice(1);
      if (id === "top") {
        e.preventDefault();
        lenis.scrollTo(0, { duration: 0.9 });
      } else if (id === "models" && st1.scrollTrigger) {
        e.preventDefault();
        scrollToStageFrac(st1.scrollTrigger, 0.36);
      } else if (id === "architecture" && st2.scrollTrigger) {
        e.preventDefault();
        scrollToStageFrac(st2.scrollTrigger, 0.06);
      } else if (id === "status" && st2.scrollTrigger) {
        e.preventDefault();
        scrollToStageFrac(st2.scrollTrigger, 0.58);
      } else {
        const el = document.getElementById(id);
        if (el) {
          e.preventDefault();
          lenis.scrollTo(el, { offset: -68, duration: 0.9 });
        }
      }
    });
  });

  document.addEventListener("cd:next-lang", () => {
    document.querySelectorAll("[data-lit-statement]").forEach((el) => {
      el.dataset.litSplit = "0";
    });
    splitLitWords();
    ScrollTrigger.refresh();
  });

  window.addEventListener("load", () => ScrollTrigger.refresh());
}

function initHomeCommunityPreview() {
  const listEl = document.getElementById("homeCmList");
  if (!listEl) return;
  let cachedItems = null;

  const paintRows = () => {
    if (!Array.isArray(cachedItems) || !cachedItems.length) return;
    const d = dictFor();
    const frag = document.createDocumentFragment();
    for (const t of cachedItems.slice(0, 3)) {
      const a = document.createElement("a");
      a.className = "cd-home-cm__row";
      a.href = `/community/t/${Number(t.id)}`;

      const left = document.createElement("span");
      const titleLine = document.createElement("span");
      titleLine.className = "cd-home-cm__row-title";
      if (t.pinned) {
        const pin = document.createElement("span");
        pin.className = "cd-home-cm__pin";
        pin.textContent = d["home.cm.pin"] || "置頂";
        titleLine.append(pin);
      }
      titleLine.append(document.createTextNode(String(t.title || "")));

      const exc = document.createElement("span");
      exc.className = "cd-home-cm__row-excerpt";
      exc.textContent = String(t.excerpt || "");
      left.append(titleLine, exc);

      const meta = document.createElement("span");
      meta.className = "cd-home-cm__row-meta";
      const author = document.createElement("span");
      author.textContent = `@${String(t.author?.handle || "dev")}`;
      const replies = document.createElement("span");
      replies.textContent = `${Number(t.reply_count || 0)} ${d["home.cm.replies"] || "回覆"}`;
      meta.append(author, replies);

      a.append(left, meta);
      frag.append(a);
    }
    listEl.replaceChildren(frag);
  };

  fetch("/api/community/threads?limit=3&sort=active", { headers: { Accept: "application/json" } })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (data && Array.isArray(data.items) && data.items.length) {
        cachedItems = data.items;
        paintRows();
      }
    })
    .catch(() => {
      /* keep graceful static link fallback */
    });

  document.addEventListener("cd:next-lang", paintRows);
}

// Boot
initPreloader();
initTypewriter();
wireTabGroup(".cd-price-tab");
wireTabGroup(".cd-code-tab");
initCalculator();
initCodeAndCopy();
initFaq();
initHomeStatus();
initHomeCommunityPreview();
initCinemaStages();

document.addEventListener("cd:pricing", (ev) => {
  if (ev?.detail?.pricing) ingestPricing(ev.detail.pricing);
});
fetchPricingDirect();
