/**
 * CacheDeep /status/ — history + probe UI with 简/繁/EN via shared i18n.
 */
import { t, getLang, onLangChange } from "./i18n.js?v=live-20261231";

const KIMI_MODEL = "kimi-k3.2-flash";

const overallBanner = document.getElementById("overallBanner");
const overallTitle = document.getElementById("overallTitle");
const overallLead = document.getElementById("overallLead");
const rangeLabel = document.getElementById("rangeLabel");
const modelCheck = document.getElementById("modelCheck");
const uptimePct = document.getElementById("uptimePct");
const uptimeBar = document.getElementById("uptimeBar");
const emptyNote = document.getElementById("emptyNote");
const checkBtn = document.getElementById("checkBtn");
const checkNote = document.getElementById("checkNote");
const liveMs = document.getElementById("liveMs");
const interval10 = document.getElementById("interval10");
const interval60 = document.getElementById("interval60");
const INTERVAL_KEY = "cachedeep-status-interval";
const kimiCheck = document.getElementById("kimiCheck");
const kimiMeta = document.getElementById("kimiMeta");
const kimiUptimePct = document.getElementById("kimiUptimePct");
const kimiUptimeBar = document.getElementById("kimiUptimeBar");
const kimiEmptyNote = document.getElementById("kimiEmptyNote");

