/**
 * CacheDeep Admin client — live users/finance/redeem/invite via sidecar;
 * campaigns/notify/vault remain stub until wired.
 */
import { loadPublicPricing, applyPricingToDom, headlineFor } from "./pricing-feed.js?v=api103-01";
import {
  DEEP_PACKS,
  OPCPAY_FEE_RATE,
  STRIPE_FEE_RATE,
  STRIPE_CUSTOMER_MARKUP,
  buildOrder,
  USD_PER_DEEP,
} from "./finance-constants.js?v=stripe-golive-01";
import {
  fetchSiteConfig,
  renderPromoCopy,
  applyPromoPricing,
} from "./site-announce.js";
import {
  payAdminFetch,
  formatDeepShort,
  roleLabel,
  loadAdminSession,
  adminSessionHeaders,
} from "./admin-live.js?v=api150";
import {
  loadApiSession,
  bootSessionRefresh,
  ensureAccessToken,
  refreshAccessToken,
  scheduleProactiveRefresh,
} from "./console-api.js?v=api166";

const ADMIN_ROLE_MIN = 10;

function loadConsoleSession() {
  return loadApiSession();
}

/**
 * One gate/self check with current Bearer. Used by assertAdminAccess + 401 retry.
 * @param {{ accessToken: string, userId: number }} session
 * @returns {Promise<{ ok: boolean, error?: string, message?: string, role?: number, id?: number, username?: string, isRoot?: boolean, _unauthorized?: boolean }>}
 */
async function checkAdminWithSession(session) {
  try {
    const res = await fetch("/api/admin-gate/check", {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${session.accessToken}`,
        "New-Api-User": String(session.userId),
      },
      credentials: "include",
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) return data;
    if (res.status === 403) {
      return {
        ok: false,
        error: "admin_only",
        message: `此帳號 role=${data.role ?? "?"} 不是管理員（需 ≥ ${ADMIN_ROLE_MIN}）。`,
        role: data.role,
      };
    }
    if (res.status === 401 || data?.error === "unauthorized") {
      return { ok: false, error: "unauthorized", message: "登入已失效，請重新登入。", _unauthorized: true };
    }
    // Sidecar missing / other → fall back to New API self
  } catch {
    /* fall through */
  }
  try {
    const root =
      location.hostname === "cachedeep.com" || location.hostname === "www.cachedeep.com"
        ? ""
        : "https://api.cachedeep.com";
    const res = await fetch(`${root}/api/user/self`, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${session.accessToken}`,
        "New-Api-User": String(session.userId),
      },
      credentials: "include",
    });
    const data = await res.json().catch(() => ({}));
    const self = data.data || data;
    const role = Number(self.role);
    if (!res.ok || data.success === false) {
      return {
        ok: false,
        error: "unauthorized",
        message: "登入已失效，請重新登入。",
        _unauthorized: res.status === 401 || data?.code === "AUTH_TOKEN_EXPIRED" || data?.message_key === "AUTH_TOKEN_EXPIRED",
      };
    }
    if (!(role >= ADMIN_ROLE_MIN)) {
      return {
        ok: false,
        error: "admin_only",
        message: `此帳號 role=${role} 不是管理員（需 ≥ ${ADMIN_ROLE_MIN}）。`,
        role,
      };
    }
    return {
      ok: true,
      id: self.id,
      username: self.username,
      role,
      isRoot: role >= 100,
    };
  } catch (e) {
    return { ok: false, error: "network", message: e.message || "無法驗證管理員身分。" };
  }
}

/**
 * Server-side admin check (New API role >= 10). Falls back to client self role.
 * Refreshes 15m JWT on boot / before expiry / on 401 — clears only after refresh fails.
 */
async function assertAdminAccess() {
  let session = loadConsoleSession();
  if (!session) {
    return { ok: false, error: "login_required", message: "尚未登入。請先在控制台以 admin／root 帳號登入。" };
  }
  try {
    session = (await ensureAccessToken()) || session;
  } catch {
    /* access may still be valid; check proceeds */
  }
  session = loadConsoleSession() || session;
  let result = await checkAdminWithSession(session);
  if (result._unauthorized && loadConsoleSession()) {
    try {
      session = await refreshAccessToken();
      result = await checkAdminWithSession(session);
    } catch {
      /* refresh failed — surface unauthorized; localStorage cleared by bootSessionRefresh only when expired */
    }
  }
  if (result.ok) scheduleProactiveRefresh();
  return result;
}

function showAdminGate(msg) {
  const gate = document.getElementById("adminGate");
  const shell = document.getElementById("adminShell");
  if (shell) shell.hidden = true;
  if (gate) {
    gate.hidden = false;
    const el = document.getElementById("adminGateMsg");
    if (el && msg) el.textContent = msg;
  }
}

function showAdminApp() {
  const gate = document.getElementById("adminGate");
  const shell = document.getElementById("adminShell");
  if (gate) gate.hidden = true;
  if (shell) shell.hidden = false;
}

/** Never default to localhost on public hosts — triggers Chrome Apps-on-device / LNA. */
function isLoopbackOrPrivateHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  if (!h || h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "0.0.0.0") {
    return true;
  }
  if (h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  return false;
}

function resolveAdminBff() {
  const explicit =
    (typeof window !== "undefined" && String(window.CD_ADMIN_BFF || "").trim()) || "";
  let pageHost = "";
  try {
    pageHost = location.hostname;
  } catch {
    pageHost = "";
  }
  const pageIsLocal = isLoopbackOrPrivateHost(pageHost);
  if (explicit) {
    try {
      const u = new URL(explicit, pageIsLocal ? "http://localhost" : "https://cachedeep.com");
      if (!pageIsLocal && isLoopbackOrPrivateHost(u.hostname)) return "";
      return explicit.replace(/\/$/, "");
    } catch {
      return "";
    }
  }
  if (pageIsLocal) return "http://localhost:8787";
  return "";
}

const BFF = resolveAdminBff();

const SITE_CONFIG_URL = "/api/site-config";
const PRICING_API_URL = "/api/pricing";
const SITE_ADMIN_TOKEN_KEY = "cd_site_admin_token";

const FINANCE_STORAGE_KEY = "cd_admin_finance_orders_v1";

const financeState = {
  railFilter: "all",
  orders: [],
  selectedId: null,
  userQuery: "",
};

const usersState = {
  page: 1,
  pageSize: 20,
  total: 0,
  keyword: "",
  status: "",
  items: [],
  selectedId: null,
  selected: null,
  orders: [],
  usageRange: "7d",
  usage: null,
  usageLoading: false,
  /** Bumps on every load so in-flight responses can be ignored (like usageBoardState.seq). */
  usageSeq: 0,
};

const usageBoardState = {
  range: "24h",
  username: "",
  page: 1,
  pageSize: 100,
  total: 0,
  rows: [],
  loading: false,
  error: null,
  /** Bumps on every load so in-flight responses can be ignored. */
  seq: 0,
};

const redeemState = {
  items: [],
};

const promoState = {
  items: [],
};

const mockState = {
  campaigns: [
    {
      id: "camp_open",
      name: "開業活動",
      template: "grand-opening",
      badge_label: "開業碼",
      status: "draft",
      starts_at: "2026-11-20T00:00:00Z",
      ends_at: "2026-12-05T00:00:00Z",
      promo_group_ratio: 0.45,
      message: "開業兌換碼期間 promo 分組約 0.45×。",
    },
  ],
  templates: [
    {
      id: "holiday",
      label: "假日檔",
      defaults: {
        badge_label: "假日優惠",
        message: "假日活動期間適用 promo 分組。",
        promo_group_ratio: 0.45,
      },
    },
    {
      id: "grand-opening",
      label: "開業檔",
      defaults: {
        badge_label: "開業碼",
        message: "開業兌換碼上線。",
        promo_group_ratio: 0.45,
      },
    },
  ],
  redemptions: [
    {
      id: "rc_1",
      code: "OPEN-DEMO-01",
      quota_usd: 5,
      status: "unused",
      used_by: null,
      used_at: null,
      created_at: "2026-11-14T08:00:00Z",
      note: "mock",
    },
    {
      id: "rc_2",
      code: "OPEN-USED-02",
      quota_usd: 10,
      status: "used",
      used_by: "demo@cachedeep.dev",
      used_at: "2026-11-14T10:00:00Z",
      created_at: "2026-11-13T08:00:00Z",
      note: "mock",
    },
  ],
  vault: [
    {
      slot: "primary",
      label: "Text Flash (self-host)",
      status: "ready",
      key_masked: "sk-••••••a1f2",
      has_password: true,
      last_health: "ok",
      failover_priority: 1,
      updated_at: "2026-11-14T00:00:00Z",
      rotated_at: "2026-11-10T00:00:00Z",
    },
    {
      slot: "backup",
      label: "Backup Flash",
      status: "ready",
      key_masked: "sk-••••••b9c0",
      has_password: false,
      last_health: "unknown",
      failover_priority: 2,
      updated_at: "2026-11-14T00:00:00Z",
      rotated_at: null,
    },
    {
      slot: "vision",
      label: "Vision Flash",
      status: "empty",
      key_masked: "—",
      has_password: false,
      last_health: "unknown",
      failover_priority: 1,
      updated_at: "2026-11-14T00:00:00Z",
      rotated_at: null,
    },
  ],
  inboxPreview: [],
};

async function bff(path, opts = {}) {
  const res = await fetch(`${BFF}${path}`, {
    ...opts,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(opts.headers || {}),
    },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `BFF ${res.status}`);
  }
  if (res.status === 204) return null;
  return res.json();
}

function $(sel, root = document) {
  return root.querySelector(sel);
}

function $all(sel, root = document) {
  return [...root.querySelectorAll(sel)];
}

function money(n, d = 2) {
  return `$${Number(n).toFixed(d)}`;
}

function moneyCny(n, d = 2) {
  return `¥${Number(n).toFixed(d)}`;
}

function moneyHkd(n, d = 2) {
  return `HK$${Number(n).toFixed(d)}`;
}

function formatAmount(n, currency) {
  if (currency === "HKD") return moneyHkd(n);
  if (currency === "USD") return money(n);
  return moneyCny(n);
}

function dayKey(iso) {
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function isMonthToDate(iso, now = new Date()) {
  const d = new Date(iso);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
}

function loadFinanceOrders() {
  financeState.orders = [];
}

/**
 * Load live finance orders only (no mock seed / no localStorage merge).
 * Source: GET /api/pay/admin/orders (enriched with user + parties)
 */
async function mergeLiveOpcPayOrders() {
  try {
    // Always load the full feed; client-side filter keeps clear/edit correct.
    const data = await payAdminFetch("/admin/orders");
    const live = Array.isArray(data?.orders) ? data.orders : [];
    financeState.orders = live.filter((o) => o.product !== "pass");
    try {
      localStorage.removeItem(FINANCE_STORAGE_KEY);
    } catch {
      /* ignore */
    }
    const note = document.querySelector(".cd-finance_locknote");
    if (note) {
      const q = String(financeState.userQuery || "").trim();
      const shown = q
        ? financeState.orders.filter((o) => orderMatchesClientQuery(o, q)).length
        : financeState.orders.length;
      note.textContent = `OPCPay 1% CNY · Stripe HKD = deep×0.1×${STRIPE_CUSTOMER_MARKUP}×7.8 · Stripe cost ${(STRIPE_FEE_RATE * 100).toFixed(1)}% of HKD · 1 Deep = $0.1 · live ${financeState.orders.length} order(s)${q ? ` · 顯示 ${shown}（搜尋「${q}」）` : ""}`;
    }
  } catch (e) {
    const note = document.querySelector(".cd-finance_locknote");
    if (note) {
      note.textContent = `Finance live load failed: ${e.message || e}`;
    }
  }
}

function persistFinanceOrders() {
  /* live-only — do not re-seed localStorage */
}

function orderUserLabel(o) {
  const u = o?.user || {};
  const username = o?.username || u.username || "";
  const email = o?.email || u.email || "";
  const id = o?.user_id || u.id || "";
  return { username, email, id };
}

function orderMatchesClientQuery(o, qRaw) {
  const q = String(qRaw || "").trim().toLowerCase();
  if (!q) return true;
  const u = orderUserLabel(o);
  const hay = [
    o.id,
    o.userId,
    u.id,
    u.username,
    u.email,
    o.relatedOrderId,
    o.parties?.label,
    o.parties?.from?.username,
    o.parties?.to?.username,
    o.inviterId,
    o.inviteeId,
    o.note,
    o.packLabel,
    o.rail,
  ]
    .filter(Boolean)
    .map((x) => String(x).toLowerCase());
  return hay.some((h) => h.includes(q));
}

function filteredOrders() {
  const f = financeState.railFilter;
  const q = financeState.userQuery;
  return financeState.orders
    .filter((o) => o.product !== "pass")
    .filter((o) => (f === "all" ? true : o.rail === f))
    .filter((o) => orderMatchesClientQuery(o, q))
    .slice()
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function paidOrders(list) {
  return list.filter((o) => o.status === "paid");
}

function isStripePresentment(currency) {
  return currency === "HKD" || currency === "USD";
}

function aggregateKpis(orders) {
  const mtd = paidOrders(orders).filter((o) => isMonthToDate(o.createdAt));
  let deep = 0;
  let usd = 0;
  let cnyGross = 0;
  let cnyFee = 0;
  let cnyNet = 0;
  let hkdGross = 0;
  let hkdFee = 0;
  let hkdNet = 0;
  mtd.forEach((o) => {
    deep += o.deep;
    usd += o.usdLedger;
    if (isStripePresentment(o.currency)) {
      hkdGross += o.gross;
      hkdFee += o.fee;
      hkdNet += o.net;
    } else {
      cnyGross += o.gross;
      cnyFee += o.fee;
      cnyNet += o.net;
    }
  });
  // Back-compat aliases used by older call sites.
  return {
    gross: cnyGross,
    fee: cnyFee + hkdFee,
    net: cnyNet + hkdNet,
    deep,
    usd,
    cnyGross,
    cnyFee,
    cnyNet,
    usdGross: hkdGross,
    hkdGross,
    hkdFee,
    hkdNet,
    count: mtd.length,
  };
}

function lastNDays(n = 14) {
  const days = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - i);
    days.push(dayKey(d.toISOString()));
  }
  return days;
}

/**
 * Daily series in one presentment currency (never mix CNY + HKD into one number).
 * @param {object[]} orders
 * @param {"CNY"|"HKD"} currency
 */
function seriesByDay(orders, currency = "CNY") {
  const days = lastNDays(14);
  const map = Object.fromEntries(
    days.map((k) => [k, { gross: 0, fee: 0, net: 0, deep: 0 }])
  );
  paidOrders(orders).forEach((o) => {
    const k = dayKey(o.createdAt);
    if (!map[k]) return;
    const stripe = isStripePresentment(o.currency);
    if (currency === "HKD" ? !stripe : stripe) return;
    map[k].gross += o.gross;
    map[k].fee += o.fee;
    map[k].net += o.net;
    map[k].deep += o.deep;
  });
  return days.map((k) => ({
    key: k,
    label: k.slice(5),
    ...map[k],
  }));
}

function packMix(orders) {
  const mix = DEEP_PACKS.map((p) => ({
    deep: p.deep,
    label: `${p.deep}`,
    amount: 0,
    cny: p.cny,
  }));
  const byDeep = Object.fromEntries(mix.map((m) => [m.deep, m]));
  paidOrders(orders).forEach((o) => {
    if (byDeep[o.deep]) byDeep[o.deep].amount += o.deep;
  });
  return mix;
}

function financeTooltipEl() {
  return $("#financeTooltip");
}

