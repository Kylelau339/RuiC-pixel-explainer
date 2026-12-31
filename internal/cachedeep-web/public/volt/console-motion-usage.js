/**
 * Motion for CacheDeep console overview, quick start, API keys, and usage board.
 * Does not own shell chrome. Honors prefers-reduced-motion.
 */

const PANELS = ["dash", "quick", "tokens", "usage"];
const CARD_SEL = [
  ".cd-c-kpi",
  ".cd-v7-chart-card",
  ".cd-proof-card",
  ".cd-c-card",
  ".cd-onb-card",
  ".cd-keys_composer",
  ".cd-keys_empty",
  ".cd-usg-filters",
  ".cd-usg-tabs",
  ".cd-usg-chart",
  ".cd-table-wrap",
  ".cd-heatmap",
].join(",");

const reduceMq = window.matchMedia("(prefers-reduced-motion: reduce)");

function reduceMotion() {
  return Boolean(reduceMq.matches);
}

function replayClass(el, className) {
  if (!el) return;
  el.classList.remove(className);
  void el.offsetWidth;
  el.classList.add(className);
}

function clearMotion(el, className, ms) {
  if (!el) return;
  window.setTimeout(() => el.classList.remove(className), ms);
}

function panelEl(name) {
  return document.querySelector(`[data-console-panel="${name}"]`);
}

function markCards(panel) {
  const cards = [...panel.querySelectorAll(CARD_SEL)].filter((el) => !el.closest("[hidden]"));
  cards.forEach((el, i) => {
    el.style.setProperty("--cd-mu-i", String(Math.min(i, 8)));
    replayClass(el, "cd-mu-card-in");
    clearMotion(el, "cd-mu-card-in", 520);
  });
}

function animateHeatmap() {
  const fig = document.getElementById("contribHeatmapFig");
  const mount = document.getElementById("contribHeatmap");
  if (!fig || !mount) return;
  mount.querySelectorAll(".cd-heatmap_cell[data-day-i]").forEach((cell) => {
    const i = Number(cell.getAttribute("data-day-i")) || 0;
    cell.style.setProperty("--cd-mu-heat-i", String(Math.min(i, 40)));
  });
  replayClass(fig, "cd-mu-heat-in");
  clearMotion(fig, "cd-mu-heat-in", 620);
}

function animateUsageChart() {
  document.querySelectorAll('[data-console-panel="usage"] .cd-usg-chart').forEach((chart) => {
    replayClass(chart, "cd-mu-chart-in");
    clearMotion(chart, "cd-mu-chart-in", 560);
  });
}

function animateUsageTables() {
  document.querySelectorAll('[data-console-panel="usage"] .cd-table-wrap, [data-console-panel="usage"] .cd-empty').forEach((el) => {
    replayClass(el, "cd-mu-table-in");
    clearMotion(el, "cd-mu-table-in", 280);
  });
}

let keyStaggerLock = false;

function animateKeyRows() {
  const list = document.getElementById("keyList");
  if (!list || list.hidden || keyStaggerLock) return;
  keyStaggerLock = true;
  replayClass(list, "cd-mu-stagger");
  window.setTimeout(() => {
    list.classList.remove("cd-mu-stagger");
    keyStaggerLock = false;
  }, 700);
}

function enterPanel(panel) {
  if (!panel || panel.hidden) return;
  const name = panel.getAttribute("data-console-panel");
  if (!PANELS.includes(name)) return;
  if (reduceMotion()) {
    panel.classList.remove("cd-mu-panel-in");
    return;
  }
  replayClass(panel, "cd-mu-panel-in");
  clearMotion(panel, "cd-mu-panel-in", 360);
  markCards(panel);
  if (name === "tokens") animateKeyRows();
  if (name === "usage") {
    animateHeatmap();
    animateUsageChart();
  }
}

function visibleInner(selector) {
  return [...document.querySelectorAll(selector)].find((el) => !el.hidden) || null;
}

function onInnerTab() {
  if (reduceMotion()) return;
  const chart = visibleInner("#chartSpendFig, #chartCallsFig");
  if (chart) {
    replayClass(chart, "cd-mu-swap-in");
    clearMotion(chart, "cd-mu-swap-in", 260);
  }
  const snippet = visibleInner("[data-quick-snippet-panel]");
  if (snippet) {
    replayClass(snippet, "cd-mu-swap-in");
    clearMotion(snippet, "cd-mu-swap-in", 260);
  }
}

let usageUserPaint = false;
let usageSeenPaint = false;
let usagePaintTimer = 0;