if (!overallBanner || !uptimeBar || !checkBtn) {
  /* page shell missing */
} else {
  let lastHistory = null;
  let lastSample = null;
  let lastProbeNoteKey = null;
  let historyLeadMode = "default"; // default | empty | fail
  let kimiState = "none";

  function stateLabel(state) {
    const map = {
      ok: "status.legend.ok",
      degraded: "status.legend.degraded",
      down: "status.legend.down",
      none: "status.legend.none",
    };
    return t(map[state] || "status.legend.none");
  }

  function setOverall(state) {
    const key = ["ok", "degraded", "down", "none"].includes(state) ? state : "none";
    overallBanner.dataset.overall = key;
    // Overlay reapplies data-i18n after a language switch; keep the live text.
    overallTitle.removeAttribute("data-i18n");
    overallLead.removeAttribute("data-i18n");
    overallTitle.textContent = t(`status.overall.${key}.title`);
    if (historyLeadMode === "empty" && key === "none") {
      overallLead.textContent = t("status.history.empty.lead");
    } else if (historyLeadMode === "fail" && key === "none") {
      overallLead.textContent = t("status.history.fail.lead");
    } else {
      overallLead.textContent = t(`status.overall.${key}.lead`);
    }
    modelCheck.dataset.state = key;
    if (key === "ok" && (kimiState === "down" || kimiState === "degraded")) {
      overallBanner.dataset.overall = "degraded";
      overallTitle.textContent = t("status.partial.title");
      overallLead.textContent = t("status.partial.lead", {
        model: KIMI_MODEL,
        state: stateLabel(kimiState),
      });
    }
  }

  function applyKimi(history) {
    if (!kimiCheck) return;
    const kimi = (Array.isArray(history.models) ? history.models : []).find(
      (m) => m?.model === KIMI_MODEL
    );
    const state = kimi?.overall;
    kimiState = ["ok", "degraded", "down"].includes(state) ? state : "none";
    kimiCheck.dataset.state = kimiState;
    const ms = kimi?.latest?.ms;
    kimiMeta.textContent =
      kimiState === "none"
        ? t("status.meta.model")
        : `${t("status.meta.model")} · ${stateLabel(kimiState)}${ms != null ? ` · ${ms} ms` : ""}`;
    const has = Boolean(kimi?.has_history);
    if (has) renderBar(kimi.segments, kimiUptimeBar);
    else kimiUptimeBar.innerHTML = "";
    kimiUptimeBar.hidden = !has;
    kimiEmptyNote.hidden = has;
    kimiEmptyNote.textContent = t("status.empty");
    kimiUptimePct.textContent =
      has && kimi.uptime_pct != null ? Number(kimi.uptime_pct).toFixed(2) + "%" : "—";
  }

  function formatRange(range, days) {
    if (range && range.start && range.end) {
      return t("status.range.fmt", { days, start: range.start, end: range.end });
    }
    return t("status.range.days", { days: days || 90 });
  }

  function renderBar(segments, bar = uptimeBar) {
    bar.innerHTML = "";
    bar.setAttribute("aria-label", t("status.bar.aria"));
    const list = Array.isArray(segments) ? segments : [];
    for (const seg of list) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cd-status_seg";
      const state = seg.state || "none";
      btn.dataset.state = state;
      const label =
        (seg.date || "") +
        " · " +
        stateLabel(state) +
        (seg.last_ms != null ? " · " + seg.last_ms + "ms" : "");
      btn.title = label;
      btn.setAttribute("aria-label", label);
      li.appendChild(btn);
      bar.appendChild(li);
    }
  }

  function applyHistory(history) {
    if (!history) return;
    lastHistory = history;
    const days = history.days || 90;
    rangeLabel.removeAttribute("data-i18n");
    rangeLabel.textContent = formatRange(history.range, days);
    const has = Boolean(history.has_history);
    if (has) {
      renderBar(history.segments);
      uptimeBar.hidden = false;
    } else {
      uptimeBar.innerHTML = "";
      uptimeBar.hidden = true;
    }
    emptyNote.hidden = has;
    emptyNote.textContent = t("status.empty");
    if (history.uptime_pct != null && history.has_history) {
      uptimePct.textContent = Number(history.uptime_pct).toFixed(2) + "%";
    } else {
      uptimePct.textContent = "—";
    }
    historyLeadMode = history.has_history ? "default" : "empty";
    applyKimi(history);
    setOverall(history.overall || "none");
    applyLatest(history);
  }

  function paintStatic() {
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (!key) return;
      const mode = el.getAttribute("data-i18n-mode") || "text";
      const val = t(key);
      if (mode === "html") el.innerHTML = val;
      else el.textContent = val;
    });
    // Legend items without data-i18n children
    document.querySelectorAll(".cd-status_bar-legend li").forEach((li) => {
      const sw = li.querySelector(".cd-status_swatch");
      const st = sw?.getAttribute("data-state");
      if (!st) return;
      const label = stateLabel(st);
      // keep swatch, replace text node
      li.innerHTML = "";
      if (sw) li.appendChild(sw);
      li.appendChild(document.createTextNode(label));
    });
  }

  let chosenInterval = null;
  function selectedInterval() {
    if (chosenInterval === 10 || chosenInterval === 60) return chosenInterval;
    try {
      const saved = Number(localStorage.getItem(INTERVAL_KEY));
      return saved === 60 ? 60 : 10;
    } catch {
      return 10;
    }
  }

  function paintInterval() {
    const n = selectedInterval();
    if (interval10) interval10.setAttribute("aria-pressed", String(n === 10));
    if (interval60) interval60.setAttribute("aria-pressed", String(n === 60));
    if (interval10) interval10.classList.toggle("od-btn-primary", n === 10);
    if (interval60) interval60.classList.toggle("od-btn-primary", n === 60);
    interval10?.parentElement?.setAttribute("aria-label", t("status.interval.group"));
  }

  function lastRealText(sample) {
    if (!sample) return t("status.live.idle");
    const lang = getLang();
    const locale = lang === "en" ? "en-HK" : lang === "zh-Hans" ? "zh-CN" : "zh-HK";
    const when = sample.at ? new Date(sample.at).toLocaleString(locale, { hour12: false, timeZone: "Asia/Hong_Kong" }) : "";
    const kind = sample.completion_ok === true ? t("status.live.kind.real") : sample.completion_ok === false ? t("status.live.kind.incomplete") : t("status.live.kind.probe");
    const ms = sample.ms != null ? `${sample.ms} ms` : "—";
    return t("status.live.last", { kind, when, ms, state: stateLabel(sample.state || "down") });
  }

  function paintLiveSample() {
    if (lastProbeNoteKey) {
      checkNote.textContent = t(lastProbeNoteKey);
    } else {
      checkNote.textContent = t("status.note");
    }
    liveMs.textContent = lastSample ? lastRealText(lastSample) : t("status.live.idle");
  }

  function applyLatest(history) {
    if (history?.latest) lastSample = history.latest;
    paintLiveSample();
  }

  async function fetchHistory() {
    const res = await fetch("/api/status-history?days=90", {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }

  let kimiFollowUp = null;
  let probeSeq = 0;
  function cancelKimiFollowUp() {
    probeSeq += 1;
    clearTimeout(kimiFollowUp);
  }
  function followKimiProbe(history, seq, tries = 0) {
    if (!history?.kimi_pending || tries >= 10) return;
    kimiFollowUp = setTimeout(async () => {
      try {
        const next = await fetchHistory();
        if (seq !== probeSeq) return;
        applyHistory(next);
        const state = lastSample.state || "down";
        setOverall(state);
        if (state === "ok") {
          lastProbeNoteKey = kimiAffected() ? "status.probe.partial" : "status.probe.ok";
          checkNote.textContent = t(lastProbeNoteKey);
        }
        followKimiProbe(next, seq, tries + 1);
      } catch {
        /* the next scheduled check refreshes it */
      }
    }, 4000);
  }

  function kimiAffected() {
    return kimiState === "down" || kimiState === "degraded";
  }

  let probing = false;
  async function runProbe() {
    if (probing) return;
    probing = true;
    const before = overallBanner.dataset.overall;
    cancelKimiFollowUp();
    const seq = probeSeq;
    checkBtn.disabled = true;
    checkNote.removeAttribute("data-i18n");
    liveMs.removeAttribute("data-i18n");
    checkNote.textContent = t("status.probing");
    liveMs.textContent = t("status.live.checking");
    // Longer than the server's worst-case probe (about 46s).
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 60000);
    try {
      const res = await fetch("/api/status-history/probe", {
        method: "POST",
        cache: "no-store",
        credentials: "same-origin",
        signal: controller.signal,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) throw new Error("HTTP " + res.status);
      if (json.history) {
        historyLeadMode = "default";
        applyHistory(json.history);
      }
      const sample = json.sample || {};
      lastSample = sample;
      const ms = sample.ms != null ? sample.ms : null;
      const state = sample.state || "down";
      setOverall(state);
      liveMs.textContent = lastRealText({ ...sample, at: sample.at || new Date().toISOString() });
      lastProbeNoteKey =
        state === "ok"
          ? kimiAffected()
            ? "status.probe.partial"
            : "status.probe.ok"
          : state === "degraded"
            ? "status.probe.degraded"
            : "status.probe.down";
      checkNote.textContent = t(lastProbeNoteKey);
      followKimiProbe(json.history, seq);
    } catch {
      historyLeadMode = "default";
      try {
        const history = await fetchHistory();
        applyHistory(history);
        if (history?.latest) lastSample = history.latest;
      } catch {
        setOverall(before || "none");
      }
      liveMs.textContent = t("status.live.fail");
      if (lastSample) paintLiveSample();
      lastProbeNoteKey = "status.probe.fail";
      checkNote.textContent = t(lastProbeNoteKey);
    } finally {
      clearTimeout(deadline);
      probing = false;
      checkBtn.disabled = false;
    }
  }

  function repaint() {
    paintStatic();
    paintInterval();
    if (lastHistory) applyHistory(lastHistory);
    else setOverall(overallBanner.dataset.overall || "none");
    paintLiveSample();
  }

  let refreshTimer = null;
  function armRefresh() {
    clearInterval(refreshTimer);
    const ms = selectedInterval() * 60 * 1000;
    refreshTimer = setInterval(() => {
      if (document.hidden) return;
      runProbe();
    }, ms);
  }
  function chooseInterval(minutes) {
    chosenInterval = minutes === 60 ? 60 : 10;
    try {
      localStorage.setItem(INTERVAL_KEY, String(chosenInterval));
    } catch {
      /* private mode can block storage; the choice still applies for this visit */
    }
    paintInterval();
    armRefresh();
  }

  checkBtn.addEventListener("click", () => runProbe());
  interval10?.addEventListener("click", () => chooseInterval(10));
  interval60?.addEventListener("click", () => chooseInterval(60));
  paintInterval();
  armRefresh();
  onLangChange(() => repaint());

  // Initial paint for current lang (overlay may applyDict in parallel)
  paintStatic();
  overallTitle.textContent = t("status.loading.title");
  overallLead.textContent = t("status.loading.lead");
  void getLang();

  fetchHistory()
    .then((history) => {
      applyHistory(history);
      if (!history.has_history) {
        historyLeadMode = "empty";
        overallLead.textContent = t("status.history.empty.lead");
      }
    })
    .catch(() => {
      historyLeadMode = "fail";
      setOverall("none");
      overallTitle.textContent = t("status.overall.none.title");
      overallLead.textContent = t("status.history.fail.lead");
    });
}