function showFinanceTip(html, clientX, clientY) {
  const tip = financeTooltipEl();
  if (!tip) return;
  tip.innerHTML = html;
  tip.hidden = false;
  const pad = 12;
  const tw = tip.offsetWidth || 140;
  const th = tip.offsetHeight || 48;
  let x = clientX + pad;
  let y = clientY + pad;
  if (x + tw > window.innerWidth - 8) x = clientX - tw - pad;
  if (y + th > window.innerHeight - 8) y = clientY - th - pad;
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${Math.max(8, y)}px`;
}

function hideFinanceTip() {
  const tip = financeTooltipEl();
  if (tip) tip.hidden = true;
}

function renderFinanceKpis(orders) {
  const k = aggregateKpis(orders);
  const rail = financeState.railFilter;
  if (rail === "stripe") {
    $("#kpiGross").textContent = moneyHkd(k.hkdGross);
    $("#kpiGrossSub").textContent = `本月 ${k.count} 筆 paid · HKD · face×${STRIPE_CUSTOMER_MARKUP}×7.8`;
    $("#kpiFee").textContent = moneyHkd(k.hkdFee);
    $("#kpiFeeSub").textContent = `Stripe ${(STRIPE_FEE_RATE * 100).toFixed(1)}% of HKD gross`;
    $("#kpiNet").textContent = moneyHkd(k.hkdNet);
    $("#kpiNetSub").textContent = "gross − fee (HKD)";
  } else if (rail === "opcpay") {
    $("#kpiGross").textContent = moneyCny(k.cnyGross);
    $("#kpiGrossSub").textContent = `本月 ${k.count} 筆 paid · CNY · OPCPay 1%`;
    $("#kpiFee").textContent = moneyCny(k.cnyFee);
    $("#kpiFeeSub").textContent = `OPCPay ${(OPCPAY_FEE_RATE * 100).toFixed(1)}%`;
    $("#kpiNet").textContent = moneyCny(k.cnyNet);
    $("#kpiNetSub").textContent = "gross − fee (CNY)";
  } else {
    // All rails: never mix CNY+HKD into one ¥ figure — show both presentments.
    $("#kpiGross").textContent = `${moneyCny(k.cnyGross)} · ${moneyHkd(k.hkdGross)}`;
    $("#kpiGrossSub").textContent = `本月 ${k.count} 筆 paid · CNY + HKD (not summed)`;
    $("#kpiFee").textContent = `${moneyCny(k.cnyFee)} · ${moneyHkd(k.hkdFee)}`;
    $("#kpiFeeSub").textContent = `OPCPay ${(OPCPAY_FEE_RATE * 100).toFixed(1)}% · Stripe ${(STRIPE_FEE_RATE * 100).toFixed(1)}%`;
    $("#kpiNet").textContent = `${moneyCny(k.cnyNet)} · ${moneyHkd(k.hkdNet)}`;
    $("#kpiNetSub").textContent = "gross − fee per currency";
  }
  $("#kpiDeep").textContent = k.deep.toLocaleString();
  $("#kpiDeepSub").textContent = "本月入帳 Deep";
  $("#kpiUsd").textContent = money(k.usd);
}

function renderRevenueChart(series, currency = financeChartCurrency()) {
  const mount = $("#chartRevenue");
  const fig = $("#chartRevenueFig");
  if (!mount) return;
  const max = Math.max(...series.map((s) => s.gross), 0);
  if (max <= 0) {
    mount.innerHTML = `<div class="cd-finance_empty">尚無 paid 營收（${currency}）</div>`;
    $("#chartRevenueMeta").textContent = `Gross ${currency} / day`;
    return;
  }
  const w = 560;
  const h = 180;
  const padL = 42;
  const padR = 12;
  const padT = 12;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const pts = series.map((s, i) => {
    const x = padL + (series.length === 1 ? plotW / 2 : (i / (series.length - 1)) * plotW);
    const y = padT + plotH - (s.gross / max) * plotH;
    return { ...s, i, x, y };
  });
  const line = pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const area = `${line} L${pts[pts.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} L${pts[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`;
  const ticks = [0, 0.5, 1].map((t) => {
    const v = max * t;
    const y = padT + plotH - t * plotH;
    return `<line class="cd-finance_guide" x1="${padL}" x2="${w - padR}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"></line>
      <text class="cd-finance_tick" x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end">${v >= 100 ? v.toFixed(0) : v.toFixed(1)}</text>`;
  });
  const xlabels = pts
    .filter((_, i) => i % 2 === 0 || i === pts.length - 1)
    .map(
      (p) =>
        `<text class="cd-finance_xlabel" x="${p.x.toFixed(1)}" y="${h - 8}" text-anchor="middle">${p.label}</text>`
    );
  const points = pts
    .map((p) => {
      const aria = `${p.key} gross ${p.gross}`;
      return `<g class="cd-finance_point" data-day-i="${p.i}" tabindex="0" role="listitem" aria-label="${aria}">
        <circle class="cd-finance_hit" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="14"></circle>
        <circle class="cd-finance_dot" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5"></circle>
      </g>`;
    })
    .join("");
  mount.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Revenue over time">
    ${ticks.join("")}
    <path class="cd-finance_area" d="${area}"></path>
    <path class="cd-finance_path" d="${line}"></path>
    ${xlabels.join("")}
    ${points}
  </svg>`;
  const curLabel = currency;
  const allNote =
    financeState.railFilter === "all"
      ? curLabel === "HKD"
        ? " · All · Stripe HKD (no CNY volume)"
        : " · All · CNY series (Stripe HKD in KPI / Stripe rail)"
      : "";
  $("#chartRevenueMeta").textContent = `Gross ${curLabel} / day · max ${max.toFixed(1)}${allNote}`;
  mount.querySelectorAll(".cd-finance_point").forEach((el) => {
    const i = Number(el.getAttribute("data-day-i"));
    const p = pts[i];
    const activate = (ev) => {
      mount.querySelectorAll(".cd-finance_point.is-active").forEach((n) => n.classList.remove("is-active"));
      el.classList.add("is-active");
      const cx = ev.clientX ?? el.getBoundingClientRect().left;
      const cy = ev.clientY ?? el.getBoundingClientRect().top;
      showFinanceTip(
        `<strong>${p.key}</strong><span>Gross ${formatAmount(p.gross, curLabel)}</span><span>Net ${p.net.toFixed(2)} · Fee ${p.fee.toFixed(2)}</span>`,
        cx,
        cy
      );
    };
    el.addEventListener("pointerenter", activate);
    el.addEventListener("focus", activate);
    el.addEventListener("pointerleave", () => {
      el.classList.remove("is-active");
      hideFinanceTip();
    });
    el.addEventListener("blur", () => {
      el.classList.remove("is-active");
      hideFinanceTip();
    });
  });
  fig?.classList.remove("is-empty");
}

function renderCostNetChart(series, currency = financeChartCurrency()) {
  const mount = $("#chartCostNet");
  if (!mount) return;
  const max = Math.max(...series.map((s) => s.fee + s.net), 0);
  if (max <= 0) {
    mount.innerHTML = `<div class="cd-finance_empty">尚無 paid 成本/淨收（${currency}）</div>`;
    return;
  }
  const w = 560;
  const h = 180;
  const padL = 42;
  const padR = 12;
  const padT = 12;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const gap = 4;
  const barW = Math.max(6, plotW / series.length - gap);
  const ticks = [0, 0.5, 1].map((t) => {
    const v = max * t;
    const y = padT + plotH - t * plotH;
    return `<line class="cd-finance_guide" x1="${padL}" x2="${w - padR}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"></line>
      <text class="cd-finance_tick" x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end">${v >= 100 ? v.toFixed(0) : v.toFixed(1)}</text>`;
  });
  const bars = series
    .map((s, i) => {
      const x = padL + i * (plotW / series.length) + gap / 2;
      const feeH = (s.fee / max) * plotH;
      const netH = (s.net / max) * plotH;
      const feeY = padT + plotH - feeH;
      const netY = feeY - netH;
      const cx = x + barW / 2;
      return `<g class="cd-finance_bar-group" data-day-i="${i}" tabindex="0" role="listitem" aria-label="${s.key}">
        <rect class="cd-finance_bar is-fee" x="${x.toFixed(1)}" y="${feeY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(feeH, 0).toFixed(1)}"></rect>
        <rect class="cd-finance_bar is-net" x="${x.toFixed(1)}" y="${netY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(netH, 0).toFixed(1)}"></rect>
        ${i % 2 === 0 || i === series.length - 1 ? `<text class="cd-finance_xlabel" x="${cx.toFixed(1)}" y="${h - 8}" text-anchor="middle">${s.label}</text>` : ""}
      </g>`;
    })
    .join("");
  mount.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Cost vs net">
    ${ticks.join("")}
    ${bars}
  </svg>`;
  $("#chartCostNetMeta").textContent = `Fee ${(OPCPAY_FEE_RATE * 100).toFixed(1)}% stacked under net`;
  mount.querySelectorAll(".cd-finance_bar-group").forEach((el) => {
    const i = Number(el.getAttribute("data-day-i"));
    const s = series[i];
    const activate = (ev) => {
      mount.querySelectorAll(".cd-finance_bar-group.is-active").forEach((n) => n.classList.remove("is-active"));
      el.classList.add("is-active");
      showFinanceTip(
        `<strong>${s.key}</strong><span>Fee ${s.fee.toFixed(2)}</span><span>Net ${s.net.toFixed(2)}</span><span>Gross ${s.gross.toFixed(2)}</span>`,
        ev.clientX ?? el.getBoundingClientRect().left,
        ev.clientY ?? el.getBoundingClientRect().top
      );
    };
    el.addEventListener("pointerenter", activate);
    el.addEventListener("focus", activate);
    el.addEventListener("pointerleave", () => {
      el.classList.remove("is-active");
      hideFinanceTip();
    });
    el.addEventListener("blur", () => {
      el.classList.remove("is-active");
      hideFinanceTip();
    });
  });
}

function renderPackMixChart(mix) {
  const mount = $("#chartPackMix");
  if (!mount) return;
  const max = Math.max(...mix.map((m) => m.amount), 0);
  if (max <= 0) {
    mount.innerHTML = `<div class="cd-finance_empty">尚無 pack 銷售</div>`;
    return;
  }
  const w = 720;
  const h = 180;
  const padL = 42;
  const padR = 12;
  const padT = 12;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const gap = 16;
  const barW = Math.min(64, (plotW - gap * mix.length) / mix.length);
  const ticks = [0, 0.5, 1].map((t) => {
    const v = max * t;
    const y = padT + plotH - t * plotH;
    return `<line class="cd-finance_guide" x1="${padL}" x2="${w - padR}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"></line>
      <text class="cd-finance_tick" x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end">${Math.round(v)}</text>`;
  });
  const slot = plotW / mix.length;
  const bars = mix
    .map((m, i) => {
      const bh = (m.amount / max) * plotH;
      const x = padL + i * slot + (slot - barW) / 2;
      const y = padT + plotH - bh;
      const cx = x + barW / 2;
      return `<g class="cd-finance_bar-group" data-pack-i="${i}" tabindex="0" role="listitem" aria-label="${m.deep} Deep">
        <rect class="cd-finance_bar is-pack" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(bh, 0).toFixed(1)}"></rect>
        <text class="cd-finance_xlabel" x="${cx.toFixed(1)}" y="${h - 8}" text-anchor="middle">${m.deep}</text>
      </g>`;
    })
    .join("");
  mount.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Pack mix">
    ${ticks.join("")}
    ${bars}
  </svg>`;
  const totalDeep = mix.reduce((a, m) => a + m.amount, 0);
  $("#chartPackMixMeta").textContent = `Deep sold by SKU · total ${totalDeep}`;
  mount.querySelectorAll(".cd-finance_bar-group").forEach((el) => {
    const i = Number(el.getAttribute("data-pack-i"));
    const m = mix[i];
    const activate = (ev) => {
      mount.querySelectorAll(".cd-finance_bar-group.is-active").forEach((n) => n.classList.remove("is-active"));
      el.classList.add("is-active");
      showFinanceTip(
        `<strong>${m.deep} Deep pack</strong><span>Sold ${m.amount} Deep</span><span>List ¥${m.cny}</span><span>USD ledger ${money(m.amount * USD_PER_DEEP)}</span>`,
        ev.clientX ?? el.getBoundingClientRect().left,
        ev.clientY ?? el.getBoundingClientRect().top
      );
    };
    el.addEventListener("pointerenter", activate);
    el.addEventListener("focus", activate);
    el.addEventListener("pointerleave", () => {
      el.classList.remove("is-active");
      hideFinanceTip();
    });
    el.addEventListener("blur", () => {
      el.classList.remove("is-active");
      hideFinanceTip();
    });
  });
}

function openFinanceDrawer(order) {
  const drawer = $("#financeDrawer");
  const body = $("#financeDrawerBody");
  if (!drawer || !body || !order) return;
  financeState.selectedId = order.id;
  $("#financeDrawerTitle").textContent = String(order.id ?? "");
  const feeExtra =
    order.feeRate != null
      ? ` · ${(order.feeRate * 100).toFixed(1)}%`
      : order.rail === "stripe"
        ? ` · ${(STRIPE_FEE_RATE * 100).toFixed(1)}%`
        : "";
  const u = orderUserLabel(order);
  const related = order.relatedOrder || null;
  const parties = order.parties || null;
  const userBlock = `<dt>用戶</dt><dd>${
    u.username || u.email || u.id
      ? `${escapeHtml(u.username || "—")}${u.email ? `<br><span class="cd-admin_metric_sub">${escapeHtml(u.email)}</span>` : ""}${u.id ? `<br><span class="cd-admin_metric_sub">id ${escapeHtml(String(u.id))}</span>` : ""}`
      : escapeHtml(String(order.userId || "—"))
  }</dd>`;
  const relatedBlock = related || order.relatedOrderId
    ? `<dt>觸發訂單</dt><dd><code>${escapeHtml(String(related?.id || order.relatedOrderId))}</code>${
        related
          ? `<br><span class="cd-admin_metric_sub">${escapeHtml(String(related.rail || ""))} · ${escapeHtml(String(related.packLabel || related.deep || ""))} Deep</span>`
          : ""
      }</dd>`
    : "";
  const partiesBlock = parties
    ? `<dt>邀請／贈送</dt><dd>${escapeHtml(parties.label || `${parties.fromUserId || "?"} → ${parties.toUserId || "?"}`)}<br><span class="cd-admin_metric_sub">邀請人 → 被邀請人 · 入帳用戶見上方</span></dd>`
    : "";
  body.innerHTML = `<dl>
    ${userBlock}
    ${relatedBlock}
    ${partiesBlock}
    <dt>時間</dt><dd>${escapeHtml(new Date(order.createdAt).toLocaleString())}</dd>
    <dt>方案</dt><dd>${escapeHtml(String(order.packLabel ?? ""))} (${escapeHtml(String(order.packId ?? "—"))})</dd>
    <dt>Gross</dt><dd>${escapeHtml(formatAmount(order.gross, order.currency))}</dd>
    <dt>Fee</dt><dd>${escapeHtml(formatAmount(order.fee, order.currency))}${escapeHtml(feeExtra)}</dd>
    <dt>Net</dt><dd>${escapeHtml(formatAmount(order.net, order.currency))}</dd>
    <dt>Deep 入帳</dt><dd>${escapeHtml(String(order.deep ?? ""))}</dd>
    <dt>USD ledger</dt><dd>${escapeHtml(money(order.usdLedger))}</dd>
    <dt>狀態</dt><dd>${escapeHtml(String(order.status ?? ""))}</dd>
    <dt>Rail</dt><dd>${escapeHtml(String(order.rail ?? ""))}</dd>
    <dt>幣別</dt><dd>${escapeHtml(String(order.currency ?? ""))}</dd>
    <dt>備註</dt><dd>${escapeHtml(String(order.note || "—"))}</dd>
  </dl>`;
  drawer.hidden = false;
  drawer.setAttribute("aria-hidden", "false");
}

function closeFinanceDrawer() {
  const drawer = $("#financeDrawer");
  if (!drawer) return;
  drawer.hidden = true;
  drawer.setAttribute("aria-hidden", "true");
  financeState.selectedId = null;
}

function ensureFinanceOrdersTableHead() {
  const table = document.querySelector(".cd-finance_table");
  const theadRow = table?.querySelector("thead tr");
  if (!theadRow) return;
  theadRow.innerHTML = `
    <th>訂單／時間</th>
    <th>用戶</th>
    <th>方案</th>
    <th>Gross</th>
    <th>Fee</th>
    <th>Net</th>
    <th>Deep</th>
    <th>USD ledger</th>
    <th>狀態</th>
    <th>Rail</th>
    <th>關聯／贈送</th>`;
}

function ensureFinanceUserSearch() {
  const head = document.querySelector(".cd-finance_orders_head");
  if (!head || $("#financeUserSearch")) return;
  const wrap = document.createElement("div");
  wrap.className = "cd-finance_search";
  wrap.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px";
  wrap.innerHTML = `
    <label class="cd-admin_note" for="financeUserSearch" style="margin:0">搜尋用戶</label>
    <input id="financeUserSearch" type="search" placeholder="用戶名／電郵／id／訂單" autocomplete="off"
      style="min-width:220px;padding:6px 10px;border:1px solid var(--app-color-hairline, #ccc);border-radius:6px;background:transparent" />
    <button type="button" class="cd-admin_btn cd-admin_btn--ghost" id="financeUserSearchBtn">搜尋</button>`;
  head.appendChild(wrap);
  const input = $("#financeUserSearch");
  const btn = $("#financeUserSearchBtn");
  let timer = null;
  const applyQuery = () => {
    financeState.userQuery = String(input?.value || "").trim();
    renderFinance();
    const note = document.querySelector(".cd-finance_locknote");
    if (note && Array.isArray(financeState.orders)) {
      const q = financeState.userQuery;
      const shown = q
        ? financeState.orders.filter((o) => orderMatchesClientQuery(o, q)).length
        : financeState.orders.length;
      note.textContent = `OPCPay 1% CNY · Stripe charge deep×0.1×${STRIPE_CUSTOMER_MARKUP} · Stripe cost ${(STRIPE_FEE_RATE * 100).toFixed(1)}% · 1 Deep = $0.1 · live ${financeState.orders.length} order(s)${q ? ` · 顯示 ${shown}（搜尋「${q}」）` : ""}`;
    }
  };
  btn?.addEventListener("click", applyQuery);
  input?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      applyQuery();
    }
  });
  input?.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(applyQuery, 200);
  });
}

function renderFinanceOrders(orders) {
  ensureFinanceOrdersTableHead();
  const tbody = $("#financeOrderRows");
  const empty = $("#financeOrderEmpty");
  if (!tbody) return;
  tbody.innerHTML = "";
  if (!orders.length) {
    if (empty) empty.hidden = false;
    return;
  }
  if (empty) empty.hidden = true;
  orders.forEach((o) => {
    const tr = document.createElement("tr");
    tr.tabIndex = 0;
    tr.dataset.orderId = String(o.id ?? "");
    const when = new Date(o.createdAt);
    const st = String(o.status ?? "").replace(/[^a-z0-9_-]/gi, "");
    const rail = String(o.rail ?? "").replace(/[^a-z0-9_-]/gi, "");
    const u = orderUserLabel(o);
    const userCell = u.username || u.email || u.id
      ? `<strong>${escapeHtml(u.username || "—")}</strong>${
          u.email ? `<br><span class="cd-admin_metric_sub">${escapeHtml(u.email)}</span>` : ""
        }${u.id ? `<br><span class="cd-admin_metric_sub">#${escapeHtml(String(u.id))}</span>` : ""}`
      : `<span class="cd-admin_metric_sub">${escapeHtml(String(o.userId || "—"))}</span>`;
    let linkCell = "—";
    if (o.parties?.label || (o.parties?.fromUserId && o.parties?.toUserId)) {
      linkCell = `<span title="邀請人 → 被邀請人">${escapeHtml(o.parties.label || `${o.parties.fromUserId} → ${o.parties.toUserId}`)}</span>`;
    } else if (o.relatedOrderId || o.relatedOrder?.id) {
      const rid = o.relatedOrder?.id || o.relatedOrderId;
      linkCell = `<code title="觸發儲值">${escapeHtml(String(rid))}</code>`;
    }
    tr.innerHTML = `
      <td><code>${escapeHtml(String(o.id ?? ""))}</code><br><span class="cd-admin_metric_sub">${escapeHtml(when.toLocaleString())}</span></td>
      <td>${userCell}</td>
      <td>${escapeHtml(String(o.packLabel ?? ""))}</td>
      <td>${escapeHtml(formatAmount(o.gross, o.currency))}</td>
      <td>${escapeHtml(formatAmount(o.fee, o.currency))}</td>
      <td>${escapeHtml(formatAmount(o.net, o.currency))}</td>
      <td>${escapeHtml(String(o.deep ?? ""))}</td>
      <td>${escapeHtml(money(o.usdLedger))}</td>
      <td><span class="cd-status cd-status--${escapeHtml(st)}">${escapeHtml(String(o.status ?? ""))}</span></td>
      <td><span class="cd-rail cd-rail--${escapeHtml(rail)}">${escapeHtml(String(o.rail ?? ""))}</span></td>
      <td>${linkCell}</td>`;
    tr.addEventListener("click", () => openFinanceDrawer(o));
    tr.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        openFinanceDrawer(o);
      }
    });
    tbody.appendChild(tr);
  });
}

/**
 * Chart presentment (never mix CNY+HKD in one series).
 * Stripe → HKD; OPCPay → CNY; All → CNY when present, else HKD if Stripe-only volume.
 */
function financeChartCurrency(orders = []) {
  if (financeState.railFilter === "stripe") return "HKD";
  if (financeState.railFilter === "opcpay") return "CNY";
  let cny = 0;
  let hkd = 0;
  paidOrders(orders).forEach((o) => {
    if (isStripePresentment(o.currency)) hkd += Number(o.gross) || 0;
    else cny += Number(o.gross) || 0;
  });
  if (cny <= 0 && hkd > 0) return "HKD";
  return "CNY";
}

function renderFinance() {
  const orders = filteredOrders();
  renderFinanceKpis(orders);
  const chartCur = financeChartCurrency(orders);
  const series = seriesByDay(orders, chartCur);
  renderRevenueChart(series, chartCur);
  renderCostNetChart(series, chartCur);
  renderPackMixChart(packMix(orders));
  renderFinanceOrders(orders);
}

function wireFinance() {
  // Bind-only — live order fetch runs after assertAdminAccess() in boot().
  ensureFinanceOrdersTableHead();
  ensureFinanceUserSearch();

  const packSel = $("#foPack");
  if (packSel) {
    packSel.innerHTML = "";
    DEEP_PACKS.forEach((p) => {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = `${p.deep} Deep · ¥${p.cny}`;
      packSel.appendChild(opt);
    });
    packSel.value = "pack_100";
  }

  $all("[data-rail-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      financeState.railFilter = btn.getAttribute("data-rail-filter") || "all";
      $all("[data-rail-filter]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b === btn));
      });
      renderFinance();
    });
  });

  $all("[data-drawer-close]").forEach((el) => {
    el.addEventListener("click", closeFinanceDrawer);
  });

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      closeFinanceDrawer();
      closeUserDrawer();
    }
  });
}

function setTab(id, { load = true } = {}) {
  const tab = id || "users";
  $all(".cd-admin_navtabs button").forEach((btn) => {
    btn.setAttribute("aria-selected", String(btn.dataset.tab === tab));
  });
  $all(".cd-admin_panel").forEach((panel) => {
    panel.hidden = panel.dataset.panel !== tab;
  });
  history.replaceState(null, "", `#${tab}`);
  if (!load) return;
  if (tab === "users") void loadUsers();
  if (tab === "usage") void loadUsageBoard();
  if (tab === "providers") void loadProviders();
  if (tab === "ops") {
    void loadRouteMix();
    void refreshDetectors();
  }
  if (tab === "redeem") {
    void loadPromos();
    void loadRedemptions();
  }
  if (tab === "invite") {
    void loadInviteProgram();
    void loadSignupInvites();
  }
  if (tab === "finance") void mergeLiveOpcPayOrders().then(() => renderFinance());
  if (tab === "passes") void loadPassAdmin();
}

const PROVIDERS_URL = "/api/providers";
const PROVIDERS_PARSE_URL = "/api/providers/parse-screenshot";

const providersState = {
  shotDataUrl: null,
  accounts: [],
  costModel: null,
  helper: null,
  selectedId: null,
  loading: false,
};