function markUsageUserPaint() {
  usageUserPaint = true;
  window.clearTimeout(usagePaintTimer);
  usagePaintTimer = window.setTimeout(() => {
    usageUserPaint = false;
  }, 2500);
}

function onUsagePaint() {
  if (reduceMotion()) return;
  if (!usageUserPaint && usageSeenPaint) return;
  usageSeenPaint = true;
  usageUserPaint = false;
  animateUsageChart();
  animateUsageTables();
  const tabs = document.querySelector('[data-console-panel="usage"] .cd-usg-tabs');
  if (tabs) {
    replayClass(tabs, "cd-mu-swap-in");
    clearMotion(tabs, "cd-mu-swap-in", 240);
  }
}

function wireThemeLock() {
  const root = document.documentElement;
  let last = root.getAttribute("data-cd-theme");
  const obs = new MutationObserver(() => {
    const next = root.getAttribute("data-cd-theme");
    if (next === last) return;
    last = next;
    root.classList.add("cd-mu-theme-lock");
    requestAnimationFrame(() => {
      requestAnimationFrame(() => root.classList.remove("cd-mu-theme-lock"));
    });
  });
  obs.observe(root, { attributes: true, attributeFilter: ["data-cd-theme"] });
}

function boot() {
  const panels = PANELS.map(panelEl).filter(Boolean);
  const hiddenState = new WeakMap();
  panels.forEach((panel) => hiddenState.set(panel, panel.hidden));

  const panelObs = new MutationObserver((records) => {
    for (const rec of records) {
      const panel = rec.target;
      if (!(panel instanceof HTMLElement)) continue;
      const wasHidden = hiddenState.get(panel);
      const nowHidden = panel.hidden;
      hiddenState.set(panel, nowHidden);
      if (wasHidden && !nowHidden) enterPanel(panel);
    }
  });
  panels.forEach((panel) => panelObs.observe(panel, { attributes: true, attributeFilter: ["hidden"] }));

  const appView = document.getElementById("appView");
  if (appView) {
    const appObs = new MutationObserver(() => {
      if (appView.hidden) return;
      const open = panels.find((p) => !p.hidden);
      if (open) enterPanel(open);
    });
    appObs.observe(appView, { attributes: true, attributeFilter: ["hidden"] });
    if (!appView.hidden) {
      const open = panels.find((p) => !p.hidden);
      if (open) enterPanel(open);
    }
  }

  document.addEventListener(
    "click",
    (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      if (t.closest('[data-console-panel="usage"] .cd-usg-tabs button, [data-console-panel="usage"] .cd-seg button, [data-console-panel="usage"] .cd-c-btn')) {
        markUsageUserPaint();
      }
    },
    true
  );

  document.addEventListener("click", (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (t.closest("[data-dash-chart-tab], [data-quick-snippet-tab]")) {
      requestAnimationFrame(() => onInnerTab());
    }
    if (t.closest('[data-console-panel="tokens"] [data-limit-mode]')) {
      const field = t.closest(".cd-limit-field");
      field?.classList.toggle("is-unlimited", t.getAttribute("data-mode") === "unlimited");
    }
  });

  document.addEventListener(
    "change",
    (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      if (t.closest('[data-console-panel="usage"] .cd-usg-filters')) markUsageUserPaint();
    },
    true
  );

  const usageMount = document.getElementById("usageWorkbenchMount");
  if (usageMount) {
    let usagePaintQueued = false;
    const usageObs = new MutationObserver(() => {
      if (usagePaintQueued) return;
      usagePaintQueued = true;
      requestAnimationFrame(() => {
        usagePaintQueued = false;
        onUsagePaint();
      });
    });
    usageObs.observe(usageMount, { childList: true, subtree: true });
  }

  const keyList = document.getElementById("keyList");
  if (keyList) {
    const keyObs = new MutationObserver(() => {
      const tokens = panelEl("tokens");
      if (tokens && !tokens.hidden && keyList.classList.contains("is-enter") && !reduceMotion()) {
        animateKeyRows();
      }
    });
    keyObs.observe(keyList, { childList: true });
  }

  reduceMq.addEventListener?.("change", () => {
    if (!reduceMotion()) return;
    document.querySelectorAll(".cd-mu-panel-in, .cd-mu-card-in, .cd-mu-swap-in, .cd-mu-table-in, .cd-mu-heat-in, .cd-mu-chart-in, .cd-mu-stagger").forEach((el) => {
      el.classList.remove("cd-mu-panel-in", "cd-mu-card-in", "cd-mu-swap-in", "cd-mu-table-in", "cd-mu-heat-in", "cd-mu-chart-in", "cd-mu-stagger");
    });
  });

  wireThemeLock();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
