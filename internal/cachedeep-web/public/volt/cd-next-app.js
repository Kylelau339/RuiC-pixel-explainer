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
import { copyToClipboard, dictFor, getLang } from "./cd-next-shell.js?v=v4-04";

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

/* =========================================================
   v4-04 True Lenis-Physics Weighted Smooth Scroll (Zero-Lag)
   - Uses behavior: "instant" (never fights CSS scroll-behavior: smooth!)
   - Normalizes wheel deltaMode (px/line/page), handles mouse wheel & trackpad cleanly
   - Yields to open <dialog>, Ctrl/Meta zoom, nested scroll containers, keyboard & scrollbar
   - Drives cached rAF visual choreography in lockstep on the same frame
   ========================================================= */
function createLenisStyleScroll(onScrollStep) {
  const fine = window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!fine || reduce) return null;

  let targetY = window.scrollY;
  let currentY = window.scrollY;
  let isAnimating = false;
  let lerpAmt = 0.085;
  let rafId = 0;

  const getMax = () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const clamp = (y) => Math.max(0, Math.min(getMax(), y));

  const normalizeDelta = (e) => {
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 32; // Firefox lines
    else if (e.deltaMode === 2) dy *= window.innerHeight; // Page
    return dy;
  };

  const canScrollChild = (target, dy) => {
    let el = target;
    while (el && el !== document.body && el !== document.documentElement) {
      if (el.scrollHeight > el.clientHeight + 2) {
        const ov = getComputedStyle(el).overflowY;
        if (ov === "auto" || ov === "scroll") {
          if ((dy < 0 && el.scrollTop > 0) || (dy > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1)) {
            return true;
          }
        }
      }
      el = el.parentElement;
    }
    return false;
  };

  const stop = () => {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    isAnimating = false;
  };

  const frame = () => {
    const diff = targetY - currentY;
    if (Math.abs(diff) < 0.25) {
      currentY = targetY;
      window.scrollTo({ top: currentY, behavior: "instant" });
      if (onScrollStep) onScrollStep(currentY);
      stop();
      return;
    }
    currentY += diff * lerpAmt;
    window.scrollTo({ top: currentY, behavior: "instant" });
    if (onScrollStep) onScrollStep(currentY);
    rafId = requestAnimationFrame(frame);
  };

  const kick = () => {
    if (!isAnimating) {
      isAnimating = true;
      rafId = requestAnimationFrame(frame);
    }
  };

  window.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey || e.metaKey || e.defaultPrevented) return;
      if (document.querySelector("dialog[open]")) return;
      const dy = normalizeDelta(e);
      if (Math.abs(dy) < 0.1) return;
      if (canScrollChild(e.target, dy)) return;

      e.preventDefault();
      if (!isAnimating) {
        targetY = window.scrollY;
        currentY = window.scrollY;
      }
      // Trackpad micro-events stay snappy (0.14); discrete mouse-wheel notches glide silkily (0.082)
      lerpAmt = Math.abs(dy) < 35 ? 0.14 : 0.082;
      targetY = clamp(targetY + dy);
      kick();
    },
    { passive: false }
  );

  // Instant yield when user grabs scrollbar or uses keyboard navigation
  window.addEventListener("pointerdown", () => {
    stop();
    targetY = window.scrollY;
    currentY = window.scrollY;
  }, { passive: true });

  window.addEventListener("keydown", (e) => {
    if (["Space", "PageDown", "PageUp", "ArrowDown", "ArrowUp", "Home", "End"].includes(e.code)) {
      stop();
      targetY = window.scrollY;
      currentY = window.scrollY;
    }
  }, { passive: true });

  window.addEventListener("scroll", () => {
    if (!isAnimating) {
      targetY = window.scrollY;
      currentY = window.scrollY;
    }
  }, { passive: true });

  window.addEventListener("resize", () => {
    targetY = clamp(targetY);
    currentY = clamp(currentY);
  }, { passive: true });

  return {
    scrollTo(y) {
      targetY = clamp(y);
      currentY = window.scrollY;
      lerpAmt = 0.095;
      kick();
    },
  };
}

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

function isPinActive() {
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return !reduce && window.innerWidth >= 960 && window.innerHeight >= 640;
}

function selectTabIndex(selector, idx) {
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
    if (selector === ".cd-track-btn") {
      const pid = t.getAttribute("aria-controls");
      const panel = pid ? document.getElementById(pid) : null;
      if (panel && !isPinActive()) panel.hidden = !active;
    }
  });
  if (selector === ".cd-track-btn") {
    const bar = document.getElementById("cdTrackProgress");
    if (bar) bar.style.transform = `translateX(${idx * 100}%)`;
  }
}