function toDatetimeLocalValue(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromDatetimeLocalValue(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

function formatCountdown(iso) {
  if (!iso) return "—";
  const t = new Date(iso).getTime() - Date.now();
  if (!Number.isFinite(t)) return "—";
  if (t <= 0) return "已到期";
  const d = Math.floor(t / 86400000);
  const h = Math.floor((t % 86400000) / 3600000);
  const m = Math.floor((t % 3600000) / 60000);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function codingBarHtml(pct) {
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  const cls = p <= 5 ? "is-critical" : p <= 20 ? "is-low" : "";
  return `<div class="cd-prov_bar" title="Coding Plan 剩餘 ${p}%">
    <div class="cd-prov_bar_track"><div class="cd-prov_bar_fill ${cls}" style="width:${p}%"></div></div>
    <span class="cd-prov_bar_label">${p.toFixed(p % 1 ? 1 : 0)}% 剩餘</span>
  </div>`;
}

function providerAuthHeaders() {
  const headers = {
    ...adminSessionHeaders({ "Content-Type": "application/json" }),
  };
  try {
    const tok = localStorage.getItem(SITE_ADMIN_TOKEN_KEY);
    if (tok) headers["X-CD-Admin-Token"] = tok;
  } catch {
    /* ignore */
  }
  return headers;
}

async function fetchProviders(query = {}) {
  const url = new URL(PROVIDERS_URL, location.origin);
  for (const [k, v] of Object.entries(query)) {
    if (v != null && v !== "" && Number.isFinite(Number(v))) {
      url.searchParams.set(k, String(v));
    }
  }
  const res = await fetch(url.toString(), {
    headers: providerAuthHeaders(),
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `providers ${res.status}`);
  }
  return data;
}

async function putProviders(body) {
  const res = await fetch(PROVIDERS_URL, {
    method: "PUT",
    headers: providerAuthHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.message || data.error || `providers_put ${res.status}`);
  }
  return data;
}

function fillProviderForm(acc) {
  if (!acc) {
    $("#provId").value = "";
    $("#provLabel").value = "";
    $("#provPlan").value = "Go Plus";
    $("#provMonthly").value = "14";
    $("#provPeriod").value = "";
    $("#provPct").value = "100";
    if ($("#provCountdown")) $("#provCountdown").value = "";
    $("#provWindow").value = "";
    $("#provPayg").value = "0";
    $("#provCards").value = "0";
    $("#provNotes").value = "";
    if ($("#provFormTitle")) $("#provFormTitle").textContent = "新增快照";
    return;
  }
  $("#provId").value = acc.id || "";
  $("#provLabel").value = acc.label || "";
  $("#provPlan").value = acc.plan || "Go Plus";
  $("#provMonthly").value = String(acc.monthlyUsdCost ?? 14);
  $("#provPeriod").value = toDatetimeLocalValue(acc.periodEndsAt);
  // Form edits the snapshot baseline, not the drained display %.
  $("#provPct").value = String(
    acc.codingRemainPctSnapshot ?? acc.codingRemainPctBaseline ?? acc.codingRemainPct ?? 100
  );
  if ($("#provCountdown")) $("#provCountdown").value = "";
  $("#provWindow").value = toDatetimeLocalValue(acc.windowResetsAt);
  $("#provPayg").value = String(acc.paygUsd ?? 0);
  $("#provCards").value = String(acc.resetCards ?? 0);
  $("#provNotes").value = acc.notes || "";
  if ($("#provFormTitle")) $("#provFormTitle").textContent = `編輯：${acc.label || acc.id}`;
}

function renderProviderHelper(helper) {
  if (!helper) return;
  if ($("#helperEff")) {
    $("#helperEff").textContent = `${Number(helper.effectiveMultiplier).toFixed(3)}×`;
  }
  if ($("#helperStretch")) {
    $("#helperStretch").textContent = `${Number(helper.stretchFactor).toFixed(2)}×`;
  }
  if ($("#helperMonthly")) {
    $("#helperMonthly").textContent = `$${Number(helper.monthlyCostUsd).toFixed(2)}`;
  }
  if ($("#helperSell")) {
    $("#helperSell").textContent = `≈ $${Number(helper.impliedSellCapacityUsd).toFixed(2)}`;
  }
  if ($("#helperRemain")) {
    $("#helperRemain").textContent = `≈ $${Number(helper.remainingSellHeadroomUsd).toFixed(2)}`;
  }
  if ($("#helperNote")) {
    $("#helperNote").textContent = helper.note || "";
  }
}

function renderProviders() {
  const tbody = $("#provRows");
  if (!tbody) return;
  const accounts = providersState.accounts || [];
  if (!accounts.length) {
    tbody.innerHTML = `<tr><td colspan="8">尚無供應商帳號。請新增手動快照。</td></tr>`;
  } else {
    tbody.innerHTML = accounts
      .map((a) => {
        const warn = (a.warnings || []).map((w) => w.message).join("；");
        return `<tr data-prov-id="${escapeHtml(a.id)}" ${providersState.selectedId === a.id ? 'class="is-selected"' : ""}>
          <td>
            <strong>${escapeHtml(a.label || a.id)}</strong>
            ${warn ? `<div class="cd-admin_note">${escapeHtml(warn)}</div>` : ""}
          </td>
          <td>${escapeHtml(a.plan || "—")}</td>
          <td>
            ${codingBarHtml(a.codingRemainPct)}
            ${
              a.drain
                ? `<div class="cd-prov_drain">快照 ${escapeHtml(String(a.codingRemainPctSnapshot ?? a.codingRemainPctBaseline ?? "—"))}% · 估耗 ${escapeHtml(String(a.drain.drainedPctPoints ?? 0))}pt</div>`
                : ""
            }
          </td>
          <td>
            <div>${formatCountdown(a.windowResetsAt)}</div>
            <div class="cd-admin_note">${a.windowResetsAt ? escapeHtml(new Date(a.windowResetsAt).toLocaleString()) : "—"}</div>
          </td>
          <td>$${Number(a.paygUsd || 0).toFixed(2)}</td>
          <td>${Number(a.resetCards || 0)}</td>
          <td>$${Number(a.monthlyUsdCost || 0).toFixed(2)}</td>
          <td><button type="button" class="cd-admin_btn cd-admin_btn--ghost" data-prov-edit="${escapeHtml(a.id)}">編輯</button></td>
        </tr>`;
      })
      .join("");
  }

  const allWarns = accounts.flatMap((a) => a.warnings || []);
  const banner = $("#provWarnBanner");
  if (banner) {
    if (allWarns.length) {
      banner.hidden = false;
      banner.classList.toggle(
        "is-critical",
        allWarns.some((w) => w.severity === "critical")
      );
      banner.textContent = allWarns.map((w) => w.message).join(" · ");
    } else {
      banner.hidden = true;
      banner.textContent = "";
    }
  }

  const meta = $("#provMeta");
  if (meta) {
    const drainNote = providersState.drain_logs_ok
      ? "本地用量估耗中"
      : providersState.drain_logs_error
        ? `估耗日誌：${providersState.drain_logs_error}`
        : "估耗待命";
    meta.textContent = `帳號 ${accounts.length} · 月費合計 $${Number(
      accounts.reduce((s, a) => s + Number(a.monthlyUsdCost || 0), 0)
    ).toFixed(2)} · 更新 ${providersState.updated_at || "—"} · 截圖／手動 · ${drainNote}${
      providersState.vision_autofill === false ? " · 視覺金鑰未就緒" : ""
    }`;
  }

  renderProviderHelper(providersState.helper);
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function loadProviders() {
  if (providersState.loading) return;
  providersState.loading = true;
  try {
    const flashPct = Number($("#helperFlash")?.value || 70);
    const ecoPct = Number($("#helperEco")?.value || 30);
    const data = await fetchProviders({
      flashShare: flashPct / 100,
      ecoShare: ecoPct / 100,
    });
    providersState.accounts = data.accounts || [];
    providersState.costModel = data.costModel;
    providersState.helper = data.helper;
    providersState.updated_at = data.updated_at;
    providersState.drain_logs_ok = data.drain_logs_ok;
    providersState.drain_logs_error = data.drain_logs_error;
    providersState.vision_autofill = data.vision_autofill;
    if (
      providersState.selectedId &&
      !providersState.accounts.some((a) => a.id === providersState.selectedId)
    ) {
      providersState.selectedId = null;
    }
    if (!providersState.selectedId && providersState.accounts[0]) {
      providersState.selectedId = providersState.accounts[0].id;
    }
    const sel = providersState.accounts.find((a) => a.id === providersState.selectedId);
    fillProviderForm(sel || null);
    renderProviders();
  } catch (e) {
    if ($("#provMeta")) {
      $("#provMeta").textContent = `讀取失敗：${e.message || e}`;
    }
  } finally {
    providersState.loading = false;
  }
}

function readProviderForm() {
  const countdown = String($("#provCountdown")?.value || "").trim();
  return {
    id: String($("#provId")?.value || "").trim() || undefined,
    label: String($("#provLabel")?.value || "").trim(),
    plan: String($("#provPlan")?.value || "Go Plus").trim(),
    monthlyUsdCost: Number($("#provMonthly")?.value || 14),
    periodEndsAt: fromDatetimeLocalValue($("#provPeriod")?.value),
    codingRemainPct: Number($("#provPct")?.value || 0),
    windowCountdownText: countdown || undefined,
    windowResetsAt: fromDatetimeLocalValue($("#provWindow")?.value),
    paygUsd: Number($("#provPayg")?.value || 0),
    resetCards: Number($("#provCards")?.value || 0),
    notes: String($("#provNotes")?.value || ""),
    updatedAt: new Date().toISOString(),
    forceSnapshot: true,
  };
}

function setProvShotPreview(dataUrl) {
  providersState.shotDataUrl = dataUrl || null;
  const img = $("#provShotPreview");
  if (!img) return;
  if (dataUrl) {
    img.src = dataUrl;
    img.hidden = false;
  } else {
    img.removeAttribute("src");
    img.hidden = true;
  }
}

/** Resize screenshot client-side before vision upload. */
function fileToResizedDataUrl(file, maxEdge = 1600, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read_failed"));
    reader.onload = () => {
      const src = String(reader.result || "");
      const img = new Image();
      img.onload = () => {
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        const scale = Math.min(1, maxEdge / Math.max(w, h, 1));
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        const mime =
          file.type === "image/png" || file.type === "image/webp"
            ? "image/jpeg"
            : file.type || "image/jpeg";
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = () => reject(new Error("image_decode_failed"));
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

async function parseProviderScreenshot() {
  const out = $("#provShotResult");
  if (!providersState.shotDataUrl) {
    if (out) out.textContent = "請先選擇或貼上截圖。";
    return;
  }
  if (out) out.textContent = "解析中（deepseek-v4.1-flash）…";
  try {
    const res = await fetch(PROVIDERS_PARSE_URL, {
      method: "POST",
      headers: providerAuthHeaders(),
      credentials: "same-origin",
      body: JSON.stringify({ dataUrl: providersState.shotDataUrl }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.message || data.error || `parse ${res.status}`);
    }
    const f = data.fields || {};
    if (f.plan) $("#provPlan").value = f.plan;
    if (f.codingRemainPct != null) $("#provPct").value = String(f.codingRemainPct);
    if (f.countdownText && $("#provCountdown")) {
      $("#provCountdown").value = f.countdownText;
    }
    if (f.windowResetsAt) {
      $("#provWindow").value = toDatetimeLocalValue(f.windowResetsAt);
    }
    if (f.paygUsd != null) $("#provPayg").value = String(f.paygUsd);
    if (f.resetCards != null) $("#provCards").value = String(f.resetCards);
    if (f.notes) {
      const prev = String($("#provNotes")?.value || "");
      $("#provNotes").value = prev
        ? `${prev}\n[截圖] ${f.notes}`
        : `[截圖自動填入] ${f.notes}`;
    }
    const miss = (data.missing || []).join(", ");
    if (out) {
      out.textContent = miss
        ? `已填入（缺：${miss}）· confidence ${f.confidence ?? "—"}`
        : `已填入 · confidence ${f.confidence ?? "—"}`;
    }
  } catch (e) {
    if (out) out.textContent = `解析失敗：${e.message || e}`;
  }
}

function wireProviders() {
  $("#provRefresh")?.addEventListener("click", () => void loadProviders());
  $("#provAddBtn")?.addEventListener("click", () => {
    providersState.selectedId = null;
    fillProviderForm(null);
    setProvShotPreview(null);
    renderProviders();
  });
  $("#provRows")?.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-prov-edit]");
    if (!btn) return;
    const id = btn.getAttribute("data-prov-edit");
    const acc = providersState.accounts.find((a) => a.id === id);
    if (!acc) return;
    providersState.selectedId = id;
    fillProviderForm(acc);
    renderProviders();
  });
  $("#provShotFile")?.addEventListener("change", async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await fileToResizedDataUrl(file);
      setProvShotPreview(dataUrl);
      if ($("#provShotResult")) $("#provShotResult").textContent = "已載入截圖，可按「解析截圖」。";
    } catch (err) {
      if ($("#provShotResult")) {
        $("#provShotResult").textContent = `讀取失敗：${err.message || err}`;
      }
    }
  });
  $("#provShotBtn")?.addEventListener("click", () => void parseProviderScreenshot());
  document.addEventListener("paste", async (ev) => {
    const panel = document.querySelector('[data-panel="providers"]');
    if (!panel || panel.hidden) return;
    const items = ev.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (!item.type?.startsWith("image/")) continue;
      const file = item.getAsFile();
      if (!file) continue;
      ev.preventDefault();
      try {
        const dataUrl = await fileToResizedDataUrl(file);
        setProvShotPreview(dataUrl);
        if ($("#provShotResult")) {
          $("#provShotResult").textContent = "已從剪貼簿貼上，可按「解析截圖」。";
        }
      } catch (err) {
        if ($("#provShotResult")) {
          $("#provShotResult").textContent = `貼上失敗：${err.message || err}`;
        }
      }
      break;
    }
  });
  $("#provForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const account = readProviderForm();
    if (!account.label) {
      if ($("#provFormResult")) $("#provFormResult").textContent = "請填寫標籤。";
      return;
    }
    try {
      const data = await putProviders({ account });
      providersState.accounts = data.accounts || [];
      providersState.helper = data.helper;
      providersState.updated_at = data.updated_at;
      providersState.drain_logs_ok = data.drain_logs_ok;
      providersState.drain_logs_error = data.drain_logs_error;
      providersState.vision_autofill = data.vision_autofill;
      const saved =
        providersState.accounts.find((a) => a.label === account.label) ||
        providersState.accounts[providersState.accounts.length - 1];
      providersState.selectedId = saved?.id || account.id || null;
      fillProviderForm(saved || account);
      renderProviders();
      if ($("#provFormResult")) {
        $("#provFormResult").textContent = `已儲存 · ${data.updated_at || "ok"}`;
      }
    } catch (err) {
      if ($("#provFormResult")) {
        $("#provFormResult").textContent = `儲存失敗：${err.message}`;
      }
    }
  });
  $("#provDeleteBtn")?.addEventListener("click", async () => {
    const id = String($("#provId")?.value || "").trim();
    if (!id) {
      fillProviderForm(null);
      return;
    }
    if (!confirm(`刪除供應商快照「${id}」？`)) return;
    try {
      const next = (providersState.accounts || []).filter((a) => a.id !== id);
      const data = await putProviders({ accounts: next, force: true });
      providersState.accounts = data.accounts || [];
      providersState.helper = data.helper;
      providersState.updated_at = data.updated_at;
      providersState.selectedId = providersState.accounts[0]?.id || null;
      fillProviderForm(
        providersState.accounts.find((a) => a.id === providersState.selectedId) || null
      );
      renderProviders();
      if ($("#provFormResult")) $("#provFormResult").textContent = "已刪除。";
    } catch (err) {
      if ($("#provFormResult")) {
        $("#provFormResult").textContent = `刪除失敗：${err.message}`;
      }
    }
  });
  $("#provHelperForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    await loadProviders();
  });
}

const routeMixState = {
  range: "24h",
  loading: false,
  forgoneByRange: {},
  seriesLoading: false,
};

const FORGONE_KIND_LABEL = {
  global_cache_ratio_0: "命中完全不計費（CacheRatio=0）",
  free_card_rebate: "命中換存卡（rebate）",
};

const ROUTE_MIX_RANGES = ["24h", "7d", "30d"];

/** Ops「平均快取命中率」日／週 → route-mix window. */
const HIT_RANGE_TO_ROUTE = { day: "24h", week: "7d" };
const ROUTE_TO_HIT_RANGE = { "24h": "day", "7d": "week" };

function hitRangeLabel(routeRange) {
  if (routeRange === "24h") return "日";
  if (routeRange === "7d") return "週";
  return routeRange || "—";
}

function syncHitRangeButtons(routeRange) {
  const hitKey = ROUTE_TO_HIT_RANGE[routeRange] || null;
  $all("[data-hit-range]").forEach((btn) => {
    const key = btn.getAttribute("data-hit-range");
    btn.setAttribute("aria-pressed", String(hitKey != null && key === hitKey));
  });
}

function moneyUsd(n, digits = 4) {
  const v = Number(n || 0);
  return `$${v.toFixed(digits)}`;
}

function modelShortId(id) {
  if (id === "deepseek-v4.1-flash-eco") return "eco";
  if (id === "deepseek-v4.1-flash") return "flash";
  return id || "—";
}

function opsTipEl() {
  return $("#opsChartTooltip");
}

function showOpsTip(html, clientX, clientY) {
  const tip = opsTipEl();
  if (!tip) return;
  tip.innerHTML = html;
  tip.hidden = false;
  const pad = 12;
  const tw = tip.offsetWidth || 140;
  const th = tip.offsetHeight || 48;
  let x = clientX + pad;
  let y = clientY + pad;
  if (x + tw > window.innerWidth - 8) x = clientX - tw - pad;
  if (y + th > window.innerHeight - 8) y = clientY - th - pad;
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${Math.max(8, y)}px`;
}

function hideOpsTip() {
  const tip = opsTipEl();
  if (tip) tip.hidden = true;
}

function donutSlicePath(cx, cy, rOuter, rInner, startAngle, endAngle) {
  const polar = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const large = endAngle - startAngle > Math.PI ? 1 : 0;
  const [x0, y0] = polar(rOuter, startAngle);
  const [x1, y1] = polar(rOuter, endAngle);
  const [x2, y2] = polar(rInner, endAngle);
  const [x3, y3] = polar(rInner, startAngle);
  return `M${x0.toFixed(2)},${y0.toFixed(2)} A${rOuter},${rOuter} 0 ${large} 1 ${x1.toFixed(2)},${y1.toFixed(2)} L${x2.toFixed(2)},${y2.toFixed(2)} A${rInner},${rInner} 0 ${large} 0 ${x3.toFixed(2)},${y3.toFixed(2)} Z`;
}

function bindOpsHover(mount, selector, htmlFor) {
  if (!mount) return;
  mount.querySelectorAll(selector).forEach((el) => {
    const activate = (ev) => {
      mount.querySelectorAll(`${selector}.is-active`).forEach((n) => n.classList.remove("is-active"));
      el.classList.add("is-active");
      const html = htmlFor(el);
      if (html) {
        showOpsTip(
          html,
          ev.clientX ?? el.getBoundingClientRect().left,
          ev.clientY ?? el.getBoundingClientRect().top
        );
      }
    };
    el.addEventListener("pointerenter", activate);
    el.addEventListener("focus", activate);
    el.addEventListener("pointerleave", () => {
      el.classList.remove("is-active");
      hideOpsTip();
    });
    el.addEventListener("blur", () => {
      el.classList.remove("is-active");
      hideOpsTip();
    });
  });
}

function flashEcoFromModels(models) {
  const flash = (models || []).find((m) => modelShortId(m.id) === "flash") || {};
  const eco = (models || []).find((m) => modelShortId(m.id) === "eco") || {};
  return { flash, eco };
}

function renderRouteMixCharts(data) {
  renderRequestTokenMixChart(data);
  renderPackBurnChart(data);
  renderForgoneRangeChart();
}

function renderRequestTokenMixChart(data) {
  const mount = $("#chartRouteMix");
  const meta = $("#chartRouteMixMeta");
  if (!mount) return;
  const { flash, eco } = flashEcoFromModels(data?.models);
  const reqFlash = Number(flash.request_pct || 0);
  const reqEco = Number(eco.request_pct || 0);
  const tokFlash = Number(flash.token_pct || 0);
  const tokEco = Number(eco.token_pct || 0);
  const reqSum = reqFlash + reqEco;
  const tokSum = tokFlash + tokEco;
  if (reqSum <= 0 && tokSum <= 0) {
    mount.innerHTML = `<div class="cd-ops_empty">此區間尚無路由占比</div>`;
    if (meta) meta.textContent = "flash / eco · 內部路由";
    return;
  }

  const w = 560;
  const h = 168;
  const cx = 92;
  const cy = 84;
  const rOuter = 58;
  const rInner = 34;
  const start = -Math.PI / 2;
  const flashShare = reqSum > 0 ? reqFlash / reqSum : 0;
  const flashEnd = start + flashShare * Math.PI * 2;
  const ecoEnd = start + Math.PI * 2;
  const slices = [];
  if (flashShare > 0.0001) {
    slices.push(
      `<path class="cd-ops_slice is-flash" data-slice="flash" d="${donutSlicePath(cx, cy, rOuter, rInner, start, flashEnd)}" tabindex="0" role="listitem" aria-label="flash 請求 ${reqFlash.toFixed(1)}%"></path>`
    );
  }
  if (1 - flashShare > 0.0001) {
    slices.push(
      `<path class="cd-ops_slice is-eco" data-slice="eco" d="${donutSlicePath(cx, cy, rOuter, rInner, flashEnd, ecoEnd)}" tabindex="0" role="listitem" aria-label="eco 請求 ${reqEco.toFixed(1)}%"></path>`
    );
  }

  const barX = 210;
  const barW = 300;
  const rowH = 28;
  const rows = [
    { key: "req", label: "請求占比", flash: reqFlash, eco: reqEco, y: 48 },
    { key: "tok", label: "權杖占比", flash: tokFlash, eco: tokEco, y: 98 },
  ];
  const bars = rows
    .map((row) => {
      const sum = row.flash + row.eco;
      const fw = sum > 0 ? (row.flash / sum) * barW : 0;
      const ew = sum > 0 ? (row.eco / sum) * barW : 0;
      return `<g class="cd-ops_hbar-group" data-bar="${row.key}" tabindex="0" role="listitem" aria-label="${row.label}">
        <text class="cd-ops_ylabel" x="${barX - 10}" y="${row.y + 14}" text-anchor="end">${row.label}</text>
        <rect class="cd-ops_hbar is-flash" x="${barX}" y="${row.y}" width="${Math.max(fw, 0).toFixed(1)}" height="${rowH}"></rect>
        <rect class="cd-ops_hbar is-eco" x="${(barX + fw).toFixed(1)}" y="${row.y}" width="${Math.max(ew, 0).toFixed(1)}" height="${rowH}"></rect>
        <text class="cd-ops_xlabel" x="${barX + barW + 8}" y="${row.y + 18}">${row.flash.toFixed(0)}/${row.eco.toFixed(0)}</text>
      </g>`;
    })
    .join("");

  mount.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="請求與權杖占比">
    <g class="cd-ops_slice-group">${slices.join("")}</g>
    <text class="cd-ops_centerlabel" x="${cx}" y="${cy - 2}" text-anchor="middle">${reqSum > 0 ? reqFlash.toFixed(0) : "—"}%</text>
    <text class="cd-ops_centerlabel is-sub" x="${cx}" y="${cy + 14}" text-anchor="middle">flash 請求</text>
    ${bars}
  </svg>`;
  if (meta) {
    meta.textContent = `請求 flash ${reqFlash.toFixed(1)}% · eco ${reqEco.toFixed(1)}% · 權杖 flash ${tokFlash.toFixed(1)}% · eco ${tokEco.toFixed(1)}%`;
  }
  bindOpsHover(mount, ".cd-ops_slice, .cd-ops_hbar-group", (el) => {
    const slice = el.getAttribute("data-slice");
    if (slice === "flash") {
      return `<strong>flash</strong><span>請求 ${reqFlash.toFixed(1)}%</span><span>權杖 ${tokFlash.toFixed(1)}%</span>`;
    }
    if (slice === "eco") {
      return `<strong>eco</strong><span>請求 ${reqEco.toFixed(1)}%</span><span>權杖 ${tokEco.toFixed(1)}%</span>`;
    }
    const key = el.getAttribute("data-bar");
    const row = rows.find((r) => r.key === key);
    if (!row) return "";
    return `<strong>${row.label}</strong><span>flash ${row.flash.toFixed(1)}%</span><span>eco ${row.eco.toFixed(1)}%</span>`;
  });
}

function renderPackBurnChart(data) {
  const mount = $("#chartPackBurn");
  const meta = $("#chartPackBurnMeta");
  if (!mount) return;
  const { flash, eco } = flashEcoFromModels(data?.models);
  const pack = data?.economics?.pack || {};
  const flashCredit = Number(flash.pack_credit_usd ?? pack.flash_credit_usd ?? 160);
  const ecoCredit = Number(eco.pack_credit_usd ?? pack.eco_credit_usd ?? 290);
  const shared = Number(pack.shared_extra_usd ?? 20);
  const flashBurn = Number(flash.est_burn_usd || 0);
  const ecoBurn = Number(eco.est_burn_usd || 0);
  const max = Math.max(flashCredit, ecoCredit, flashBurn, ecoBurn, 1);

  const groups = [
    { key: "flash", label: "flash", burn: flashBurn, credit: flashCredit },
    { key: "eco", label: "eco", burn: ecoBurn, credit: ecoCredit },
  ];

  const w = 560;
  const h = 168;
  const padL = 36;
  const padR = 12;
  const padT = 14;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const slot = plotW / groups.length;
  const pairGap = 6;
  const barW = Math.min(34, (slot - 28) / 2);

  const ticks = [0, 0.5, 1]
    .map((t) => {
      const v = max * t;
      const y = padT + plotH - t * plotH;
      return `<line class="cd-ops_guide" x1="${padL}" x2="${w - padR}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"></line>
        <text class="cd-ops_tick" x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end">${v >= 100 ? v.toFixed(0) : v.toFixed(1)}</text>`;
    })
    .join("");

  const bars = groups
    .map((g, i) => {
      const mid = padL + i * slot + slot / 2;
      const burnH = (g.burn / max) * plotH;
      const creditH = (g.credit / max) * plotH;
      const burnX = mid - barW - pairGap / 2;
      const creditX = mid + pairGap / 2;
      const burnY = padT + plotH - burnH;
      const creditY = padT + plotH - creditH;
      return `<g class="cd-ops_bar-group" data-pack="${g.key}" tabindex="0" role="listitem" aria-label="${g.label}">
        <rect class="cd-ops_bar is-burn" x="${burnX.toFixed(1)}" y="${burnY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(burnH, 0).toFixed(1)}"></rect>
        <rect class="cd-ops_bar is-credit" x="${creditX.toFixed(1)}" y="${creditY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(creditH, 0).toFixed(1)}"></rect>
        <text class="cd-ops_xlabel" x="${mid.toFixed(1)}" y="${h - 8}" text-anchor="middle">${g.label}</text>
      </g>`;
    })
    .join("");

  mount.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="包額消耗">
    ${ticks}
    ${bars}
  </svg>`;
  if (meta) {
    meta.textContent = `估計消耗 vs 包額 · flash $${flashCredit} · eco $${ecoCredit} · 共用 +$${shared}（非各加）`;
  }
  bindOpsHover(mount, ".cd-ops_bar-group", (el) => {
    const key = el.getAttribute("data-pack");
    const g = groups.find((x) => x.key === key);
    if (!g) return "";
    return `<strong>${g.label}</strong><span>估計消耗 ${moneyUsd(g.burn, 4)}</span><span>包額 ${moneyUsd(g.credit, 0)}</span><span>剩餘估 ${moneyUsd(g.credit - g.burn, 2)}</span>`;
  });
}

function forgoneParts(forgone) {
  const kinds = forgone?.by_kind || [];
  const global =
    kinds.find((k) => k.kind === "global_cache_ratio_0") || {
      forgone_deep: 0,
      forgone_usd: 0,
    };
  const card =
    kinds.find(
      (k) => k.kind === "free_card_rebate" || k.kind === "free_card"
    ) || {
      forgone_deep: 0,
      forgone_usd: 0,
    };
  return {
    globalDeep: Number(global.forgone_deep || 0),
    cardDeep: Number(card.forgone_deep || 0),
    globalUsd: Number(global.forgone_usd || 0),
    cardUsd: Number(card.forgone_usd || 0),
    totalDeep: Number(forgone?.total_deep || 0),
    totalUsd: Number(forgone?.total_usd || 0),
  };
}

function renderForgoneRangeChart() {
  const mount = $("#chartForgone");
  const meta = $("#chartForgoneMeta");
  if (!mount) return;
  const series = ROUTE_MIX_RANGES.map((range) => {
    const cached = routeMixState.forgoneByRange[range];
    return { range, ...(cached ? forgoneParts(cached) : null), ready: Boolean(cached) };
  });
  const ready = series.filter((s) => s.ready);
  if (!ready.length) {
    mount.innerHTML = `<div class="cd-ops_empty">讀取少收資料中…</div>`;
    if (meta) meta.textContent = "依區間 · Deep／USD";
    return;
  }

  const max = Math.max(...ready.map((s) => s.globalDeep + s.cardDeep), 0.0001);
  const w = 720;
  const h = 196;
  const padL = 42;
  const padR = 12;
  const padT = 14;
  const padB = 30;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const gap = 18;
  const barW = Math.min(56, plotW / ROUTE_MIX_RANGES.length - gap);

  const ticks = [0, 0.5, 1]
    .map((t) => {
      const v = max * t;
      const y = padT + plotH - t * plotH;
      const label = v >= 10 ? v.toFixed(0) : v.toFixed(2);
      return `<line class="cd-ops_guide" x1="${padL}" x2="${w - padR}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"></line>
        <text class="cd-ops_tick" x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end">${label}</text>`;
    })
    .join("");

  const slot = plotW / ROUTE_MIX_RANGES.length;
  const bars = series
    .map((s, i) => {
      const x = padL + i * slot + (slot - barW) / 2;
      const cx = x + barW / 2;
      if (!s.ready) {
        return `<g class="cd-ops_bar-group is-pending" data-range="${s.range}">
          <text class="cd-ops_xlabel" x="${cx.toFixed(1)}" y="${h - 8}" text-anchor="middle">${s.range}</text>
        </g>`;
      }
      const globalH = (s.globalDeep / max) * plotH;
      const cardH = (s.cardDeep / max) * plotH;
      const globalY = padT + plotH - globalH;
      const cardY = globalY - cardH;
      const active = s.range === routeMixState.range ? "is-current" : "";
      return `<g class="cd-ops_bar-group ${active}" data-range="${s.range}" tabindex="0" role="listitem" aria-label="${s.range}">
        <rect class="cd-ops_bar is-global" x="${x.toFixed(1)}" y="${globalY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(globalH, 0).toFixed(1)}"></rect>
        <rect class="cd-ops_bar is-card" x="${x.toFixed(1)}" y="${cardY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(cardH, 0).toFixed(1)}"></rect>
        <text class="cd-ops_xlabel" x="${cx.toFixed(1)}" y="${h - 8}" text-anchor="middle">${s.range}</text>
      </g>`;
    })
    .join("");

  mount.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="命中免計少收依區間">
    ${ticks}
    ${bars}
  </svg>`;

  const current = series.find((s) => s.range === routeMixState.range && s.ready);
  if (meta) {
    meta.textContent = current
      ? `單位 Deep · 目前 ${routeMixState.range} 合計 ${formatDeepShort(current.totalDeep, 2)}（${moneyUsd(current.totalUsd, 4)}）· 堆疊＝促銷類型`
      : "單位 Deep · 堆疊＝促銷類型（命中完全不計費／命中換存卡）";
  }

  bindOpsHover(mount, ".cd-ops_bar-group[data-range]", (el) => {
    const range = el.getAttribute("data-range");
    const s = series.find((x) => x.range === range);
    if (!s?.ready) return `<strong>${range}</strong><span>尚無資料</span>`;
    return `<strong>${range}</strong><span>完全不計費 ${formatDeepShort(s.globalDeep, 2)}</span><span>命中換存卡 ${formatDeepShort(s.cardDeep, 2)}</span><span>合計 ${formatDeepShort(s.totalDeep, 2)} · ${moneyUsd(s.totalUsd, 4)}</span>`;
  });
}

function rememberForgone(data) {
  if (!data?.ok || !data.forgone) return;
  const range = data.range || routeMixState.range;
  routeMixState.forgoneByRange[range] = data.forgone;
}

function renderRouteMix(data) {
  const meta = $("#routeMixMeta");
  const rows = $("#routeMixRows");
  const packNote = $("#routeMixPackNote");
  const forgoneRows = $("#forgoneHitRows");
  const reasons = $("#routeMixReasons");
  if (!rows) return;

  if (!data?.ok) {
    if (meta) meta.textContent = `讀取失敗：${data?.error || "unknown"}`;
    rows.innerHTML = `<tr><td colspan="7">—</td></tr>`;
    const hitEl = $("#opsHitRate");
    const hitSub = $("#opsHitRateSub");
    if (hitEl) hitEl.textContent = "—";
    if (hitSub) hitSub.textContent = "cache_tokens ÷ prompt_tokens · 真實權杖";
    const mixMount = $("#chartRouteMix");
    const burnMount = $("#chartPackBurn");
    if (mixMount) mixMount.innerHTML = `<div class="cd-ops_empty">讀取失敗</div>`;
    if (burnMount) burnMount.innerHTML = `<div class="cd-ops_empty">讀取失敗</div>`;
    return;
  }

  rememberForgone(data);
  const range = data.range || routeMixState.range;
  const src = data.sources || {};
  if (meta) {
    meta.textContent = `不對客 · 內部路由 · ${range} · logs ${src.consume_logs?.rows ?? 0} 列 · proxy ${data.request_mix?.source || "—"}`;
  }

  /** Honest hit% = Σ cache_tokens / Σ prompt_tokens (upstream hit/(hit+miss)). */
  const tokenHitPct = (hitTok, promptTok) => {
    const hit = Math.max(0, Number(hitTok) || 0);
    const prompt = Math.max(0, Number(promptTok) || 0);
    if (!(prompt > 0)) return null;
    return Math.min(100, (Math.min(hit, prompt) / prompt) * 100);
  };
  const fmtHitPct = (pct) => (pct == null || !Number.isFinite(pct) ? "—" : `${pct.toFixed(1)}%`);

  let sumHit = 0;
  let sumPrompt = 0;
  rows.innerHTML = "";
  (data.models || []).forEach((m) => {
    const hitTok = Number(m.cache_tokens || 0);
    const promptTok = Number(m.prompt_tokens || 0);
    sumHit += Math.max(0, hitTok);
    sumPrompt += Math.max(0, promptTok);
    const pct = tokenHitPct(hitTok, promptTok);
    const tr = document.createElement("tr");
    const short = modelShortId(m.id);
    tr.innerHTML = `<td><code>${escapeHtml(short)}</code><div class="cd-admin_note" style="margin:0">${escapeHtml(String(m.id ?? ""))}</div></td>
      <td>${Number(m.request_pct || 0).toFixed(1)}%</td>
      <td>${Number(m.token_pct || 0).toFixed(1)}%</td>
      <td title="cache_tokens ${hitTok} / prompt_tokens ${promptTok}">${fmtHitPct(pct)}</td>
      <td>${moneyUsd(m.est_burn_usd, 4)}</td>
      <td>${moneyUsd(m.pack_credit_usd, 0)}</td>
      <td>${moneyUsd(m.est_remaining_usd, 2)}</td>`;
    rows.appendChild(tr);
  });
  if (!(data.models || []).length) {
    rows.innerHTML = `<tr><td colspan="7">此區間尚無消耗紀錄</td></tr>`;
  }

  const apiHit = data.cache_hit;
  const overallPct =
    apiHit && apiHit.avg_rate_pct != null
      ? Number(apiHit.avg_rate_pct)
      : tokenHitPct(sumHit, sumPrompt);
  const hitTokShow =
    apiHit && apiHit.hit_tokens != null ? Number(apiHit.hit_tokens) : sumHit;
  const promptTokShow =
    apiHit && apiHit.prompt_tokens != null
      ? Number(apiHit.prompt_tokens)
      : sumPrompt;
  const hitEl = $("#opsHitRate");
  const hitSub = $("#opsHitRateSub");
  const rangeZh = data.range_label || hitRangeLabel(range);
  if (hitEl) hitEl.textContent = fmtHitPct(overallPct);
  if (hitSub) {
    hitSub.textContent =
      promptTokShow > 0
        ? `${rangeZh}平均 · ${hitTokShow.toLocaleString()} / ${promptTokShow.toLocaleString()} 輸入權杖`
        : "cache_tokens ÷ prompt_tokens · 真實權杖";
  }
  syncHitRangeButtons(range);

  if (packNote) {
    const p = data.economics?.pack || {};
    const t = data.totals || {};
    packNote.textContent = `共用 1× 池剩餘 ${moneyUsd(t.est_remaining_total_usd, 2)} · 1214 面額 ${moneyUsd(t.remaining_1214_face_usd, 2)} · Eco 面額 ${moneyUsd(t.remaining_eco_face_usd, 2)} · 月費 $${p.monthly_reset_usd ?? 14}`;
  }

  if (forgoneRows) {
    forgoneRows.innerHTML = "";
    const kinds = data.forgone?.by_kind || [];
    kinds.forEach((k) => {
      const tr = document.createElement("tr");
      const hitTok = k.hit_tokens != null ? k.hit_tokens : "—";
      tr.innerHTML = `<td>${escapeHtml(String(FORGONE_KIND_LABEL[k.kind] || k.kind || ""))}</td>
        <td>${k.rows ?? 0}</td>
        <td>${escapeHtml(String(hitTok))}</td>
        <td>${formatDeepShort(k.forgone_deep, 2)}</td>
        <td>${moneyUsd(k.forgone_usd, 4)}</td>`;
      forgoneRows.appendChild(tr);
    });
    const total = data.forgone || {};
    const tr = document.createElement("tr");
    tr.innerHTML = `<td><strong>合計</strong></td><td>—</td><td>—</td>
      <td><strong>${formatDeepShort(total.total_deep, 2)}</strong></td>
      <td><strong>${moneyUsd(total.total_usd, 4)}</strong></td>`;
    forgoneRows.appendChild(tr);
  }

  if (reasons) {
    const top = (data.request_mix?.top_reasons || [])
      .slice(0, 5)
      .map((r) => `${r.reason} (${r.count})`)
      .join(" · ");
    reasons.textContent = top
      ? `主要路由原因：${top}`
      : "尚無 proxy 路由原因統計（部署後隨流量累積）。";
  }

  renderRouteMixCharts(data);

  $all("[data-route-range]").forEach((btn) => {
    btn.setAttribute(
      "aria-pressed",
      String(btn.getAttribute("data-route-range") === range)
    );
  });
  syncHitRangeButtons(range);
}

async function fetchRouteMixRange(range, session, retried = false) {
  const url = new URL("/api/admin/route-mix", location.origin);
  url.searchParams.set("range", range);
  const res = await fetch(url.toString(), {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${session.accessToken}`,
      "New-Api-User": String(session.userId),
    },
    credentials: "include",
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !retried && loadConsoleSession()) {
    try {
      const next = await refreshAccessToken();
      return fetchRouteMixRange(range, next, true);
    } catch {
      /* fall through */
    }
  }
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `route-mix ${res.status}`);
  }
  return data;
}