function initScrollChoreography() {
  splitLitWords();

  const archTrack = document.querySelector(".cd-pin-track--arch");
  const archRail = document.getElementById("cdArchRail");
  const archInner = archTrack?.querySelector(".cd-stage-3d__inner") || null;
  const archBar = document.getElementById("cdArchPinBar");
  const modelsTrack = document.querySelector(".cd-pin-track--models");
  const statusTrack = document.querySelector(".cd-pin-track--status");
  const statusPanels = Array.from(document.querySelectorAll(".cd-track-panel-stack > .cd-track-panel"));
  const railFill = document.getElementById("cdScrollRailFill");
  const railNum = document.getElementById("cdScrollRailNum");
  const railDots = Array.from(document.querySelectorAll(".cd-scroll-rail__dots a"));
  const sections = ["top", "architecture", "models", "pricing", "status", "quickstart"]
    .map((id) => document.getElementById(id))
    .filter(Boolean);

  if (!sections.length && !railFill) return;

  // Cache layout metrics — never call getBoundingClientRect() in the animation loop
  let metrics = {
    maxScroll: 1,
    vh: window.innerHeight,
    sectionTops: [],
    archTop: 0,
    archTravel: 1,
    modelsTop: 0,
    modelsTravel: 1,
    statusTop: 0,
    statusTravel: 1,
  };
  const measure = () => {
    const vh = window.innerHeight;
    metrics = {
      maxScroll: Math.max(1, document.documentElement.scrollHeight - vh),
      vh,
      sectionTops: sections.map((sec) => (sec.closest(".cd-pin-track") || sec).offsetTop),
      archTop: archTrack ? archTrack.offsetTop : 0,
      archTravel: archTrack ? Math.max(1, archTrack.offsetHeight - vh + 68) : 1,
      modelsTop: modelsTrack ? modelsTrack.offsetTop : 0,
      modelsTravel: modelsTrack ? Math.max(1, modelsTrack.offsetHeight - vh + 68) : 1,
      statusTop: statusTrack ? statusTrack.offsetTop : 0,
      statusTravel: statusTrack ? Math.max(1, statusTrack.offsetHeight - vh + 68) : 1,
    };
  };
  measure();
  window.addEventListener("resize", measure, { passive: true });
  window.addEventListener("load", measure, { passive: true });

  let smoothScroll = null;
  const bindPinClick = (track, selector) => {
    const tabs = Array.from(document.querySelectorAll(selector));
    tabs.forEach((tab, idx) => {
      tab.addEventListener("click", () => {
        selectTabIndex(selector, idx);
        if (track && isPinActive()) {
          measure();
          const maxTravel = Math.max(1, track.offsetHeight - window.innerHeight + 68);
          const targetFrac = tabs.length <= 1 ? 0 : idx / (tabs.length - 1);
          const top = track.offsetTop + maxTravel * Math.min(0.98, Math.max(0.02, targetFrac));
          if (smoothScroll) smoothScroll.scrollTo(top);
          else window.scrollTo({ top, behavior: "smooth" });
        }
      });
    });
  };
  bindPinClick(archTrack, ".cd-ws-tab");
  bindPinClick(statusTrack, ".cd-track-btn");

  document.addEventListener("cd:next-lang", () => {
    document.querySelectorAll("[data-lit-statement]").forEach((el) => {
      el.dataset.litSplit = "0";
    });
    splitLitWords();
    measure();
  });

  document.querySelectorAll('a[href^="#"]').forEach((a) => {
    a.addEventListener("click", (e) => {
      const id = a.getAttribute("href").slice(1);
      const target = id ? document.getElementById(id) : null;
      if (!target) return;
      e.preventDefault();
      const anchor = target.closest(".cd-pin-track") || target;
      const dest = Math.max(0, anchor.offsetTop - 64);
      if (smoothScroll) smoothScroll.scrollTo(dest);
      else window.scrollTo({ top: dest, behavior: "smooth" });
    });
  });

  const prog = (scrollY, top, travel) => Math.min(1, Math.max(0, (scrollY - top) / travel));

  let curArchP = -1;
  let curModelsP = -1;
  let curStatusP = -1;
  let curGlobalP = -1;
  let lastLitProg = -1;
  let lastActiveIdx = -1;
  let lastArchIdx = -1;
  let lastStatusIdx = -1;
  let rafPending = false;

  selectTabIndex(".cd-ws-tab", 0);
  selectTabIndex(".cd-track-btn", 0);

  const tick = () => {
    rafPending = false;
    const y = window.scrollY;
    const targetGlobal = Math.min(1, Math.max(0, y / metrics.maxScroll));
    curGlobalP = curGlobalP < 0 ? targetGlobal : curGlobalP + (targetGlobal - curGlobalP) * 0.25;
    if (railFill) railFill.style.transform = `scaleY(${curGlobalP.toFixed(4)})`;

    let activeIdx = 0;
    const probeY = y + metrics.vh * 0.35;
    for (let i = 0; i < metrics.sectionTops.length; i++) {
      if (metrics.sectionTops[i] <= probeY) activeIdx = i;
    }
    if (activeIdx !== lastActiveIdx) {
      lastActiveIdx = activeIdx;
      if (railNum) railNum.textContent = `0${activeIdx + 1}`;
      railDots.forEach((a, i) => a.classList.toggle("is-active", i === activeIdx));
    }

    let keepGoing = Math.abs(targetGlobal - curGlobalP) > 0.001;

    if (isPinActive()) {
      if (archTrack) {
        const tp = prog(y, metrics.archTop, metrics.archTravel);
        curArchP = curArchP < 0 ? tp : curArchP + (tp - curArchP) * 0.18;
        if (Math.abs(tp - curArchP) > 0.0008) keepGoing = true;
        if (archRail) archRail.style.setProperty("--arch-p", curArchP.toFixed(4));
        if (archBar) archBar.style.setProperty("--pin-p", curArchP.toFixed(3));
        if (archInner) {
          archInner.style.setProperty("--stage-rx", `${((0.5 - curArchP) * 2.4).toFixed(2)}deg`);
          archInner.style.setProperty("--stage-ry", `${((curArchP - 0.5) * 3.8).toFixed(2)}deg`);
        }

        const litProg = Math.min(1, curArchP * 2.2 + 0.18);
        if (cachedLitWords.length && Math.abs(litProg - lastLitProg) > 0.005) {
          lastLitProg = litProg;
          const n = cachedLitWords.length;
          for (let i = 0; i < n; i++) {
            const lit = Math.max(0.18, Math.min(1, (litProg - i / n) * 6 + 0.18));
            cachedLitWords[i].style.opacity = lit.toFixed(2);
          }
        }
        const idx = curArchP < 0.33 ? 0 : curArchP < 0.67 ? 1 : 2;
        if (idx !== lastArchIdx) {
          lastArchIdx = idx;
          selectTabIndex(".cd-ws-tab", idx);
        }
      }

      if (modelsTrack) {
        const tp = prog(y, metrics.modelsTop, metrics.modelsTravel);
        curModelsP = curModelsP < 0 ? tp : curModelsP + (tp - curModelsP) * 0.18;
        if (Math.abs(tp - curModelsP) > 0.0008) keepGoing = true;
        modelsTrack.style.setProperty("--models-p", curModelsP.toFixed(4));
        modelsTrack.style.setProperty("--models-arc", Math.sin(curModelsP * Math.PI).toFixed(4));
      }

      if (statusTrack && statusPanels.length === 3) {
        const tp = prog(y, metrics.statusTop, metrics.statusTravel);
        curStatusP = curStatusP < 0 ? tp : curStatusP + (tp - curStatusP) * 0.18;
        if (Math.abs(tp - curStatusP) > 0.0008) keepGoing = true;
        for (let i = 0; i < 3; i++) {
          const panel = statusPanels[i];
          panel.hidden = false;
          const dist = (curStatusP - i / 2) * 2.4;
          const op = Math.max(0, 1 - Math.abs(dist) * 1.45);
          panel.style.opacity = op.toFixed(3);
          panel.style.transform = `translate3d(0, ${(-dist * 28).toFixed(1)}px, 0)`;
          panel.classList.toggle("is-live", op > 0.45);
        }
        const idx = curStatusP < 0.34 ? 0 : curStatusP < 0.68 ? 1 : 2;
        if (idx !== lastStatusIdx) {
          lastStatusIdx = idx;
          selectTabIndex(".cd-track-btn", idx);
        }
      }
    }

    if (keepGoing) {
      rafPending = true;
      requestAnimationFrame(tick);
    }
  };

  const schedule = () => {
    if (!rafPending) {
      rafPending = true;
      requestAnimationFrame(tick);
    }
  };
  // Drive smooth Lenis-physics scroll in lockstep with visual choreography (zero lag!)
  smoothScroll = createLenisStyleScroll(() => schedule());
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule, { passive: true });
  schedule();
}

function initCardSpecularTilt() {
  const fine = window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!fine || reduce) return;
  document.querySelectorAll(".cd-ws-card, .cd-model-card, .cd-hero-telemetry").forEach((card) => {
    card.addEventListener("pointermove", (e) => {
      const r = card.getBoundingClientRect();
      const x = ((e.clientX - r.left) / Math.max(r.width, 1)) * 100;
      const y = ((e.clientY - r.top) / Math.max(r.height, 1)) * 100;
      card.style.setProperty("--mx", `${x.toFixed(1)}%`);
      card.style.setProperty("--my", `${y.toFixed(1)}%`);
    });
  });
}

// Boot page interactions
initPreloader();
initTypewriter();
wireTabGroup(".cd-price-tab");
wireTabGroup(".cd-code-tab");
initCalculator();
initCodeAndCopy();
initFaq();
initHomeStatus();
initScrollChoreography();
initCardSpecularTilt();

document.addEventListener("cd:pricing", (ev) => {
  if (ev?.detail?.pricing) ingestPricing(ev.detail.pricing);
});
// Direct fallback when brand.js is absent (e.g. local preview) or pricing-boot finishes later
fetchPricingFallback();