/** API-230: OD concurrency + server health detectors */
async function fetchAdminDetectors(session, retried = false) {
  const res = await fetch("/api/admin/detectors", {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${session.accessToken}`,
      "New-Api-User": String(session.userId),
    },
    credentials: "include",
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !retried && loadConsoleSession()) {
    try {
      const next = await refreshAccessToken();
      return fetchAdminDetectors(next, true);
    } catch {
      /* fall through */
    }
  }
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `detectors ${res.status}`);
  }
  return data;
}

function renderDetectors(data) {
  const c = data?.concurrency || {};
  const metric = $("#opsConcurrency");
  const sub = $("#opsConcurrencySub");
  const note = $("#opsConcurrencyNote");
  const meter = $("#opsConcurrencyMeter");
  const bar = $("#opsConcurrencyBar");
  const active = Number(c.active) || 0;
  const max = Number(c.max) || 0;
  const waiting = Number(c.waiting) || 0;
  const level = c.level || "unknown";
  const limit = Number(c.limit ?? c.max ?? c.od_account_limit ?? 20) || 20;
  const softMax = Number(c.soft_admit_max) || 0;
  const unknown = level === "unknown" || c.active == null;
  if (metric) {
    metric.textContent = unknown ? `— / ${limit}` : `${active} / ${limit}`;
  }
  if (sub) {
    if (unknown) {
      sub.textContent = `OD 帳號並行上限 ${limit} · 讀數未知`;
    } else {
      const waitBit = waiting > 0 ? ` · 閘道排隊 ${waiting}` : "";
      const softBit = softMax > 0 ? ` · 軟門檻 ${softMax}` : "";
      sub.textContent = `全站共用 OD 帳號並行上限 ${limit}${waitBit}${softBit}`;
    }
  }
  if (note) {
    const label = c.label || "—";
    note.textContent = `${label}${c.note ? ` · ${c.note}` : ""}`;
  }
  if (meter && bar) {
    meter.dataset.level = level;
    const pct = unknown
      ? 0
      : Math.min(100, Math.round((active / limit) * 1000) / 10);
    bar.style.width = `${pct}%`;
  }

  const health = $("#opsHealth");
  const healthSub = $("#opsHealthSub");
  if (health) {
    health.innerHTML = "";
    const services = data?.server?.services || [];
    if (!services.length) {
      const el = document.createElement("span");
      el.dataset.ok = "unknown";
      el.innerHTML = `<i></i>server · unknown`;
      health.appendChild(el);
    } else {
      services.forEach((s) => {
        const el = document.createElement("span");
        const st = s.state || (s.ok ? "ok" : "down");
        el.dataset.ok = st;
        const ms =
          typeof s.ms === "number" && s.name !== "opcpay" ? ` · ${s.ms}ms` : "";
        el.innerHTML = `<i></i>${escapeHtml(s.label || s.name)} · ${escapeHtml(st)}${ms}`;
        health.appendChild(el);
      });
    }
  }
  if (healthSub) {
    const overall = data?.server?.overall || "unknown";
    healthSub.textContent = `overall · ${overall} · routing / new-api / opcpay / caddy`;
  }

  const uc = data?.upstream_channels || {};
  const ucMetric = $("#opsUpstreamChannels");
  const ucSub = $("#opsUpstreamChannelsSub");
  const ucNote = $("#opsUpstreamChannelsNote");
  const ucList = $("#opsUpstreamChannelsList");
  if (ucMetric) {
    const active = Number(uc.active) || 0;
    const total = Number(uc.total) || 0;
    ucMetric.textContent = total ? `${active} / ${total}` : "—";
  }
  if (ucSub) {
    const exh = Number(uc.exhausted) || 0;
    ucSub.textContent = exh
      ? `作用中 ${Number(uc.active) || 0} · 額度耗盡 ${exh}`
      : (uc.label || "賬號池狀態");
  }
  if (ucNote) {
    ucNote.textContent = uc.note || uc.label || "—";
  }
  if (ucList) {
    ucList.innerHTML = "";
    const channels = Array.isArray(uc.channels) ? uc.channels : [];
    if (!channels.length) {
      const el = document.createElement("span");
      el.dataset.ok = "unknown";
      el.innerHTML = `<i></i>channels · unknown`;
      ucList.appendChild(el);
    } else {
      channels.forEach((ch) => {
        const el = document.createElement("span");
        const st = ch.state || "unknown";
        const level = ch.level || (st === "active" ? "ok" : "down");
        el.dataset.ok = level === "ok" ? "ok" : level === "down" ? "down" : "unknown";
        const pri = ch.priority != null ? ` · p${ch.priority}` : "";
        const prov = ch.provider ? `${ch.provider}/` : "";
        el.innerHTML = `<i></i>${escapeHtml(prov)}ch${escapeHtml(String(ch.id))} · ${escapeHtml(st)}${pri}`;
        el.title = escapeHtml(String(ch.reason || ch.name || ""));
        ucList.appendChild(el);
      });
    }
  }
}

/** Ignore stale overlapping detector responses (boot + setTab + refresh). */
let detectorsSeq = 0;

async function refreshDetectors() {
  const session = loadConsoleSession();
  if (!session?.accessToken) return;
  const seq = ++detectorsSeq;
  try {
    const data = await fetchAdminDetectors(session);
    if (seq !== detectorsSeq) return;
    renderDetectors(data);
  } catch (e) {
    if (seq !== detectorsSeq) return;
    const msg = e.message || String(e);
    const health = $("#opsHealth");
    if (health) {
      health.innerHTML = "";
      const el = document.createElement("span");
      el.dataset.ok = "down";
      el.innerHTML = `<i></i>偵測器 · ${escapeHtml(msg)}`;
      health.appendChild(el);
    }
    if ($("#opsHealthSub")) {
      $("#opsHealthSub").textContent =
        "overall · 讀取失敗 · routing / new-api / opcpay / caddy";
    }
    if ($("#opsConcurrency")) $("#opsConcurrency").textContent = "—";
    if ($("#opsConcurrencySub")) {
      $("#opsConcurrencySub").textContent = "讀取失敗";
    }
    if ($("#opsConcurrencyNote")) {
      $("#opsConcurrencyNote").textContent = `讀取失敗：${msg}`;
    }
    if ($("#opsConcurrencyMeter")) {
      $("#opsConcurrencyMeter").dataset.level = "unknown";
    }
    if ($("#opsConcurrencyBar")) {
      $("#opsConcurrencyBar").style.width = "0%";
    }
    if ($("#opsUpstreamChannels")) $("#opsUpstreamChannels").textContent = "—";
    if ($("#opsUpstreamChannelsSub")) {
      $("#opsUpstreamChannelsSub").textContent = "讀取失敗";
    }
    if ($("#opsUpstreamChannelsNote")) {
      $("#opsUpstreamChannelsNote").textContent = `讀取失敗：${msg}`;
    }
    if ($("#opsUpstreamChannelsList")) {
      $("#opsUpstreamChannelsList").innerHTML = "";
    }
  }
}



async function prefetchForgoneRanges(session, primaryRange) {
  if (routeMixState.seriesLoading) return;
  const missing = ROUTE_MIX_RANGES.filter(
    (r) => r !== primaryRange && !routeMixState.forgoneByRange[r]
  );
  if (!missing.length) {
    renderForgoneRangeChart();
    return;
  }
  routeMixState.seriesLoading = true;
  try {
    const results = await Promise.all(
      missing.map(async (r) => {
        try {
          return await fetchRouteMixRange(r, session);
        } catch {
          return null;
        }
      })
    );
    results.forEach((data) => {
      if (data) rememberForgone(data);
    });
    renderForgoneRangeChart();
  } finally {
    routeMixState.seriesLoading = false;
  }
}

async function loadRouteMix(range) {
  if (range) routeMixState.range = range;
  if (routeMixState.loading) return;
  routeMixState.loading = true;
  const meta = $("#routeMixMeta");
  if (meta) meta.textContent = `不對客 · 內部路由 · ${routeMixState.range} · 讀取中…`;
  try {
    const session = loadConsoleSession();
    if (!session) throw new Error("login_required");
    const data = await fetchRouteMixRange(routeMixState.range, session);
    renderRouteMix(data);
    void prefetchForgoneRanges(session, routeMixState.range);
  } catch (e) {
    renderRouteMix({ ok: false, error: e.message || String(e) });
  } finally {
    routeMixState.loading = false;
  }
}

function renderOps(pricing, source) {
  const active = mockState.campaigns.find((c) => c.status === "active") || null;
  const paid = financeState.orders.filter((o) => o.status === "paid");
  const deepSold = paid.reduce((s, o) => s + (Number(o.deep) || 0), 0);
  const userCount = usersState.total || usersState.items.length || "—";
  $("#opsBalance").textContent = String(userCount);
  $("#opsBalanceSub").textContent = "註冊用戶（New API live）";
  $("#opsSellable").textContent = formatDeepShort(deepSold, 0);
  $("#opsSellableSub").textContent = "Finance 已付 Deep（live orders）";

  // API-230: server state + OD concurrency filled by refreshDetectors()
  if ($("#opsHealth") && !$("#opsHealth").children.length) {
    $("#opsHealth").innerHTML =
      '<span data-ok="unknown"><i></i>服務 · 讀取中</span>';
  }

  const campEl = $("#opsCampaign");
  if (active) {
    campEl.textContent = `${active.badge_label} · ${active.name}`;
  } else {
    campEl.textContent = "無進行中活動";
  }

  const tbody = $("#opsRedemptions");
  tbody.innerHTML = "";
  (redeemState.items.length ? redeemState.items : mockState.redemptions)
    .slice(0, 5)
    .forEach((r) => {
      const tr = document.createElement("tr");
      const deep = r.deep != null ? r.deep : Number(r.quota_usd || 0) / USD_PER_DEEP;
      tr.innerHTML = `<td><code>${escapeHtml(String(r.code ?? ""))}</code></td><td>${escapeHtml(formatDeepShort(deep, 0))}</td><td>${escapeHtml(String(r.status ?? ""))}</td><td>${escapeHtml(String(r.used_by || "—"))}</td>`;
      tbody.appendChild(tr);
    });

  const lang = document.documentElement.lang || "zh-Hant";
  if ($("#priceHeadline")) {
    $("#priceHeadline").textContent = headlineFor(lang, pricing);
  }
  if ($("#priceAmount")) {
    $("#priceAmount").textContent = money(pricing.standard.input_miss, 3);
  }
  if ($("#priceMiss")) {
    $("#priceMiss").textContent = `輸入（未命中）· ${money(pricing.standard.input_miss, 3)} / 1M`;
  }
  if ($("#priceHit")) {
    $("#priceHit").textContent = `輸入（命中）· ${money(pricing.standard.input_cache_hit, 4)} / 1M`;
  }
  if ($("#priceOut")) {
    $("#priceOut").textContent = `輸出 · ${money(pricing.standard.output, 2)} / 1M`;
  }
  const badge = $("#priceBadge");
  if (badge) {
    if (pricing.active_campaign) {
      badge.hidden = false;
      badge.textContent = pricing.active_campaign.badge_label;
    } else if (active) {
      badge.hidden = false;
      badge.textContent = active.badge_label;
    } else {
      badge.hidden = true;
    }
  }
  if ($("#pricingSource")) {
    $("#pricingSource").textContent = `定價來源：${source}`;
  }
  fillPricingForm(pricing);
  applyPricingToDom(pricing);
}

function renderCampaigns() {
  const tbody = $("#campaignRows");
  tbody.innerHTML = "";
  mockState.campaigns.forEach((c) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${escapeHtml(String(c.name ?? ""))}</td><td>${escapeHtml(String(c.template ?? ""))}</td><td>${escapeHtml(String(c.badge_label ?? ""))}</td><td>${escapeHtml(String(c.status ?? ""))}</td><td>${escapeHtml(String(c.promo_group_ratio ?? "—"))}</td>
      <td><button type="button" class="cd-admin_btn cd-admin_btn--ghost" data-activate="${escapeHtml(String(c.id ?? ""))}">${c.status === "active" ? "下架" : "啟用"}</button></td>`;
    tbody.appendChild(tr);
  });
  tbody.querySelectorAll("[data-activate]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-activate");
      mockState.campaigns.forEach((c) => {
        if (c.id === id) {
          c.status = c.status === "active" ? "ended" : "active";
        } else if (c.status === "active") {
          c.status = "ended";
        }
      });
      renderCampaigns();
      void refreshAdminSurface();
    });
  });

  const sel = $("#campaignTemplate");
  sel.innerHTML = "";
  mockState.templates.forEach((t) => {
    const opt = document.createElement("option");
    opt.value = t.id;
    opt.textContent = t.label;
    sel.appendChild(opt);
  });
}

function renderVault() {
  const tbody = $("#vaultRows");
  tbody.innerHTML = "";
  mockState.vault.forEach((v) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${escapeHtml(String(v.slot ?? ""))}</td><td>${escapeHtml(String(v.label ?? ""))}</td><td class="cd-admin_masked">${escapeHtml(String(v.key_masked ?? ""))}</td><td>${escapeHtml(String(v.status ?? ""))}</td><td>${escapeHtml(String(v.last_health ?? ""))}</td><td>${v.has_password ? "yes" : "no"}</td>`;
    tbody.appendChild(tr);
  });
}

async function loadPromos() {
  const meta = $("#promoMeta");
  try {
    const data = await payAdminFetch("/admin/promos");
    promoState.items = Array.isArray(data.items) ? data.items : [];
    if (meta) {
      meta.textContent = `sidecar · ${data.total ?? promoState.items.length} 共用碼 · 每帳號一次`;
    }
    renderPromos();
  } catch (e) {
    if (meta) meta.textContent = `load failed: ${e.message || e}`;
  }
}

function renderPromos() {
  const tbody = $("#promoRows");
  if (!tbody) return;
  tbody.innerHTML = "";
  const rows = promoState.items;
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="5">尚無共用兌換碼</td></tr>`;
    return;
  }
  rows.forEach((r) => {
    const tr = document.createElement("tr");
    const used = Number(r.used_count) || 0;
    const max = Number(r.max_uses) || 0;
    const canRevoke = r.status === "active";
    tr.innerHTML = `<td><code>${escapeHtml(String(r.code ?? ""))}</code></td><td>${escapeHtml(formatDeepShort(r.deep, 2))}</td><td>${escapeHtml(`${used}/${max}`)}</td><td>${escapeHtml(String(r.status ?? ""))}</td>
      <td>${canRevoke ? `<button type="button" class="cd-admin_btn cd-admin_btn--ghost" data-promo-revoke="${escapeHtml(String(r.code ?? ""))}">撤銷</button>` : "—"}</td>`;
    tbody.appendChild(tr);
  });
  tbody.querySelectorAll("[data-promo-revoke]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const code = btn.getAttribute("data-promo-revoke");
      try {
        await payAdminFetch(`/admin/promos/${encodeURIComponent(code)}/revoke`, {
          method: "POST",
          body: {},
        });
        await loadPromos();
      } catch (e) {
        const meta = $("#promoMeta");
        if (meta) meta.textContent = `撤銷失敗：${e.message || e}`;
      }
    });
  });
}

async function loadRedemptions() {
  const meta = $("#redeemMeta");
  try {
    const data = await payAdminFetch("/admin/redemptions", {
      query: { p: 1, page_size: 50 },
    });
    redeemState.items = Array.isArray(data.items) ? data.items : [];
    if (meta) meta.textContent = `New API · ${data.total ?? redeemState.items.length} 一次性碼`;
    renderRedemptions();
  } catch (e) {
    if (meta) meta.textContent = `load failed: ${e.message || e}`;
  }
}

function renderRedemptions() {
  const tbody = $("#redeemRows");
  if (!tbody) return;
  tbody.innerHTML = "";
  const rows = redeemState.items;
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="5">尚無一次性兌換碼</td></tr>`;
    return;
  }
  rows.forEach((r) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td><code>${escapeHtml(String(r.code ?? ""))}</code></td><td>${escapeHtml(formatDeepShort(r.deep, 0))}</td><td>${escapeHtml(String(r.status ?? ""))}</td><td>${escapeHtml(String(r.used_by || "—"))}</td>
      <td>${r.status === "unused" ? `<button type="button" class="cd-admin_btn cd-admin_btn--ghost" data-revoke="${escapeHtml(String(r.id ?? ""))}">撤銷</button>` : "—"}</td>`;
    tbody.appendChild(tr);
  });
  tbody.querySelectorAll("[data-revoke]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-revoke");
      try {
        await payAdminFetch(`/admin/redemptions/${id}/revoke`, { method: "POST", body: {} });
        await loadRedemptions();
      } catch (e) {
        const meta = $("#redeemMeta");
        if (meta) meta.textContent = `撤銷失敗：${e.message || e}`;
      }
    });
  });
}

async function tryHydrateFromBff() {
  // Do not write #bffStatus — boot() owns that pill for admin/root identity.
  if (!BFF) return false;
  try {
    const summary = await bff("/api/admin/ops/summary");
    if (summary?.recent_redemptions) {
      mockState.redemptions = summary.recent_redemptions;
    }
    if (summary?.active_campaign) {
      /* keep */
    }
    const camps = await bff("/api/admin/campaigns");
    if (camps?.data) mockState.campaigns = camps.data;
    const vault = await bff("/api/admin/vault/suppliers");
    if (vault?.data) mockState.vault = vault.data;
    const tpls = await bff("/api/admin/campaigns/templates");
    if (tpls?.data) mockState.templates = tpls.data;
    return true;
  } catch {
    return false;
  }
}

function siteAdminHeaders() {
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  try {
    const tok = localStorage.getItem(SITE_ADMIN_TOKEN_KEY);
    if (tok) {
      headers.Authorization = `Bearer ${tok}`;
      headers["X-CD-Admin-Token"] = tok;
    }
  } catch {
    /* ignore */
  }
  // Prefer New API admin session when no site-admin token (same as providers PUT).
  if (!headers.Authorization) {
    const session = loadConsoleSession();
    if (session?.accessToken) {
      headers.Authorization = `Bearer ${session.accessToken}`;
      if (session.userId) headers["New-Api-User"] = String(session.userId);
    }
  }
  return headers;
}

function fillPricingForm(pricing) {
  if (!pricing?.standard) return;
  if ($("#priceEditRatio")) {
    $("#priceEditRatio").value = String(pricing.standard.group_ratio ?? "");
  }
  if ($("#priceEditMiss")) {
    $("#priceEditMiss").value = String(pricing.standard.input_miss ?? "");
  }
  if ($("#priceEditPromoRatio")) {
    $("#priceEditPromoRatio").value = String(pricing.promo?.group_ratio ?? "");
  }
}

async function putPricing(partial, retried = false) {
  const res = await fetch(PRICING_API_URL, {
    method: "PUT",
    headers: siteAdminHeaders(),
    credentials: "same-origin",
    body: JSON.stringify({ ...partial, force_billing_sync: true }),
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 && !retried && loadConsoleSession()) {
    try {
      await refreshAccessToken();
      return putPricing(partial, true);
    } catch {
      /* fall through */
    }
  }
  if (!res.ok) throw new Error(body.error || `pricing ${res.status}`);
  return body;
}

async function syncPricingOnly(retried = false) {
  const res = await fetch(`${PRICING_API_URL}/sync`, {
    method: "POST",
    headers: siteAdminHeaders(),
    credentials: "same-origin",
    body: "{}",
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 && !retried && loadConsoleSession()) {
    try {
      await refreshAccessToken();
      return syncPricingOnly(true);
    } catch {
      /* fall through */
    }
  }
  if (!res.ok) throw new Error(body.error || `pricing-sync ${res.status}`);
  return body;
}

function fillSiteConfigForm(cfg) {
  if (!cfg) return;
  const a = cfg.announcement || {};
  const p = cfg.promo || {};
  const en = $("#annEnabled");
  if (en) en.checked = Boolean(a.enabled);
  if ($("#annZh")) $("#annZh").value = a.text_zh || "";
  if ($("#annEn")) $("#annEn").value = a.text_en || "";
  if ($("#annLink")) $("#annLink").value = a.link || "";
  if ($("#annSev")) $("#annSev").value = a.severity || "info";
  if ($("#promoHitFree")) $("#promoHitFree").checked = Boolean(p.cacheHitFree);
  if ($("#promoLabel")) $("#promoLabel").value = p.label || "命中完全不計費";
  if ($("#promoLabelEn")) $("#promoLabelEn").value = p.label_en || "Cache hits free";
  const welcomeEl = $("#welcomeDeepInput");
  if (welcomeEl) {
    const n = Number(cfg.welcome_deep);
    welcomeEl.value = Number.isFinite(n) && n > 0 ? String(n) : "1";
  }
}

async function putSiteConfig(partial, retried = false) {
  const res = await fetch(SITE_CONFIG_URL, {
    method: "PUT",
    headers: siteAdminHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(partial),
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 && !retried && loadConsoleSession()) {
    try {
      await refreshAccessToken();
      return putSiteConfig(partial, true);
    } catch {
      /* fall through */
    }
  }
  if (!res.ok) throw new Error(body.error || `site-config ${res.status}`);
  return body;
}

async function hydrateSiteConfig() {
  try {
    const cfg = await fetchSiteConfig();
    fillSiteConfigForm(cfg);
    renderPromoCopy(cfg);
    return cfg;
  } catch (e) {
    if ($("#siteConfigResult")) {
      $("#siteConfigResult").textContent = `讀取失敗：${e.message}`;
    }
    return null;
  }
}

/** Cheap post-mutation refresh — no re-auth / no full boot() re-entry. */
async function refreshAdminSurface() {
  await tryHydrateFromBff();
  const siteCfg = await hydrateSiteConfig();
  const pricingUrls = [];
  if (BFF) pricingUrls.push(`${BFF}/api/public/pricing`);
  pricingUrls.push("/api/public/pricing");
  pricingUrls.push("/volt/pricing.json");
  let { pricing, source } = await loadPublicPricing({ urls: pricingUrls });
  pricing = applyPromoPricing(siteCfg, pricing) || pricing;
  renderOps(pricing, source);
  renderCampaigns();
  renderVault();
  renderPromoCopy(siteCfg);
}

async function boot() {
  // Cold-start: renew 15m access JWT via HttpOnly refresh cookie (same as console API-123).
  // clearApiSession only inside bootSessionRefresh when refresh fails and access already expired.
  if (loadConsoleSession()) {
    try {
      await bootSessionRefresh();
    } catch {
      /* expired + refresh failed → gate below */
    }
  }
  const access = await assertAdminAccess();
  if (!access.ok) {
    showAdminGate(access.message || "Admin 僅限 New API admin／root。");
    document.getElementById("adminGateRetry")?.addEventListener("click", () => {
      location.reload();
    });
    return;
  }
  showAdminApp();
  const pill = $("#bffStatus");
  if (pill) {
    pill.textContent = access.isRoot
      ? `root · ${access.username || access.id}`
      : `admin · ${access.username || access.id}`;
  }

  // Panel UI immediately after gate (no fetches). Tab-specific extras below.
  applyInitialTab({ load: false });

  // Initial data loads only after gate — wireTabs/wireFinance bind-only beforehand.
  loadFinanceOrders();
  await tryHydrateFromBff();
  const siteCfg = await hydrateSiteConfig();
  const pricingUrls = [];
  if (BFF) pricingUrls.push(`${BFF}/api/public/pricing`);
  pricingUrls.push("/api/public/pricing");
  pricingUrls.push("/volt/pricing.json");
  let { pricing, source } = await loadPublicPricing({ urls: pricingUrls });
  pricing = applyPromoPricing(siteCfg, pricing) || pricing;
  await Promise.all([
    mergeLiveOpcPayOrders().catch(() => {}),
    loadUsers().catch(() => {}),
    loadRedemptions().catch(() => {}),
    loadRouteMix().catch(() => {}),
    loadProviders().catch(() => {}),
    refreshDetectors().catch(() => {}),
  ]);
  renderOps(pricing, source);
  renderCampaigns();
  renderVault();
  renderRedemptions();
  renderPromoCopy(siteCfg);
  renderFinance();
  // Tabs not covered by the boot Promise.all above.
  const tab = (location.hash || "#users").replace("#", "") || "users";
  if (tab === "usage") void loadUsageBoard();
  if (tab === "redeem") void loadPromos();
  if (tab === "invite") {
    void loadInviteProgram();
    void loadSignupInvites();
  }
}

function wireForms() {
  $("#announceForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const partial = {
      announcement: {
        enabled: fd.get("enabled") === "on",
        text_zh: String(fd.get("text_zh") || ""),
        text_en: String(fd.get("text_en") || ""),
        link: String(fd.get("link") || ""),
        severity: String(fd.get("severity") || "info"),
      },
    };
    try {
      const res = await putSiteConfig(partial);
      fillSiteConfigForm(res);
      renderPromoCopy(res);
      if ($("#siteConfigResult")) {
        $("#siteConfigResult").textContent = `公告已儲存 · ${res.updated_at || "ok"}`;
      }
      document.dispatchEvent(new CustomEvent("cd:site-config", { detail: res }));
    } catch (err) {
      if ($("#siteConfigResult")) {
        $("#siteConfigResult").textContent = `儲存失敗：${err.message}`;
      }
    }
  });

  $("#promoForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const partial = {
      promo: {
        cacheHitFree: fd.get("cacheHitFree") === "on",
        label: String(fd.get("label") || "命中完全不計費"),
        label_en: String(fd.get("label_en") || "Cache hits free"),
        force_billing_sync: true,
      },
    };
    try {
      const res = await putSiteConfig(partial);
      fillSiteConfigForm(res);
      renderPromoCopy(res);
      const sync = res.billing_sync;
      const syncNote = sync
        ? sync.ok
          ? ` · billing ${sync.detail}`
          : ` · billing pending: ${sync.detail || "override written"}`
        : "";
      if ($("#siteConfigResult")) {
        $("#siteConfigResult").textContent = `優惠已儲存 · hitFree=${res.promo?.cacheHitFree}${syncNote}`;
      }
      document.dispatchEvent(new CustomEvent("cd:site-config", { detail: res }));
      void refreshAdminSurface();
    } catch (err) {
      if ($("#siteConfigResult")) {
        $("#siteConfigResult").textContent = `儲存失敗：${err.message}`;
      }
    }
  });

  $("#welcomeDeepForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const n = Number(fd.get("welcome_deep"));
    const resultEl = $("#welcomeDeepResult");
    if (!(Number.isFinite(n) && n > 0)) {
      if (resultEl) resultEl.textContent = "請輸入大於 0 的 Deep 數量";
      return;
    }
    try {
      const res = await putSiteConfig({ welcome_deep: n });
      fillSiteConfigForm(res);
      if (resultEl) {
        resultEl.textContent = `Welcome Deep 已儲存 · ${res.welcome_deep} Deep · 僅新註冊生效 · ${res.updated_at || "ok"}`;
      }
      document.dispatchEvent(new CustomEvent("cd:site-config", { detail: res }));
    } catch (err) {
      if (resultEl) resultEl.textContent = `儲存失敗：${err.message}`;
    }
  });

  $("#pricingForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const standardRatio = Number(fd.get("standard_group_ratio"));
    const standardMiss = Number(fd.get("standard_input_miss"));
    const promoRatio = Number(fd.get("promo_group_ratio"));
    const partial = {
      standard: {},
      promo: {},
      force_billing_sync: true,
    };
    if (Number.isFinite(standardRatio) && standardRatio > 0) {
      partial.standard.group_ratio = standardRatio;
    } else if (Number.isFinite(standardMiss) && standardMiss > 0) {
      partial.standard.input_miss = standardMiss;
    }
    if (Number.isFinite(promoRatio) && promoRatio > 0) {
      partial.promo.group_ratio = promoRatio;
    }
    if (!Object.keys(partial.standard).length) delete partial.standard;
    if (!Object.keys(partial.promo).length) delete partial.promo;
    try {
      const res = await putPricing(partial);
      const p = res.pricing || res;
      const syncNote = res.billing_sync
        ? res.billing_sync.ok
          ? ` · GroupRatio ok`
          : ` · GroupRatio: ${res.billing_sync.detail || "failed"}`
        : "";
      if ($("#pricingSaveResult")) {
        $("#pricingSaveResult").textContent = `已儲存 · miss $${p.standard?.input_miss}${syncNote}`;
      }
      renderOps(p, "network");
      document.dispatchEvent(new CustomEvent("cd:pricing", { detail: { pricing: p, source: "network" } }));
    } catch (err) {
      if ($("#pricingSaveResult")) {
        $("#pricingSaveResult").textContent = `儲存失敗：${err.message}`;
      }
    }
  });

  $("#priceSyncOnly")?.addEventListener("click", async () => {
    try {
      const res = await syncPricingOnly();
      if ($("#pricingSaveResult")) {
        $("#pricingSaveResult").textContent = res.billing_sync?.ok
          ? `GroupRatio 已重同步 · ${res.billing_sync.detail || "ok"}`
          : `同步失敗：${res.billing_sync?.detail || res.error || "unknown"}`;
      }
      if (res.pricing) renderOps(res.pricing, "network");
    } catch (err) {
      if ($("#pricingSaveResult")) {
        $("#pricingSaveResult").textContent = `同步失敗：${err.message}`;
      }
    }
  });

  $("#campaignForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const template = String(fd.get("template"));
    const tpl = mockState.templates.find((t) => t.id === template);
    const body = {
      name: String(fd.get("name") || tpl?.label || "Campaign"),
      template,
      badge_label: String(fd.get("badge_label") || tpl?.defaults.badge_label || ""),
      starts_at: String(fd.get("starts_at")),
      ends_at: String(fd.get("ends_at")),
      promo_group_ratio: Number(fd.get("promo_group_ratio") || 0.45),
      message: String(fd.get("message") || tpl?.defaults.message || ""),
      activate: fd.get("activate") === "on",
    };
    try {
      const created = await bff("/api/admin/campaigns", {
        method: "POST",
        body: JSON.stringify(body),
      });
      mockState.campaigns.unshift(created);
    } catch {
      mockState.campaigns.unshift({
        id: `camp_${Date.now()}`,
        status: body.activate ? "active" : "draft",
        ...body,
      });
    }
    e.target.reset();
    renderCampaigns();
    void refreshAdminSurface();
  });

  $("#notifyForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const type = String(fd.get("audience_type"));
    const idsRaw = String(fd.get("audience_ids") || "").trim();
    const payload = {
      audience: {
        type,
        ids: idsRaw ? idsRaw.split(/[,\s]+/).filter(Boolean) : undefined,
      },
      title: String(fd.get("title")),
      body: String(fd.get("body")),
      severity: String(fd.get("severity") || "info"),
      confirm_broadcast: type === "all",
    };
    if (/sk-[a-zA-Z0-9]/i.test(payload.body) || /sk-[a-zA-Z0-9]/i.test(payload.title)) {
      $("#notifyResult").textContent = "拒絕：訊息不可含 sk- 密鑰。";
      return;
    }
    const key = `admin-ui-${Date.now()}`;
    try {
      const res = await bff("/api/admin/notify/send", {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify(payload),
      });
      $("#notifyResult").textContent = `已送出 · ${res.id} · ~${res.delivered_estimate}`;
    } catch (err) {
      mockState.inboxPreview.unshift({
        id: `msg_${Date.now()}`,
        ...payload,
        created_at: new Date().toISOString(),
      });
      $("#notifyResult").textContent = `本地 mock 佇列 · ${err.message}`;
    }
  });

  // Shared promo create — distinct id from site-config #promoForm (cache-hit free).
  $("#sharedPromoForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const code = String(fd.get("code") || "").trim();
    const deep = Number(fd.get("deep"));
    const max_uses = Number(fd.get("max_uses") || fd.get("maxUses"));
    const name = String(fd.get("name") || "").trim();
    const note = String(fd.get("note") || "").trim();
    const meta = $("#promoMeta");
    if (!code) {
      if (meta) meta.textContent = "請輸入碼字串";
      return;
    }
    if (!(deep > 0) || !(max_uses >= 1)) {
      if (meta) meta.textContent = "面額 Deep 與總次數須為正數";
      return;
    }
    try {
      const res = await payAdminFetch("/admin/promos", {
        method: "POST",
        body: { code, deep, max_uses, name, note },
      });
      if (meta) {
        meta.textContent = `已建立共用碼 ${res.promo?.code || code} · ${formatDeepShort(deep, 2)} × ${max_uses}`;
      }
      e.target.reset();
      if ($("#pDeep")) $("#pDeep").value = "5";
      if ($("#pMaxUses")) $("#pMaxUses").value = "100";
      await loadPromos();
    } catch (err) {
      if (meta) meta.textContent = `建立失敗：${err.message || err}`;
    }
  });

  $("#redeemForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const deep = Number(fd.get("deep"));
    const count = Number(fd.get("count") || 1);
    const name = String(fd.get("name") || fd.get("note") || "cd").slice(0, 20);
    const meta = $("#redeemMeta");
    try {
      const res = await payAdminFetch("/admin/redemptions", {
        method: "POST",
        body: { deep, count, name, note: String(fd.get("note") || "") },
      });
      if (meta) {
        meta.textContent = `已建立 ${res.count || count} 碼 · ${formatDeepShort(deep, 0)} 面額`;
      }
      e.target.reset();
      if ($("#rDeep")) $("#rDeep").value = "50";
      if ($("#rName")) $("#rName").value = "cd";
      await loadRedemptions();
    } catch (err) {
      if (meta) meta.textContent = `建立失敗：${err.message || err}`;
    }
  });

  $("#vaultForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const slot = String(fd.get("slot"));
    const api_key = String(fd.get("api_key") || "");
    const body = {
      label: String(fd.get("label")),
      api_key: api_key || undefined,
      password: String(fd.get("password") || "") || undefined,
      failover_priority: Number(fd.get("failover_priority") || 1),
    };
    try {
      const meta = await bff(`/api/admin/vault/suppliers/${slot}`, {
        method: "PUT",
        body: JSON.stringify(body),
      });
      const idx = mockState.vault.findIndex((v) => v.slot === slot);
      if (idx >= 0) mockState.vault[idx] = meta;
      else mockState.vault.push(meta);
    } catch {
      const masked =
        api_key.length > 6
          ? `${api_key.slice(0, 3)}••••••${api_key.slice(-4)}`
          : "sk-••••••••";
      const idx = mockState.vault.findIndex((v) => v.slot === slot);
      const meta = {
        slot,
        label: body.label,
        status: api_key ? "ready" : "empty",
        key_masked: api_key ? masked : "—",
        has_password: Boolean(body.password),
        last_health: "unknown",
        failover_priority: body.failover_priority,
        updated_at: new Date().toISOString(),
        rotated_at: api_key ? new Date().toISOString() : null,
      };
      if (idx >= 0) mockState.vault[idx] = meta;
      else mockState.vault.push(meta);
    }
    e.target.reset();
    renderVault();
    $("#vaultNote").textContent = "已寫入（回應僅含掩碼；明文不會回傳前端）。";
  });
}

function closeUserDrawer() {
  const drawer = $("#userDrawer");
  if (!drawer) return;
  drawer.hidden = true;
  drawer.setAttribute("aria-hidden", "true");
}

function syncUserUsageRangeButtons() {
  $all("[data-user-usage-range]").forEach((btn) => {
    const on = btn.getAttribute("data-user-usage-range") === usersState.usageRange;
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.classList.toggle("is-current", on);
  });
}

function formatUsageWhen(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("zh-TW", {
      timeZone: "Asia/Taipei",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  } catch {
    return String(iso).slice(0, 19);
  }
}

function renderUserUsage(data) {
  const meta = $("#userUsageMeta");
  const summary = $("#userUsageSummary");
  const splitRows = $("#userRouteSplitRows");
  const tbody = $("#userUsageRows");
  const empty = $("#userUsageEmpty");
  syncUserUsageRangeButtons();

  if (!data || !data.ok) {
    if (meta) meta.textContent = `不對客 · ${usersState.usageRange} · ${data?.error || "無資料"}`;
    if (summary) summary.innerHTML = "";
    if (splitRows) splitRows.innerHTML = `<tr><td colspan="5" class="cd-admin_note">—</td></tr>`;
    if (tbody) tbody.innerHTML = "";
    if (empty) empty.hidden = false;
    return;
  }

  const s = data.summary || {};
  const hitRate =
    s.cache_hit_rate != null ? `${s.cache_hit_rate}%` : "—";
  if (meta) {
    meta.textContent = `不對客 · 內部路由 · ${data.range} · ${s.requests || 0} 筆 · New API model_name`;
  }
  if (summary) {
    summary.innerHTML = `
      <dt>請求</dt><dd>${escapeHtml(String(s.requests ?? 0))}</dd>
      <dt>權杖</dt><dd>${escapeHtml(Number(s.tokens || 0).toLocaleString("zh-TW"))}</dd>
      <dt>消耗 Deep</dt><dd>${escapeHtml(formatDeepShort(s.spent_deep, 4))}</dd>
      <dt>快取命中／未命中</dt><dd>${escapeHtml(String(s.cache_hit_rows ?? 0))} / ${escapeHtml(String(s.cache_miss_rows ?? 0))}（權杖命中率 ${escapeHtml(hitRate)}）</dd>`;
  }

  const split = data.route_split || {};
  if (splitRows) {
    splitRows.innerHTML = "";
    for (const key of ["flash", "eco"]) {
      const row = split[key] || {};
      const tr = document.createElement("tr");
      const label =
        key === "eco"
          ? `eco（內部）`
          : `flash（公開 id）`;
      const pill = key === "eco" || key === "flash" ? key : "unknown";
      tr.innerHTML = `<td><span class="cd-route_pill cd-route_pill--${pill}">${label}</span><div class="cd-admin_note">${escapeHtml(String(row.model || ""))}</div></td><td>${escapeHtml(String(row.requests ?? 0))}</td><td>${escapeHtml(Number(row.tokens || 0).toLocaleString("zh-TW"))}</td><td>${escapeHtml(formatDeepShort(row.spent_deep, 4))}</td><td>${escapeHtml(String(row.request_pct ?? 0))}%</td>`;
      splitRows.appendChild(tr);
    }
  }

  const rows = Array.isArray(data.rows) ? data.rows : [];
  if (tbody) tbody.innerHTML = "";
  if (!rows.length) {
    if (empty) empty.hidden = false;
    return;
  }
  if (empty) empty.hidden = true;
  rows.forEach((r) => {
    const tr = document.createElement("tr");
    const route = r.route === "eco" ? "eco" : r.route === "flash" ? "flash" : "unknown";
    const cacheLabel =
      r.cache === "hit"
        ? `hit ${Number(r.cache_tokens || 0).toLocaleString("zh-TW")}`
        : "miss";
    const latency =
      r.latency_s != null && Number.isFinite(Number(r.latency_s))
        ? `${Number(r.latency_s)}s`
        : "—";
    tr.innerHTML = `<td>${escapeHtml(formatUsageWhen(r.when))}</td><td><span class="cd-route_pill cd-route_pill--${route}">${route}</span></td><td>${escapeHtml(Number(r.tokens || 0).toLocaleString("zh-TW"))}</td><td>${escapeHtml(cacheLabel)}</td><td>${escapeHtml(formatDeepShort(r.deep, 4))}</td><td>${escapeHtml(latency)}</td>`;
    tbody?.appendChild(tr);
  });
}

async function loadUserUsage(userId, range) {
  // Always apply the latest range first so in-flight clicks are not dropped.
  if (range) usersState.usageRange = range;
  syncUserUsageRangeButtons();
  const meta = $("#userUsageMeta");
  if (!userId) return;
  const seq = ++usersState.usageSeq;
  const usageRange = usersState.usageRange;
  usersState.usageLoading = true;
  if (meta) meta.textContent = `不對客 · ${usageRange} · 讀取中…`;
  try {
    const data = await payAdminFetch(`/admin/users/${userId}/usage`, {
      query: { range: usageRange },
    });
    if (seq !== usersState.usageSeq) return;
    usersState.usage = data;
    renderUserUsage(data);
  } catch (e) {
    if (seq !== usersState.usageSeq) return;
    usersState.usage = { ok: false, error: e.message || String(e) };
    renderUserUsage(usersState.usage);
  } finally {
    if (seq === usersState.usageSeq) {
      usersState.usageLoading = false;
    }
  }
}

function openUserDrawer(user) {
  const drawer = $("#userDrawer");
  if (!drawer || !user) return;
  usersState.selectedId = user.id;
  usersState.selected = user;
  usersState.usage = null;
  drawer.hidden = false;
  drawer.setAttribute("aria-hidden", "false");
  const title = $("#userDrawerTitle");
  if (title) title.textContent = `${user.username || user.id}`;
  const facts = $("#userDrawerFacts");
  if (facts) {
    facts.innerHTML = `
      <dt>ID</dt><dd>${escapeHtml(String(user.id ?? ""))}</dd>
      <dt>Email</dt><dd>${escapeHtml(String(user.email || "—"))}</dd>
      <dt>分組</dt><dd>${escapeHtml(String(user.group || "default"))}</dd>
      <dt>餘額</dt><dd>${escapeHtml(formatDeepShort(user.deep))}</dd>
      <dt>已用</dt><dd>${escapeHtml(formatDeepShort(user.used_deep))}</dd>
      <dt>狀態</dt><dd>${escapeHtml(String(user.status_label || user.status || ""))}</dd>
      <dt>角色</dt><dd>${escapeHtml(roleLabel(user.role))}</dd>`;
  }
  if ($("#ueEmail")) $("#ueEmail").value = user.email || "";
  if ($("#ueGroup")) $("#ueGroup").value = user.group || "default";
  if ($("#ueDisplay")) $("#ueDisplay").value = user.display_name || "";
  if ($("#ueQuotaDeep")) $("#ueQuotaDeep").value = Number(user.deep || 0).toFixed(2);
  const result = $("#userActionResult");
  if (result) result.textContent = "";
  void loadUserOrders(user.id);
  void loadUserUsage(user.id);
  void loadUserPass(user.id);
  renderUsersTable();
}

async function loadUserPass(userId) {
  const facts = $("#userPassFacts");
  const empty = $("#userPassEmpty");
  if (facts) facts.innerHTML = "";
  try {
    const data = await payAdminFetch(`/admin/users/${userId}`);
    const pass = data?.pass;
    if (!pass || pass.status === "none") {
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    if (facts) {
      facts.innerHTML = `
        <dt>狀態</dt><dd>${escapeHtml(String(pass.status || "—"))}</dd>
        <dt>有效至</dt><dd>${escapeHtml(String(pass.valid_until || "—"))}</dd>
        <dt>剩餘次數</dt><dd>${escapeHtml(String(pass.remaining_counts ?? "—"))}</dd>
        <dt>時效內用量</dt><dd>${escapeHtml(String(pass.usage_used ?? 0))} 次 · 上限 ${escapeHtml(String(pass.usage_pct ?? 0))}%</dd>`;
    }
  } catch {
    if (empty) {
      empty.hidden = false;
      empty.textContent = "無法載入通行證。";
    }
  }
}

async function loadPassAdmin() {
  const note = $("#passAdminNote");
  try {
    const summary = await payAdminFetch("/admin/passes/summary");
    const status = $("#passStatusFilter")?.value || "";
    const user = $("#passUserFilter")?.value || "";
    const list = await payAdminFetch("/admin/passes", { query: { user } });
    if ($("#passKpiMonth")) $("#passKpiMonth").textContent = String(summary.month?.count ?? 0);
    if ($("#passKpiMonthSub")) {
      $("#passKpiMonthSub").textContent = `淨額 ¥${summary.month?.net_cny ?? 0}`;
    }
    if ($("#passKpiToday")) $("#passKpiToday").textContent = String(summary.today?.count ?? 0);
    if ($("#passKpiUnredeemed")) $("#passKpiUnredeemed").textContent = String(summary.paid_unredeemed ?? 0);
    if ($("#passKpiActive")) $("#passKpiActive").textContent = String(summary.active ?? 0);
    if (note) {
      note.textContent = summary.configured
        ? "通行證帳本。頁面返回不代表已付款。"
        : "通行證帳本。opcpay_pass_api_key 未設定，即時剩餘次數不會查詢。積分包 Finance 不受影響。";
    }
    const tbody = $("#passRows");
    const empty = $("#passEmpty");
    if (tbody) tbody.innerHTML = "";
    const allRows = Array.isArray(list.passes) ? list.passes : [];
    const rows = status ? allRows.filter((row) => row.status === status) : allRows;
    if (empty) empty.hidden = rows.length > 0;
    rows.forEach((row) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><code>${escapeHtml(String(row.user_id || ""))}</code></td>
        <td>${escapeHtml(String(row.display_name || row.sku_id || "—"))}</td>
        <td>${escapeHtml(String(row.gross_cny ?? "—"))}</td>
        <td>${escapeHtml(String(row.paid_at || "—"))}</td>
        <td>${escapeHtml(String(row.redeemed_at || "—"))}</td>
        <td>${escapeHtml(String(row.valid_until || "—"))}</td>
        <td><code>${escapeHtml(String(row.consume_id || "—"))}</code></td>
        <td>${escapeHtml(String(row.remaining_at_redeem?.remaining ?? row.remaining_at_pay?.remaining ?? "—"))}</td>
        <td>${escapeHtml(String(row.status || ""))}</td>`;
      tr.addEventListener("click", () => void showPassDetail(row.id));
      tbody?.appendChild(tr);
    });
    adminPassCards = allRows.flatMap((row) =>
      (Array.isArray(row.cards) ? row.cards : []).map((card) => ({ ...card, user_id: row.user_id }))
    );
    paintAdminPassCards();
  } catch (e) {
    if (note) note.textContent = `通行證載入失敗：${e.message || e}`;
  }
  try {
    await loadPassEngine();
  } catch (e) {
    if ($("#passEngineNote")) $("#passEngineNote").textContent = `方案設定載入失敗：${e.message || e}`;
  }
}

async function postPassAdmin(path, body) {
  return payAdminFetch(path, { method: "POST", body });
}

function bindPassEngineAdmin() {
  $("#passPlanAdd")?.addEventListener("click", () => {
    try {
      const cfg = collectPassEngineConfig();
      const template = cfg.plans.find((plan) => plan.kind === "month") || cfg.plans[0] || {};
      let n = 1;
      while (cfg.plans.some((plan) => plan.id === `plan_${n}`)) n += 1;
      cfg.plans = [
        ...cfg.plans,
        { ...template, id: `plan_${n}`, kind: "month", window: "30d", name: "月卡", published: false, price_cny: null, sku_id: null },
      ];
      paintPassPlanEditor(cfg);
    } catch (e) {
      if ($("#passEngineNote")) $("#passEngineNote").textContent = e.message || "無法新增方案";
    }
  });
  $("#passEngineSave")?.addEventListener("click", async () => {
    try {
      await payAdminFetch("/admin/passes/engine", { method: "PUT", body: { config: collectPassEngineConfig() } });
      await loadPassEngine();
    } catch (e) {
      if ($("#passEngineNote")) $("#passEngineNote").textContent = e.message || "儲存失敗";
    }
  });
  const userId = () => $("#passGrantUser")?.value || "";
  $("#passGrantBtn")?.addEventListener("click", () => void postPassAdmin("/admin/passes/grant", { user_id: userId(), plan_id: $("#passGrantPlan")?.value }).then(loadPassAdmin));
  $("#passPauseBtn")?.addEventListener("click", () => void postPassAdmin("/admin/passes/pause", { user_id: userId(), paused: true }).then(loadPassAdmin));
  $("#passExtendBtn")?.addEventListener("click", () => void postPassAdmin("/admin/passes/extend", { user_id: userId(), hours: Number($("#passExtendHours")?.value) }).then(loadPassAdmin));
  $("#passRevokeBtn")?.addEventListener("click", () => void postPassAdmin("/admin/passes/revoke", { user_id: userId() }).then(loadPassAdmin));
  $("#passResetBtn")?.addEventListener("click", async () => {
    try {
      const res = await postPassAdmin("/admin/passes/reset-card", { owner: $("#passResetOwner")?.value, note: $("#passResetNote")?.value });
      if ($("#passResetNoteLine")) $("#passResetNoteLine").textContent = `已登記 ${res.used}/${res.max}`;
    } catch (e) {
      if ($("#passResetNoteLine")) $("#passResetNoteLine").textContent = e.message || "登記失敗";
    }
  });
}

bindPassEngineAdmin();

async function loadPassEngine() {
  window.__passEngineReady = false;
  const data = await payAdminFetch("/admin/passes/engine");
  const cfg = data.config || {};
  const pool = data.pool || {};
  const creditText = (n) => (n == null ? "—" : String(Math.round(n * 100) / 100));
  if ($("#passPoolRemain")) $("#passPoolRemain").textContent = creditText(pool.window_7d?.remaining_credits_usd);
  if ($("#passPool1214")) $("#passPool1214").textContent = creditText(pool.remaining_face_usd?.flash_1214);
  if ($("#passPoolEco")) $("#passPoolEco").textContent = creditText(pool.remaining_face_usd?.eco);
  if ($("#passPoolReset")) {
    const ms = Number(pool.reset_countdown_ms);
    $("#passPoolReset").textContent = Number.isFinite(ms) && ms > 0 ? `${Math.ceil(ms / 3600000)} 小時` : "未有快照";
  }
  if ($("#passPilotSub")) {
    const pilot = data.pilot || {};
    $("#passPilotSub").textContent = `24h 官方面額 ${pilot.official_micro_usd_24h ?? 0} micro-USD · 命中 ${pilot.cache_hit_pct ?? 0}% · 降級 ${pilot.downgrade_pct ?? 0}%`;
  }
  if ($("#passMult1214")) $("#passMult1214").value = cfg.multipliers?.flash_1214 ?? "";
  if ($("#passMultEco")) $("#passMultEco").value = cfg.multipliers?.eco ?? "";
  if ($("#passEcoOn1214")) $("#passEcoOn1214").checked = cfg.multipliers?.eco_served_by_1214 !== false;
  if ($("#passPoolAccounts")) {
    $("#passPoolAccounts").value = cfg.pool?.accounts ?? "";
    $("#passPoolAccounts").placeholder = cfg.pool?.accounts ? "留空自動計算" : `自動 · ${pool.accounts ?? "—"}`;
  }
  if ($("#passPoolTotal7d")) $("#passPoolTotal7d").value = cfg.pool?.total_7d_credits_usd ?? "";
  if ($("#passPoolRemainSub")) {
    const source = {
      total: "手動總預算",
      admin: `${pool.accounts} 個帳戶（手動）`,
      channels: `${pool.accounts} 個啟用帳戶`,
      default: `${pool.accounts} 個帳戶（未有通道快照）`,
    }[pool.budget_source];
    $("#passPoolRemainSub").textContent = `共用池 · 預算 ${pool.window_7d?.budget_credits_usd ?? "—"}${source ? ` · ${source}` : ""}`;
  }
  if ($("#passFxCny")) $("#passFxCny").value = cfg.fx?.cny_per_usd ?? "";
  if ($("#passMonthlyFee")) $("#passMonthlyFee").value = cfg.monthly_fee_usd ?? "";
  if ($("#passResetCost")) $("#passResetCost").value = cfg.reset_card_cost_usd ?? "";
  if ($("#passShield7d")) $("#passShield7d").value = cfg.pool?.shield_7d_credits_usd ?? "";
  if ($("#passShield5h")) $("#passShield5h").value = cfg.pool?.shield_5h_credits_usd ?? "";
  if ($("#passAlertPct")) $("#passAlertPct").value = cfg.pool?.alert_pct ?? "";
  if ($("#passPaygSlots")) $("#passPaygSlots").value = cfg.payg?.reserved_slots ?? "";
  if ($("#passAbuseReq")) $("#passAbuseReq").value = cfg.abuse?.min_requests ?? "";
  const live = $("#passLiveOptions");
  if (live) {
    live.textContent = Array.isArray(data.live_options)
      ? `OPCPay 現有 SKU：${data.live_options.map((o) => `${o.sku_id} ${o.display_name} ¥${o.price}（${o.quota_amount} 次）`).join("；") || "無"}`
      : "暫時無法讀取 OPCPay SKU。";
  }
  paintPassPlanEditor(cfg);
  const audit = $("#passAuditBox");
  if (audit) {
    audit.hidden = false;
    audit.textContent = JSON.stringify(data.audit || [], null, 2);
  }
  window.__passEngineConfig = cfg;
  window.__passEngineReady = true;
}

function paintPassPlanEditor(cfg) {
  const editor = $("#passPlanEditor");
  if (editor) {
    editor.innerHTML = "";
    (cfg.plans || []).forEach((plan) => {
      const row = document.createElement("div");
      row.className = "cd-admin_actions";
      row.dataset.planId = plan.id;
      const pick = (key, current, choices) =>
        `<select data-k="${key}">${choices
          .map(([v, label]) => `<option value="${v}"${v === current ? " selected" : ""}>${label}</option>`)
          .join("")}</select>`;
      row.innerHTML = `<strong>${escapeHtml(String(plan.id))}</strong>
        <label>名稱 <input data-k="name" value="${escapeHtml(String(plan.name || ""))}" /></label>
        <label>類型 ${pick("kind", plan.kind, Object.entries(ADMIN_CARD_KIND))}</label>
        <label>時效 ${pick("window", plan.window, ["5h", "24h", "7d", "30d"].map((w) => [w, w]))}</label>
        <label>通道 ${pick("route", plan.route, [["eco", "標準"], ["fast_then_eco", "高速"]])}</label>
        <label>CNY <input data-k="price_cny" type="number" step="0.1" value="${plan.price_cny ?? ""}" /></label>
        <label>上架 <input data-k="published" type="checkbox" ${plan.published ? "checked" : ""} /></label>
        <label>軟上限 <input data-k="soft_usd" type="number" step="0.1" value="${plan.soft_usd ?? ""}" /></label>
        <label>硬上限 <input data-k="hard_usd" type="number" step="0.1" value="${plan.hard_usd ?? ""}" /></label>
        <label>tok/s <input data-k="tok_s" type="number" value="${plan.tok_s ?? ""}" /></label>
        <label>SKU <input data-k="sku_id" value="${String(plan.sku_id || "").replace(/"/g, "")}" /></label>`;
      row.querySelector('[data-k="kind"]').addEventListener("change", (event) => {
        row.querySelector('[data-k="window"]').value = { day: "24h", week: "7d", month: "30d" }[event.target.value];
      });
      editor.appendChild(row);
    });
  }
}

function collectPassEngineConfig() {
  if (!window.__passEngineReady || !window.__passEngineConfig) {
    throw new Error("方案尚未載入，不能儲存。");
  }
  const cfg = window.__passEngineConfig;
  cfg.multipliers = {
    ...(cfg.multipliers || {}),
    flash_1214: Number($("#passMult1214")?.value),
    eco: Number($("#passMultEco")?.value),
    eco_served_by_1214: $("#passEcoOn1214") ? $("#passEcoOn1214").checked : cfg.multipliers?.eco_served_by_1214 !== false,
  };
  cfg.fx = { ...(cfg.fx || {}), cny_per_usd: Number($("#passFxCny")?.value) };
  cfg.monthly_fee_usd = Number($("#passMonthlyFee")?.value);
  cfg.reset_card_cost_usd = Number($("#passResetCost")?.value);
  cfg.pool = {
    ...(cfg.pool || {}),
    accounts: Number($("#passPoolAccounts")?.value) || null,
    total_7d_credits_usd: Number($("#passPoolTotal7d")?.value) || null,
    shield_7d_credits_usd: Number($("#passShield7d")?.value),
    shield_5h_credits_usd: Number($("#passShield5h")?.value),
    alert_pct: Number($("#passAlertPct")?.value),
  };
  cfg.payg = { ...(cfg.payg || {}), reserved_slots: Number($("#passPaygSlots")?.value) };
  cfg.abuse = { ...(cfg.abuse || {}), min_requests: Number($("#passAbuseReq")?.value) };
  const rows = [...document.querySelectorAll("#passPlanEditor [data-plan-id]")];
  cfg.plans = (cfg.plans || []).map((plan) => {
    const row = rows.find((el) => el.dataset.planId === plan.id);
    if (!row) return plan;
    const val = (k) => row.querySelector(`[data-k="${k}"]`);
    return {
      ...plan,
      name: val("name")?.value || plan.name,
      kind: val("kind")?.value || plan.kind,
      window: val("window")?.value || plan.window,
      route: val("route")?.value || plan.route,
      price_cny: val("price_cny")?.value === "" ? null : Number(val("price_cny")?.value),
      published: Boolean(val("published")?.checked),
      soft_usd: Number(val("soft_usd")?.value),
      hard_usd: Number(val("hard_usd")?.value),
      tok_s: Number(val("tok_s")?.value),
      sku_id: val("sku_id")?.value?.trim() || null,
    };
  });
  return cfg;
}

const ADMIN_CARD_STATUS = {
  unused: "未使用",
  queued: "排隊中",
  active: "生效中",
  expired: "已過期",
  refunded: "已退款",
};
const ADMIN_CARD_KIND = { day: "日卡", week: "週卡", month: "月卡" };
let adminPassCards = [];

function paintAdminPassCards() {
  const tbody = $("#passCardRows");
  if (!tbody) return;
  const counts = Object.fromEntries(Object.keys(ADMIN_CARD_STATUS).map((key) => [key, 0]));
  for (const card of adminPassCards) {
    if (card.status in counts) counts[card.status] += 1;
  }
  if ($("#passCardCounts")) {
    $("#passCardCounts").textContent = Object.entries(ADMIN_CARD_STATUS)
      .map(([key, label]) => `${label} ${counts[key]}`)
      .join(" · ");
  }
  const filter = $("#passCardFilter")?.value || "";
  const shown = adminPassCards.filter((card) => !filter || card.status === filter);
  tbody.innerHTML = "";
  for (const card of shown) {
    const tr = document.createElement("tr");
    tr.dataset.cardId = card.id;
    tr.dataset.cardStatus = card.status;
    const status = card.activating ? "啟用確認中" : ADMIN_CARD_STATUS[card.status] || card.status;
    tr.innerHTML = `
      <td><code>${escapeHtml(String(card.user_id || ""))}</code></td>
      <td>${escapeHtml(String(card.name || card.sku_id || "—"))}</td>
      <td>${escapeHtml(ADMIN_CARD_KIND[card.kind] || String(card.kind || "—"))}</td>
      <td>${escapeHtml(String(card.paid_at || "—"))}</td>
      <td>${escapeHtml(String(card.valid_from || "—"))}</td>
      <td>${escapeHtml(String(card.valid_until || "—"))}</td>
      <td>${escapeHtml(String(status))}</td>
      <td></td>`;
    const cell = tr.lastElementChild;
    if (card.refundable) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cd-admin_btn";
      btn.textContent = "登記退款";
      btn.addEventListener("click", () => void refundAdminPassCard(card, btn));
      cell.appendChild(btn);
    } else {
      cell.textContent = card.status === "refunded" ? "—" : "不可退款";
    }
    tbody.appendChild(tr);
  }
  const note = $("#passCardNote");
  if (note && !shown.length) {
    note.hidden = false;
    note.textContent = "尚無卡片。";
  } else if (note && note.textContent === "尚無卡片。") {
    note.hidden = true;
  }
}

async function refundAdminPassCard(card, btn) {
  if (!window.confirm(`登記「${card.name || card.id}」為已退款？款項須另行退回。`)) return;
  const note = $("#passCardNote");
  btn.disabled = true;
  try {
    await postPassAdmin("/admin/passes/refund-card", { user_id: card.user_id, card_id: card.id });
    await loadPassAdmin();
    if (note) {
      note.hidden = false;
      note.textContent = "已登記退款。";
    }
  } catch (e) {
    btn.disabled = false;
    if (note) {
      note.hidden = false;
      note.textContent = `退款登記失敗：${e.body?.message || e.message || e}`;
    }
  }
}

async function showPassDetail(id) {
  const box = $("#passDetail");
  if (!box) return;
  try {
    const data = await payAdminFetch(`/admin/passes/${encodeURIComponent(id)}`);
    box.hidden = false;
    box.textContent = JSON.stringify(data.pass || data, null, 2);
  } catch (e) {
    box.hidden = false;
    box.textContent = e.message || "detail failed";
  }
}

async function loadUserOrders(userId) {
  const tbody = $("#userOrderRows");
  const empty = $("#userOrdersEmpty");
  try {
    const data = await payAdminFetch(`/admin/users/${userId}/orders`);
    usersState.orders = Array.isArray(data.orders) ? data.orders : [];
  } catch {
    usersState.orders = [];
  }
  if (!tbody) return;
  tbody.innerHTML = "";
  if (!usersState.orders.length) {
    if (empty) empty.hidden = false;
    return;
  }
  if (empty) empty.hidden = true;
  usersState.orders.forEach((o) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td><code>${escapeHtml(String(o.id ?? ""))}</code></td><td>${escapeHtml(String(o.deep ?? "—"))}</td><td>${escapeHtml(formatAmount(o.gross, o.currency))}</td><td>${escapeHtml(String(o.status ?? ""))}</td><td>${escapeHtml(String(o.rail ?? ""))}</td>`;
    tbody.appendChild(tr);
  });
}

function renderUsersTable() {
  const tbody = $("#usersRows");
  const empty = $("#usersEmpty");
  const meta = $("#usersMeta");
  const pager = $("#usersPager");
  if (!tbody) return;
  tbody.innerHTML = "";
  if (!usersState.items.length) {
    if (empty) empty.hidden = false;
  } else if (empty) empty.hidden = true;
  usersState.items.forEach((u) => {
    const tr = document.createElement("tr");
    if (String(u.id) === String(usersState.selectedId)) tr.classList.add("is-selected");
    tr.innerHTML = `<td>${escapeHtml(String(u.id ?? ""))}</td><td>${escapeHtml(String(u.username ?? ""))}${u.email ? `<div class="cd-admin_note">${escapeHtml(String(u.email))}</div>` : ""}</td><td>${escapeHtml(String(u.group || "default"))}</td><td>${escapeHtml(formatDeepShort(u.deep))}</td><td>${escapeHtml(formatDeepShort(u.used_deep))}</td><td>${escapeHtml(String(u.status_label || u.status || ""))}</td><td>${escapeHtml(roleLabel(u.role))}</td>`;
    tr.addEventListener("click", () => openUserDrawer(u));
    tbody.appendChild(tr);
  });
  if (meta) {
    meta.textContent = `共 ${usersState.total} · 第 ${usersState.page} 頁`;
  }
  if (pager) {
    const pages = Math.max(1, Math.ceil((usersState.total || 0) / usersState.pageSize));
    pager.hidden = pages <= 1;
    if ($("#usersPageLabel")) $("#usersPageLabel").textContent = `${usersState.page} / ${pages}`;
  }
}

async function loadUsers() {
  const meta = $("#usersMeta");
  if (meta) meta.textContent = "載入中…";
  try {
    const data = await payAdminFetch("/admin/users", {
      query: {
        p: usersState.page,
        page_size: usersState.pageSize,
        keyword: usersState.keyword || undefined,
        status: usersState.status || undefined,
      },
    });
    usersState.items = Array.isArray(data.items) ? data.items : [];
    usersState.total = Number(data.total || 0);
    usersState.page = Number(data.page || usersState.page);
    renderUsersTable();
  } catch (e) {
    if (meta) meta.textContent = `載入失敗：${e.message || e}`;
  }
}

function wireUsers() {
  $("#usersSearchForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    usersState.keyword = String($("#usersKeyword")?.value || "").trim();
    usersState.status = String($("#usersStatus")?.value || "");
    usersState.page = 1;
    void loadUsers();
  });
  $("#usersRefresh")?.addEventListener("click", () => void loadUsers());
  $("#usersPrev")?.addEventListener("click", () => {
    if (usersState.page > 1) {
      usersState.page -= 1;
      void loadUsers();
    }
  });
  $("#usersNext")?.addEventListener("click", () => {
    const pages = Math.max(1, Math.ceil((usersState.total || 0) / usersState.pageSize));
    if (usersState.page < pages) {
      usersState.page += 1;
      void loadUsers();
    }
  });
  $all("[data-user-usage-range]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const range = btn.getAttribute("data-user-usage-range") || "7d";
      if (!usersState.selectedId) return;
      void loadUserUsage(usersState.selectedId, range);
    });
  });
  $("#userUsageRefresh")?.addEventListener("click", () => {
    if (!usersState.selectedId) return;
    void loadUserUsage(usersState.selectedId);
  });
  $all("[data-user-drawer-close]").forEach((el) => {
    el.addEventListener("click", closeUserDrawer);
  });

  $("#userEditForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = usersState.selectedId;
    if (!id) return;
    const result = $("#userActionResult");
    try {
      const data = await payAdminFetch(`/admin/users/${id}`, {
        method: "PUT",
        body: {
          email: $("#ueEmail")?.value || "",
          group: $("#ueGroup")?.value || "default",
          display_name: $("#ueDisplay")?.value || "",
          quota_deep: Number($("#ueQuotaDeep")?.value),
        },
      });
      if (result) result.textContent = "已儲存";
      usersState.selected = data.user;
      await loadUsers();
      if (data.user) openUserDrawer(data.user);
    } catch (err) {
      if (result) result.textContent = `儲存失敗：${err.message || err}`;
    }
  });

  $("#userCreditForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = usersState.selectedId;
    if (!id) return;
    const submitter = e.submitter;
    const op = submitter?.value || "credit";
    const deep = Number($("#ucDeep")?.value);
    const note = String($("#ucNote")?.value || "");
    const result = $("#userActionResult");
    try {
      const data = await payAdminFetch(`/admin/users/${id}/${op}`, {
        method: "POST",
        body: { deep, note },
      });
      if (result) {
        result.textContent =
          op === "debit"
            ? `已扣減 ${formatDeepShort(deep)}`
            : `已儲值 ${formatDeepShort(deep)}`;
      }
      await loadUsers();
      if (data.user) openUserDrawer(data.user);
    } catch (err) {
      if (result) result.textContent = `失敗：${err.message || err}`;
    }
  });

  $("#userManageForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = usersState.selectedId;
    if (!id) return;
    const action = e.submitter?.value || "disable";
    const password = String($("#umPassword")?.value || "");
    const result = $("#userActionResult");
    try {
      const data = await payAdminFetch(`/admin/users/${id}/manage`, {
        method: "POST",
        body: { action, password },
      });
      if ($("#umPassword")) $("#umPassword").value = "";
      if (result) result.textContent = action === "disable" ? "已停用" : "已啟用";
      await loadUsers();
      if (data.user) openUserDrawer(data.user);
    } catch (err) {
      if (result) {
        result.textContent =
          err.code === "password_required" || err.body?.needs_proof
            ? "需要管理員密碼（New API 二次驗證）"
            : `失敗：${err.message || err}`;
      }
    }
  });
}

async function loadSignupInvites() {
  const meta = $("#signupInviteMeta");
  const tbody = $("#signupInviteRows");
  if (!tbody) return;
  try {
    const data = await payAdminFetch("/admin/signup-invites");
    const rows = Array.isArray(data.items) ? data.items : [];
    tbody.innerHTML = "";
    if (!rows.length) {
      tbody.innerHTML =
        '<tr><td colspan="4" class="cd-admin_note">尚無註冊邀請碼</td></tr>';
    } else {
      for (const r of rows) {
        const tr = document.createElement("tr");
        tr.innerHTML = `<td><code>${escapeHtml(String(r.code ?? ""))}</code></td><td>${escapeHtml(formatDeepShort(r.deep, 2))}</td><td>${escapeHtml(String(r.note || "—"))}</td>
          <td>
            <button type="button" class="cd-admin_btn cd-admin_btn--ghost" data-si-edit="${escapeHtml(String(r.code ?? ""))}" data-si-deep="${escapeHtml(String(r.deep ?? ""))}" data-si-note="${escapeHtml(String(r.note || ""))}">編輯</button>
            <button type="button" class="cd-admin_btn cd-admin_btn--ghost" data-si-del="${escapeHtml(String(r.code ?? ""))}">刪除</button>
          </td>`;
        tbody.appendChild(tr);
      }
    }
    if (meta) meta.textContent = `sidecar · ${data.total ?? rows.length} 註冊邀請碼`;
    tbody.querySelectorAll("[data-si-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if ($("#siCode")) $("#siCode").value = btn.getAttribute("data-si-edit") || "";
        if ($("#siDeep")) $("#siDeep").value = btn.getAttribute("data-si-deep") || "";
        if ($("#siNote")) $("#siNote").value = btn.getAttribute("data-si-note") || "";
        $("#siCode")?.focus();
      });
    });
    tbody.querySelectorAll("[data-si-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const code = btn.getAttribute("data-si-del");
        if (!code || !confirm(`刪除註冊邀請碼 ${code}？`)) return;
        try {
          await payAdminFetch(`/admin/signup-invites/${encodeURIComponent(code)}`, {
            method: "DELETE",
            body: {},
          });
          if (meta) meta.textContent = `已刪除 ${code}`;
          await loadSignupInvites();
        } catch (err) {
          if (meta) meta.textContent = `刪除失敗：${err.message || err}`;
        }
      });
    });
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="4">讀取失敗：${escapeHtml(String(e.message || e))}</td></tr>`;
    if (meta) meta.textContent = `讀取失敗：${e.message || e}`;
  }
}

async function loadInviteProgram() {
  const result = $("#inviteProgramResult");
  try {
    const data = await fetch("/api/pay/invite-program", {
      headers: { Accept: "application/json" },
      credentials: "same-origin",
    }).then((r) => r.json());
    const p = data.program || {};
    if ($("#invActiveType")) $("#invActiveType").value = p.activeType || "";
    if ($("#invMinTopup")) $("#invMinTopup").value = p.minTopupDeep ?? "";
    if ($("#invUnused")) $("#invUnused").value = p.unusedExpiresDays ?? "";
    if ($("#invWindow")) $("#invWindow").value = p.activeWindowDays ?? "";
  } catch (e) {
    if (result) result.textContent = `讀取失敗：${e.message || e}`;
  }
  try {
    const billing = await payAdminFetch("/admin/free-card-billing");
    const el = $("#freeCardBillingStatus");
    if (el) {
      el.textContent = JSON.stringify(billing.status || billing, null, 0).slice(0, 280);
    }
  } catch (e) {
    const el = $("#freeCardBillingStatus");
    if (el) el.textContent = `billing: ${e.message || e}`;
  }
}

function wireInvite() {
  $("#signupInviteForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const code = String(fd.get("code") || "").trim();
    const deep = Number(fd.get("deep"));
    const note = String(fd.get("note") || "").trim();
    const meta = $("#signupInviteMeta");
    if (!code) {
      if (meta) meta.textContent = "請輸入邀請碼";
      return;
    }
    if (!(deep > 0)) {
      if (meta) meta.textContent = "歡迎 Deep 須為正數";
      return;
    }
    try {
      const res = await payAdminFetch("/admin/signup-invites", {
        method: "POST",
        body: { code, deep, note },
      });
      if (meta) {
        meta.textContent = res.created
          ? `已建立 ${res.invite?.code || code} · ${formatDeepShort(deep, 2)} Deep`
          : `已更新 ${res.invite?.code || code} · ${formatDeepShort(deep, 2)} Deep`;
      }
      e.target.reset();
      if ($("#siDeep")) $("#siDeep").value = "5";
      await loadSignupInvites();
    } catch (err) {
      if (meta) meta.textContent = `儲存失敗：${err.message || err}`;
    }
  });

  $("#inviteProgramForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const result = $("#inviteProgramResult");
    try {
      const data = await payAdminFetch("/invite-program", {
        method: "PUT",
        body: {
          program: {
            activeType: $("#invActiveType")?.value || undefined,
            minTopupDeep: Number($("#invMinTopup")?.value),
            unusedExpiresDays: Number($("#invUnused")?.value),
            activeWindowDays: Number($("#invWindow")?.value),
          },
        },
      });
      if (result) result.textContent = `已儲存 · ${data.program?.activeType || "ok"}`;
    } catch (err) {
      // PUT /api/pay/invite-program is under pay path strip
      try {
        const res = await fetch("/api/pay/invite-program", {
          method: "PUT",
          headers: adminSessionHeaders({ "Content-Type": "application/json" }),
          credentials: "same-origin",
          body: JSON.stringify({
            program: {
              activeType: $("#invActiveType")?.value || undefined,
              minTopupDeep: Number($("#invMinTopup")?.value),
              unusedExpiresDays: Number($("#invUnused")?.value),
              activeWindowDays: Number($("#invWindow")?.value),
            },
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `invite_${res.status}`);
        if (result) result.textContent = `已儲存 · ${body.program?.activeType || "ok"}`;
      } catch (e2) {
        if (result) result.textContent = `儲存失敗：${e2.message || err.message || err}`;
      }
    }
  });
  $("#freeCardBillingRun")?.addEventListener("click", async () => {
    const el = $("#freeCardBillingStatus");
    try {
      const data = await payAdminFetch("/admin/free-card-billing/run", {
        method: "POST",
        body: {},
      });
      if (el) el.textContent = JSON.stringify(data.result || data.status || data).slice(0, 280);
    } catch (e) {
      if (el) el.textContent = `run failed: ${e.message || e}`;
    }
  });
}


function syncUsageBoardRangeButtons() {
  $all("[data-usage-board-range]").forEach((btn) => {
    const on = btn.getAttribute("data-usage-board-range") === usageBoardState.range;
    btn.setAttribute("aria-pressed", String(on));
  });
}

/** Latency bands (same as console): green ≤50s, orange 51–90s, red ≥91s. */
function usageLatencyBandClass(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return "";
  const sec = n / 1000;
  if (sec <= 50) return "is-lat-ok";
  if (sec <= 90) return "is-lat-warn";
  return "is-lat-bad";
}

function formatUsageBoardLatency(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return "—";
  const sec = n / 1000;
  if (sec < 10) return `${sec.toFixed(1)}s`;
  return `${Math.round(sec)}s`;
}

function formatUsageBoardDeep(deep, digits = 3) {
  const n = Number(deep);
  if (!Number.isFinite(n)) return "—";
  return `${n.toFixed(digits)} Deep`;
}

function formatUsageBoardTokens(row) {
  const prompt = Number(row.prompt_tokens || 0);
  const completion = Number(row.completion_tokens || 0);
  const total = Number(row.tokens || prompt + completion);
  if (!(total > 0)) return "—";
  return `${total.toLocaleString("zh-TW")}（↑${prompt.toLocaleString("zh-TW")} ↓${completion.toLocaleString("zh-TW")}）`;
}

function usageBoardUserCell(user) {
  const u = user || {};
  const username = u.username || "";
  const email = u.email || "";
  const id = u.id != null ? String(u.id) : "";
  if (!username && !email && !id) return "—";
  return `<strong>${escapeHtml(username || "—")}</strong>${
    email ? `<br><span class="cd-admin_metric_sub">${escapeHtml(email)}</span>` : ""
  }${id ? `<br><span class="cd-admin_metric_sub">id ${escapeHtml(id)}</span>` : ""}`;
}

function syncUsageBoardPager() {
  const total = Number(usageBoardState.total || 0);
  const page = Math.max(1, Number(usageBoardState.page) || 1);
  const pageSize = Math.max(1, Number(usageBoardState.pageSize) || 100);
  const pageCount = Math.max(1, Math.ceil(total / pageSize) || 1);
  const show = total > pageSize && !usageBoardState.error;
  const pager = $("#usageBoardPager");
  const pageLabel = $("#usageBoardPageLabel");
  const prevBtn = $("#usageBoardPrev");
  const nextBtn = $("#usageBoardNext");
  if (pager) pager.hidden = !show;
  if (pageLabel) pageLabel.textContent = `第 ${page} / ${pageCount} 頁`;
  if (prevBtn) prevBtn.disabled = !show || page <= 1 || usageBoardState.loading;
  if (nextBtn) nextBtn.disabled = !show || page >= pageCount || usageBoardState.loading;
}

function renderUsageBoard() {
  const meta = $("#usageBoardMeta");
  const tbody = $("#usageBoardRows");
  const empty = $("#usageBoardEmpty");
  syncUsageBoardRangeButtons();
  syncUsageBoardPager();
  const qEl = $("#usageBoardUserQ");
  if (qEl && document.activeElement !== qEl) {
    qEl.value = usageBoardState.username || "";
  }

  if (usageBoardState.loading) {
    if (meta) meta.textContent = `不對客 · ${usageBoardState.range} · 讀取中…`;
    // Clear stale rows so a prior user/range does not look current mid-fetch.
    if (tbody) tbody.innerHTML = "";
    if (empty) {
      empty.hidden = false;
      empty.textContent = "讀取中…";
    }
    return;
  }
  if (usageBoardState.error) {
    if (meta) {
      meta.textContent = `不對客 · ${usageBoardState.range} · ${usageBoardState.error}`;
    }
    if (tbody) tbody.innerHTML = "";
    if (empty) {
      empty.hidden = false;
      empty.textContent = usageBoardState.error;
    }
    return;
  }

  const rows = usageBoardState.rows || [];
  const total = Number(usageBoardState.total || 0);
  const page = Math.max(1, Number(usageBoardState.page) || 1);
  const pageSize = Math.max(1, Number(usageBoardState.pageSize) || 100);
  const pageCount = Math.max(1, Math.ceil(total / pageSize) || 1);
  const q = usageBoardState.username ? ` · 篩選「${usageBoardState.username}」` : "";
  if (meta) {
    meta.textContent = `不對客 · 全站 · ${usageBoardState.range} · ${rows.length}/${total || rows.length} 筆 · 第 ${page}/${pageCount} 頁${q}`;
  }
  if (!tbody) return;
  tbody.innerHTML = "";
  if (!rows.length) {
    if (empty) {
      empty.hidden = false;
      empty.textContent = "此區間尚無用量。";
    }
    return;
  }
  if (empty) empty.hidden = true;

  rows.forEach((r) => {
    const tr = document.createElement("tr");
    const route = r.route === "eco" ? "eco" : r.route === "flash" ? "flash" : "unknown";
    let hitCell = "—";
    if (r.cache === "hit") {
      const hitDeep = Number(r.cache_hit_deep);
      const listDeep = Number(r.list_hit_deep);
      const hitKnown = r.cache_hit_deep != null && Number.isFinite(hitDeep);
      if (r.free_card || (hitKnown && hitDeep === 0)) {
        const struck =
          Number.isFinite(listDeep) && listDeep > 0
            ? `<s>${escapeHtml(formatUsageBoardDeep(listDeep, 4))}</s> `
            : "";
        hitCell = `${struck}<span class="cd-free-chip">免費 / 0 Deep</span>`;
      } else if (!hitKnown) {
        // Ratios missing — do not present list rate as billed price.
        hitCell = "—";
      } else {
        hitCell = escapeHtml(formatUsageBoardDeep(hitDeep, 4));
      }
    } else {
      hitCell = "未命中";
    }
    const latBand = usageLatencyBandClass(r.latency_ms);
    const latClass = latBand ? `cd-usage-latency ${latBand}` : "cd-usage-latency";
    const modelLabel =
      route === "eco"
        ? `${escapeHtml(String(r.model || ""))}<div class="cd-admin_note"><span class="cd-route_pill cd-route_pill--eco">eco</span> 內部</div>`
        : `<code>${escapeHtml(String(r.model || "deepseek-v4.1-flash"))}</code>${
            route === "flash"
              ? `<div class="cd-admin_note"><span class="cd-route_pill cd-route_pill--flash">flash</span></div>`
              : ""
          }`;
    tr.innerHTML = `<td>${escapeHtml(formatUsageWhen(r.when))}</td><td>${usageBoardUserCell(r.user)}</td><td>${modelLabel}</td><td>${escapeHtml(formatUsageBoardTokens(r))}</td><td>${hitCell}</td><td>${escapeHtml(formatUsageBoardDeep(r.deep, 3))}</td><td><span class="${latClass}">${escapeHtml(formatUsageBoardLatency(r.latency_ms))}</span></td>`;
    tbody.appendChild(tr);
  });
}

async function loadUsageBoard(opts = {}) {
  // Always apply the latest filter/page first so in-flight clicks are not dropped.
  if (opts.range) usageBoardState.range = opts.range;
  if (opts.username != null) usageBoardState.username = String(opts.username).trim();
  if (opts.page) usageBoardState.page = opts.page;
  syncUsageBoardRangeButtons();
  const seq = ++usageBoardState.seq;
  const range = usageBoardState.range;
  const username = usageBoardState.username;
  const page = usageBoardState.page;
  const pageSize = usageBoardState.pageSize;
  usageBoardState.loading = true;
  usageBoardState.error = null;
  renderUsageBoard();
  try {
    const data = await payAdminFetch("/admin/usage", {
      query: {
        range,
        username: username || undefined,
        p: String(page),
        page_size: String(pageSize),
      },
    });
    if (seq !== usageBoardState.seq) return; // superseded by a newer filter/page
    if (!data?.ok) {
      usageBoardState.error = data?.error || "usage_board_failed";
      usageBoardState.rows = [];
      usageBoardState.total = 0;
    } else {
      usageBoardState.rows = Array.isArray(data.rows) ? data.rows : [];
      usageBoardState.total = Number(data.total || usageBoardState.rows.length);
      usageBoardState.page = Number(data.page || page);
      usageBoardState.error = null;
    }
  } catch (e) {
    if (seq !== usageBoardState.seq) return;
    usageBoardState.error = e.message || String(e);
    usageBoardState.rows = [];
    usageBoardState.total = 0;
  } finally {
    if (seq === usageBoardState.seq) {
      usageBoardState.loading = false;
      renderUsageBoard();
    }
  }
}

function wireUsageBoard() {
  $all("[data-usage-board-range]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const range = btn.getAttribute("data-usage-board-range") || "24h";
      void loadUsageBoard({ range, page: 1 });
    });
  });
  $("#usageBoardRefresh")?.addEventListener("click", () => {
    void loadUsageBoard();
  });
  const runSearch = () => {
    const q = $("#usageBoardUserQ")?.value || "";
    void loadUsageBoard({ username: q, page: 1 });
  };
  $("#usageBoardSearch")?.addEventListener("click", runSearch);
  $("#usageBoardUserQ")?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      runSearch();
    }
  });
  $("#usageBoardPrev")?.addEventListener("click", () => {
    const page = Math.max(1, Number(usageBoardState.page) || 1);
    if (page <= 1) return;
    void loadUsageBoard({ page: page - 1 });
  });
  $("#usageBoardNext")?.addEventListener("click", () => {
    const page = Math.max(1, Number(usageBoardState.page) || 1);
    const pageSize = Math.max(1, Number(usageBoardState.pageSize) || 100);
    const pageCount = Math.max(
      1,
      Math.ceil(Number(usageBoardState.total || 0) / pageSize) || 1
    );
    if (page >= pageCount) return;
    void loadUsageBoard({ page: page + 1 });
  });
}

function wireTabs() {
  // Bind-only — initial setTab runs after assertAdminAccess() in boot().
  $all(".cd-admin_navtabs button").forEach((btn) => {
    btn.addEventListener("click", () => setTab(btn.dataset.tab));
  });
}

function applyInitialTab({ load = true } = {}) {
  const hash = (location.hash || "#users").replace("#", "") || "users";
  setTab(hash, { load });
}

function wireRouteMix() {
  $all("[data-route-range]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const range = btn.getAttribute("data-route-range") || "24h";
      void loadRouteMix(range);
    });
  });
  $all("[data-hit-range]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const hit = btn.getAttribute("data-hit-range") || "day";
      const range = HIT_RANGE_TO_ROUTE[hit] || "24h";
      void loadRouteMix(range);
    });
  });
  $("#routeMixRefresh")?.addEventListener("click", () => {
    void loadRouteMix();
  });
}

function wireDetectors() {
  $("#opsDetectorsRefresh")?.addEventListener("click", () => {
    void refreshDetectors();
  });
}

document.documentElement.dataset.theme = "light";
document.documentElement.classList.add("theme-light");
document.documentElement.classList.remove("theme-dark");

wireTabs();
wireForms();
wireFinance();
wireUsers();
wireUsageBoard();
wireInvite();
wireRouteMix();
wireDetectors();
wireProviders();
$("#passReloadBtn")?.addEventListener("click", () => void loadPassAdmin());
$("#passCardFilter")?.addEventListener("change", paintAdminPassCards);
$("#passStatusFilter")?.addEventListener("change", () => void loadPassAdmin());
$("#passUserFilter")?.addEventListener("change", () => void loadPassAdmin());
$("#passUserFilter")?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") void loadPassAdmin();
});
boot().catch((e) => {
  console.warn("[cd-admin] boot", e);
  const el = document.getElementById("siteConfigResult");
  if (el) el.textContent = `boot: ${e.message}`;
});
