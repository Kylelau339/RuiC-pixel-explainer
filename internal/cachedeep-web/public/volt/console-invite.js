/**
 * CacheDeep Console — Invite Rewards UI (inv-v2-01)
 * Recurring percentage rebate (default 5%) on friends' paid Deep top-ups & Day Cards.
 * Exports:
 *   - mountOverviewInviteCard(el, opts)  — compact #overview widget matching reference layout
 *   - mountInvitePage(el, opts)          — full flat editorial #invite page
 * XSS: DOM builders (createElement + textContent) only; zero innerHTML with untrusted data.
 */
import { getLang } from "./i18n.js?v=v7-08c";
import {
  fetchInviteLedger,
  fetchInviteFriends,
  claimInviteEarnings,
} from "./console-payments.js?v=v7-23";

const I18N = {
  "zh-Hant": {
    title: "邀請獎勵",
    rateTag: (p) => `好友儲值返 ${p}%`,
    lead: (p, incPass) =>
      incPass
        ? `好友每次付費儲值（含日卡），返還實付折算金額 ${p}% 至待使用收益，無上限、永久有效。`
        : `好友每次付費儲值 Deep，返還 ${p}% 至待使用收益，無上限、永久有效。`,
    pending: "待使用收益",
    holding: "冷卻中",
    lifetime: "累計收益",
    claimed: (d) => `已轉入 ${d} Deep`,
    invited: "已邀請",
    paidInvited: (n) => `其中 ${n} 人已儲值`,
    rate: "返傭比例",
    rateMeta: (incPass) => (incPass ? "含日卡 · 無上限" : "無上限 · 永久"),
    inviteBtn: "邀請好友",
    claimBtn: "轉入餘額",
    claiming: "轉入中…",
    claimHint: (min) => `滿 ${min} Deep 可轉入餘額`,
    claimDone: (d) => `已將 ${d} Deep 轉入可用餘額。`,
    linkLabel: "專屬邀請連結",
    copyBtn: "複製連結",
    copied: "已複製",
    copyFail: "請手動選取並複製連結。",
    linkMissing: "連結尚未產生，請重新整理或重試。",
    linkHint: "好友須於首次付費前透過此連結註冊，或於儲值頁綁定邀請碼；僅計實付金額，不含贈額與簽到。",
    step1t: "分享專屬連結",
    step1d: "傳給開發者朋友或寫入教學文章。",
    step2t: "好友綁定並儲值",
    step2d: "支援按量 Deep 包與日卡通行證。",
    step3t: "隨時轉入餘額",
    step3d: "每筆實付返還，無上限且永久有效。",
    tabLedger: "返傭明細",
    tabFriends: "受邀名單",
    colTime: "時間",
    colFriend: "受邀好友",
    colType: "類型",
    colBase: "訂單基準",
    colComm: "返傭",
    colStatus: "狀態",
    colBoundAt: "綁定時間",
    colOrders: "訂單數",
    colTotal: "累計返傭",
    kindTopup: "儲值包",
    kindPass: "通行證",
    stPending: "待轉入",
    stHolding: "冷卻中",
    stClaiming: "轉入中",
    stClaimed: "已轉入",
    stReversed: "已沖回",
    stClawback: "待覆核",
    stPaid: "已儲值",
    stBound: "已綁定",
    emptyLedgerTitle: "尚未產生返傭紀錄",
    emptyLedgerBody: "複製上方邀請連結分享給好友，好友完成首次付費後將自動累計於此。",
    emptyFriendsTitle: "尚無受邀好友",
    emptyFriendsBody: "分享專屬連結即可開始記錄。",
    loading: "載入中…",
    loadFail: "暫時無法載入邀請資料。",
    retry: "重試",
    disabled: "邀請獎勵功能暫時關閉。",
    personUnit: (n) => `${n} 人`,
    usdApprox: (u) => `≈ $${u}`,
  },
  "zh-Hans": {
    title: "邀请奖励",
    rateTag: (p) => `好友充值返 ${p}%`,
    lead: (p, incPass) =>
      incPass
        ? `好友每次付费充值（含日卡），返还实付折算金额 ${p}% 至待使用收益，无上限、永久有效。`
        : `好友每次付费充值 Deep，返还 ${p}% 至待使用收益，无上限、永久有效。`,
    pending: "待使用收益",
    holding: "冷却中",
    lifetime: "累计收益",
    claimed: (d) => `已转入 ${d} Deep`,
    invited: "已邀请",
    paidInvited: (n) => `其中 ${n} 人已充值`,
    rate: "返佣比例",
    rateMeta: (incPass) => (incPass ? "含日卡 · 无上限" : "无上限 · 永久"),
    inviteBtn: "邀请好友",
    claimBtn: "转入余额",
    claiming: "转入中…",
    claimHint: (min) => `满 ${min} Deep 可转入余额`,
    claimDone: (d) => `已将 ${d} Deep 转入可用余额。`,
    linkLabel: "专属邀请链接",
    copyBtn: "复制链接",
    copied: "已复制",
    copyFail: "请手动选取并复制链接。",
    linkMissing: "链接尚未生成，请刷新或重试。",
    linkHint: "好友须于首次付费前通过此链接注册，或在充值页绑定邀请码；仅计实付金额，不含赠额与签到。",
    step1t: "分享专属链接",
    step1d: "发送给开发者朋友或写入教程文章。",
    step2t: "好友绑定并充值",
    step2d: "支持按量 Deep 包与日卡通行证。",
    step3t: "随时转入余额",
    step3d: "每笔实付返还，无上限且永久有效。",
    tabLedger: "返佣明细",
    tabFriends: "受邀名单",
    colTime: "时间",
    colFriend: "受邀好友",
    colType: "类型",
    colBase: "订单基准",
    colComm: "返佣",
    colStatus: "状态",
    colBoundAt: "绑定时间",
    colOrders: "订单数",
    colTotal: "累计返佣",
    kindTopup: "充值包",
    kindPass: "通行证",
    stPending: "待转入",
    stHolding: "冷却中",
    stClaiming: "转入中",
    stClaimed: "已转入",
    stReversed: "已冲回",
    stClawback: "待复核",
    stPaid: "已充值",
    stBound: "已绑定",
    emptyLedgerTitle: "尚未产生返佣记录",
    emptyLedgerBody: "复制上方邀请链接分享给好友，好友完成首次付费后将自动累计于此。",
    emptyFriendsTitle: "暂无受邀好友",
    emptyFriendsBody: "分享专属链接即可开始记录。",
    loading: "加载中…",
    loadFail: "暂时无法加载邀请数据。",
    retry: "重试",
    disabled: "邀请奖励功能暂时关闭。",
    personUnit: (n) => `${n} 人`,
    usdApprox: (u) => `≈ $${u}`,
  },
  en: {
    title: "Invite rewards",
    rateTag: (p) => `Earn ${p}% on top-ups`,
    lead: (p, incPass) =>
      incPass
        ? `Earn ${p}% on every paid Deep pack and Day Card your friends buy — no cap, no expiry.`
        : `Earn ${p}% on every paid Deep pack your friends buy — no cap, no expiry.`,
    pending: "Pending earnings",
    holding: "Clearing",
    lifetime: "Lifetime earned",
    claimed: (d) => `Transferred ${d} Deep`,
    invited: "Invited",
    paidInvited: (n) => `${n} paid`,
    rate: "Commission rate",
    rateMeta: (incPass) => (incPass ? "Includes passes · No cap" : "No cap · Permanent"),
    inviteBtn: "Invite friends",
    claimBtn: "Transfer to balance",
    claiming: "Transferring…",
    claimHint: (min) => `Transfer available from ${min} Deep`,
    claimDone: (d) => `Transferred ${d} Deep to your balance.`,
    linkLabel: "Your invite link",
    copyBtn: "Copy link",
    copied: "Copied",
    copyFail: "Select and copy the link manually.",
    linkMissing: "Link not ready yet. Refresh or retry.",
    linkHint: "Friends must register via this link or bind a code before their first paid order. Excludes bonuses and check-ins.",
    step1t: "Share your link",
    step1d: "Send it to a friend or add it to a guide.",
    step2t: "Friend binds & pays",
    step2d: "Applies to Deep packs and Day Cards.",
    step3t: "Transfer anytime",
    step3d: "Recurring rebate, no cap and no expiry.",
    tabLedger: "Commissions",
    tabFriends: "Invited friends",
    colTime: "Time",
    colFriend: "Friend",
    colType: "Type",
    colBase: "Order base",
    colComm: "Earned",
    colStatus: "Status",
    colBoundAt: "Joined",
    colOrders: "Orders",
    colTotal: "Total earned",
    kindTopup: "Top-up",
    kindPass: "Pass",
    stPending: "Ready",
    stHolding: "Clearing",
    stClaiming: "Transferring",
    stClaimed: "Transferred",
    stReversed: "Reversed",
    stClawback: "In review",
    stPaid: "Paid",
    stBound: "Bound",
    emptyLedgerTitle: "No commissions yet",
    emptyLedgerBody: "Share your link above. Earnings appear once a friend completes a paid order.",
    emptyFriendsTitle: "No invited friends yet",
    emptyFriendsBody: "Share your link to start tracking invites.",
    loading: "Loading…",
    loadFail: "Could not load invite data.",
    retry: "Retry",
    disabled: "Invite rewards are temporarily unavailable.",
    personUnit: (n) => `${n}`,
    usdApprox: (u) => `≈ $${u}`,
  },
};

function t() {
  return I18N[getLang()] || I18N["zh-Hant"];
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = String(v);
    else if (k === "onclick" || k === "oninput" || k === "onchange") node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, "");
    else node.setAttribute(k, String(v));
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return node;
}

function fmtDeep(v) {
  const n = Number(v) || 0;
  return n.toFixed(2);
}

function fmtUsd(v) {
  const n = Number(v) || 0;
  return n.toFixed(2);
}

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function statusMeta(st) {
  const L = t();
  switch (st) {
    case "pending":
      return [L.stPending, "warn"];
    case "holding":
      return [L.stHolding, "warn"];
    case "claiming":
      return [L.stClaiming, ""];
    case "claimed":
      return [L.stClaimed, "ok"];
    case "reversed":
      return [L.stReversed, "bad"];
    case "clawback_needed":
      return [L.stClawback, "bad"];
    case "paid":
      return [L.stPaid, "ok"];
    case "bound":
      return [L.stBound, ""];
    default:
      return [String(st || "—"), ""];
  }
}

function svgIcon(paths, size = 14) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

function makeCopyIconStack() {
  const copyIco = svgIcon(["M5.5 5.5h7v8h-7z", "M3.5 10.5v-7h7"], 13);
  copyIco.classList.add("cd-k-ico-copy");
  const checkIco = svgIcon(["M3 8.5l3 3 7-7"], 13);
  checkIco.classList.add("cd-k-ico-check");
  return el("span", { class: "cd-k-iconstack", "aria-hidden": "true" }, copyIco, checkIco);
}

function makeCopyBtn(opts, labelText) {
  return el(
    "button",
    opts,
    makeCopyIconStack(),
    el("span", { class: "cd-inv-copy-label" }, labelText)
  );
}

async function copyText(text, btn, onFlash) {
  const L = t();
  if (!text) {
    onFlash?.(L.linkMissing);
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      const labelEl = btn.querySelector(".cd-inv-copy-label");
      btn.classList.add("is-copied");
      if (labelEl) labelEl.textContent = L.copied;
      else btn.textContent = L.copied;
      window.clearTimeout(btn._invCopyTimer);
      btn._invCopyTimer = window.setTimeout(() => {
        btn.classList.remove("is-copied");
        if (labelEl) labelEl.textContent = t().copyBtn;
        else btn.textContent = t().copyBtn;
      }, 1500);
    }
    onFlash?.(L.copied);
  } catch {
    onFlash?.(L.copyFail);
  }
}

function readSummary(raw = {}) {
  const pendingDeep = Number(raw.pending_deep ?? 0);
  const pendingUsd = Number(raw.pending_usd ?? pendingDeep * 0.1);
  const holdingDeep = Number(raw.holding_deep ?? 0);
  const claimedDeep = Number(raw.claimed_deep ?? 0);
  const lifetimeDeep = Number(raw.lifetime_deep ?? pendingDeep + holdingDeep + claimedDeep);
  const lifetimeUsd = Number(raw.lifetime_usd ?? lifetimeDeep * 0.1);
  const invitedCount = Number(raw.invited_count ?? raw.success_count ?? 0);
  const paidInvited = Number(raw.paid_invited_count ?? 0);
  const rebatePercent = Number(raw.rebate_percent ?? 5);
  const minClaimDeep = Number(raw.min_claim_deep ?? 0.01);
  const includePasses = raw.include_passes !== false;
  const link = String(raw.invite_link || "").trim();
  const linkUsable = Boolean(link && (/[?&]invite=/.test(link) || /^https:\/\/(www\.)?cachedeep\.com\//i.test(link)) && !link.endsWith("/console/"));
  return {
    pendingDeep,
    pendingUsd,
    holdingDeep,
    claimedDeep,
    lifetimeDeep,
    lifetimeUsd,
    invitedCount,
    paidInvited,
    rebatePercent,
    minClaimDeep,
    includePasses,
    link,
    linkUsable,
    canClaim: Boolean(raw.can_claim) || pendingDeep >= minClaimDeep,
    loading: Boolean(raw.loading),
    error: raw.error || null,
    loaded: Boolean(raw.loaded),
  };
}

/**
 * Compact #overview Invite Rewards card (reference screenshot hierarchy).
 */
export function renderOverviewInviteCard(root, rawSummary, opts = {}) {
  if (!root) return;
  const L = t();
  const s = readSummary(rawSummary);
  const onOpenInvite = typeof opts.onOpenInvite === "function" ? opts.onOpenInvite : () => {};
  const onClaimed = typeof opts.onClaimed === "function" ? opts.onClaimed : () => {};
  const onFlash = typeof opts.onFlash === "function" ? opts.onFlash : () => {};

  const claimBtn =
    s.canClaim && s.pendingDeep > 0
      ? el(
          "button",
          {
            type: "button",
            class: "cd-inv-btn cd-inv-btn--sm",
            onclick: async (ev) => {
              const b = ev.currentTarget;
              b.disabled = true;
              b.textContent = L.claiming;
              try {
                const key = `iclaim-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
                const res = await claimInviteEarnings(key);
                onFlash(L.claimDone(fmtDeep(res.amount_deep)));
                onClaimed(res);
              } catch (ex) {
                onFlash(ex.message || L.loadFail);
                b.disabled = false;
                b.textContent = L.claimBtn;
              }
            },
          },
          L.claimBtn
        )
      : null;

  const card = el(
    "section",
    { class: "cd-inv-ov", "aria-label": L.title },
    el(
      "div",
      { class: "cd-inv-ov__main" },
      el(
        "div",
        { class: "cd-inv-ov__top" },
        el("h3", { class: "cd-inv-ov__title" }, L.title),
        el("span", { class: "cd-inv-ov__rate" }, L.rateTag(s.rebatePercent))
      ),
      el(
        "div",
        { class: "cd-inv-ov__metric" },
        el("span", { class: "cd-inv-ov__label" }, L.pending),
        el("strong", { class: "cd-inv-ov__val" }, `${fmtDeep(s.pendingDeep)} Deep`),
        el("span", { class: "cd-inv-ov__usd" }, L.usdApprox(fmtUsd(s.pendingUsd)))
      ),
      el(
        "div",
        { class: "cd-inv-ov__meta" },
        el("span", {}, `${L.lifetime} ${fmtDeep(s.lifetimeDeep)} Deep`),
        el("span", { class: "cd-inv-ov__dot", "aria-hidden": "true" }, "·"),
        el("span", {}, `${L.invited} ${L.personUnit(s.invitedCount)}`)
      )
    ),
    el(
      "div",
      { class: "cd-inv-ov__actions" },
      claimBtn,
      el(
        "button",
        {
          type: "button",
          class: "cd-inv-btn cd-inv-btn--primary",
          onclick: onOpenInvite,
        },
        L.inviteBtn
      )
    )
  );
  root.replaceChildren(card);
}

/**
 * Full flat editorial #invite page controller.
 */
export function createInvitePageController(root, opts = {}) {
  let tab = "ledger";
  let ledger = { items: [], total: 0, loading: false, loaded: false, error: null };
  let friends = { items: [], total: 0, loading: false, loaded: false, error: null };
  let banner = null;
  let lastSummary = {};
  let claiming = false;
  let disabled = false;
  let hasEnteredInv = false;
  let prevTabMetric = null;

  function syncTabIndicator() {
    const activeTab = root.querySelector(".cd-inv-tab.is-on");
    const tabInd = root.querySelector(".cd-inv-tabs .cd-rm-tab-ind");
    if (!activeTab || !tabInd) return;
    const nextMetric = { x: activeTab.offsetLeft, w: activeTab.offsetWidth };
    if (prevTabMetric && (prevTabMetric.x !== nextMetric.x || prevTabMetric.w !== nextMetric.w)) {
      tabInd.style.transition = "none";
      tabInd.style.transform = `translateX(${prevTabMetric.x}px) scaleX(${prevTabMetric.w / 100})`;
      void tabInd.offsetWidth;
      tabInd.style.transition = "";
    }
    tabInd.style.transform = `translateX(${nextMetric.x}px) scaleX(${nextMetric.w / 100})`;
    prevTabMetric = nextMetric;
  }

  function paintRecords() {
    if (!root) return;
    const existing = root.querySelector(".cd-inv-records");
    if (!existing) {
      paint();
      return;
    }
    existing.replaceWith(recordsNode(readSummary(lastSummary)));
    syncTabIndicator();
  }

  const onRefresh = typeof opts.onRefresh === "function" ? opts.onRefresh : () => {};
  const onClaimed = typeof opts.onClaimed === "function" ? opts.onClaimed : () => {};
  const onFlash = typeof opts.onFlash === "function" ? opts.onFlash : () => {};

  async function ensureTabData(force = false) {
    if (tab === "ledger" && (force || (!ledger.loaded && !ledger.loading))) {
      ledger.loading = true;
      ledger.error = null;
      paintRecords();
      try {
        const res = await fetchInviteLedger(30, 0);
        ledger = { items: Array.isArray(res.items) ? res.items : [], total: Number(res.total || 0), loading: false, loaded: true, error: null };
      } catch (e) {
        ledger = { items: [], total: 0, loading: false, loaded: false, error: e.message || t().loadFail };
      }
      paintRecords();
    } else if (tab === "friends" && (force || (!friends.loaded && !friends.loading))) {
      friends.loading = true;
      friends.error = null;
      paintRecords();
      try {
        const res = await fetchInviteFriends(30, 0);
        friends = { items: Array.isArray(res.items) ? res.items : [], total: Number(res.total || 0), loading: false, loaded: true, error: null };
      } catch (e) {
        friends = { items: [], total: 0, loading: false, loaded: false, error: e.message || t().loadFail };
      }
      paintRecords();
    }
  }

  function recordsNode(s) {
    const L = t();
    const copyAction = makeCopyBtn(
      {
        type: "button",
        class: "cd-inv-btn cd-inv-btn--sm",
        disabled: !s.linkUsable,
        onclick: (ev) => copyText(s.link, ev.currentTarget, onFlash),
      },
      L.copyBtn
    );

    const data = tab === "ledger" ? ledger : friends;
    let content;
    if (data.loading) {
      content = el("div", { class: "cd-inv-empty" }, el("span", {}, L.loading));
    } else if (data.error) {
      content = el(
        "div",
        { class: "cd-inv-empty" },
        el("strong", {}, L.loadFail),
        el("button", { type: "button", class: "cd-inv-btn cd-inv-btn--sm", onclick: () => ensureTabData(true) }, L.retry)
      );
    } else if (!data.items.length) {
      content = el(
        "div",
        { class: "cd-inv-empty" },
        el("strong", {}, tab === "ledger" ? L.emptyLedgerTitle : L.emptyFriendsTitle),
        el("span", {}, tab === "ledger" ? L.emptyLedgerBody : L.emptyFriendsBody),
        s.linkUsable ? copyAction : null
      );
    } else if (tab === "ledger") {
      content = el(
        "div",
        { class: "cd-inv-tablewrap" },
        el(
          "table",
          { class: "cd-inv-table" },
          el(
            "thead",
            {},
            el(
              "tr",
              {},
              el("th", {}, L.colTime),
              el("th", {}, L.colFriend),
              el("th", {}, L.colType),
              el("th", { class: "is-num" }, L.colBase),
              el("th", { class: "is-num" }, L.colComm),
              el("th", {}, L.colStatus)
            )
          ),
          el(
            "tbody",
            {},
            data.items.map((r) => {
              const [label, tone] = statusMeta(r.status);
              return el(
                "tr",
                {},
                el("td", { style: "font-variant-numeric:tabular-nums" }, fmtDate(r.created_at)),
                el("td", {}, r.friend_label || "—"),
                el("td", {}, r.source_kind === "pass" ? L.kindPass : L.kindTopup),
                el("td", { class: "is-num" }, `${fmtDeep(r.gross_deep)} Deep`),
                el("td", { class: "is-num" }, `+${fmtDeep(r.commission_deep)} Deep`),
                el("td", {}, el("span", { class: `cd-inv-status${tone ? ` cd-inv-status--${tone}` : ""}` }, label))
              );
            })
          )
        )
      );
    } else {
      content = el(
        "div",
        { class: "cd-inv-tablewrap" },
        el(
          "table",
          { class: "cd-inv-table" },
          el(
            "thead",
            {},
            el(
              "tr",
              {},
              el("th", {}, L.colBoundAt),
              el("th", {}, L.colFriend),
              el("th", {}, L.colStatus),
              el("th", { class: "is-num" }, L.colOrders),
              el("th", { class: "is-num" }, L.colTotal)
            )
          ),
          el(
            "tbody",
            {},
            data.items.map((f) => {
              const [label, tone] = statusMeta(f.status);
              return el(
                "tr",
                {},
                el("td", { style: "font-variant-numeric:tabular-nums" }, fmtDate(f.bound_at)),
                el("td", {}, f.friend_label || "—"),
                el("td", {}, el("span", { class: `cd-inv-status${tone ? ` cd-inv-status--${tone}` : ""}` }, label)),
                el("td", { class: "is-num" }, String(Number(f.order_count || 0))),
                el("td", { class: "is-num" }, `${fmtDeep(f.commission_deep)} Deep`)
              );
            })
          )
        )
      );
    }

    return el(
      "section",
      { class: "cd-inv-records" },
      el(
        "div",
        { class: "cd-inv-tabs has-ind", role: "tablist" },
        el(
          "button",
          {
            type: "button",
            role: "tab",
            "aria-selected": tab === "ledger" ? "true" : "false",
            class: `cd-inv-tab${tab === "ledger" ? " is-on" : ""}`,
            onclick: () => {
              tab = "ledger";
              paintRecords();
              ensureTabData();
            },
          },
          L.tabLedger
        ),
        el(
          "button",
          {
            type: "button",
            role: "tab",
            "aria-selected": tab === "friends" ? "true" : "false",
            class: `cd-inv-tab${tab === "friends" ? " is-on" : ""}`,
            onclick: () => {
              tab = "friends";
              paintRecords();
              ensureTabData();
            },
          },
          L.tabFriends
        ),
        el("span", { class: "cd-rm-tab-ind", "aria-hidden": "true" })
      ),
      content
    );
  }

  function paint() {
    if (!root) return;
    const L = t();
    const s = readSummary(lastSummary);

    const head = el(
      "div",
      { class: "cd-inv-head" },
      el(
        "div",
        {},
        el("h2", {}, L.title),
        el("p", { class: "cd-inv-lead" }, L.lead(s.rebatePercent, s.includePasses))
      ),
      el("span", { class: "cd-inv-rule" }, L.rateTag(s.rebatePercent))
    );

    if (disabled) {
      root.replaceChildren(el("div", { class: "cd-inv" }, head, el("p", { class: "cd-inv-banner cd-inv-banner--warn" }, L.disabled)));
      return;
    }

    if (s.error && !s.loaded) {
      root.replaceChildren(
        el(
          "div",
          { class: "cd-inv" },
          head,
          el(
            "div",
            { class: "cd-inv-empty" },
            el("strong", {}, L.loadFail),
            el("button", { type: "button", class: "cd-inv-btn cd-inv-btn--sm", onclick: () => onRefresh({ retry: true }) }, L.retry)
          )
        )
      );
      return;
    }

    const claimBtn = el(
      "button",
      {
        type: "button",
        class: "cd-inv-btn cd-inv-btn--sm",
        disabled: claiming || !s.canClaim || !(s.pendingDeep > 0),
        onclick: async () => {
          claiming = true;
          banner = null;
          paint();
          try {
            const key = `iclaim-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
            const res = await claimInviteEarnings(key);
            banner = { kind: "ok", text: L.claimDone(fmtDeep(res.amount_deep)) };
            onFlash(banner.text);
            onClaimed(res);
            await ensureTabData(true);
          } catch (ex) {
            banner = { kind: "bad", text: ex.message || L.loadFail };
            onFlash(banner.text);
          } finally {
            claiming = false;
            paint();
          }
        },
      },
      claiming ? L.claiming : L.claimBtn
    );

    const strip = el(
      "div",
      { class: "cd-inv-strip" },
      el(
        "div",
        { class: "cd-inv-stat cd-inv-stat--hero" },
        el("span", { class: "cd-inv-stat__label" }, L.pending),
        el(
          "div",
          { class: "cd-inv-stat__valrow" },
          el("strong", { class: "cd-inv-stat__val" }, `${fmtDeep(s.pendingDeep)} Deep`),
          el("span", { class: "cd-inv-stat__sub" }, L.usdApprox(fmtUsd(s.pendingUsd)))
        ),
        el(
          "div",
          { class: "cd-inv-stat__action" },
          claimBtn,
          !s.canClaim && s.minClaimDeep > 0.01
            ? el("span", { class: "cd-inv-stat__sub" }, L.claimHint(s.minClaimDeep))
            : s.holdingDeep > 0
              ? el("span", { class: "cd-inv-stat__sub" }, `${L.holding} ${fmtDeep(s.holdingDeep)} Deep`)
              : null
        )
      ),
      el(
        "div",
        { class: "cd-inv-stat" },
        el("span", { class: "cd-inv-stat__label" }, L.lifetime),
        el("strong", { class: "cd-inv-stat__val" }, `${fmtDeep(s.lifetimeDeep)} Deep`),
        el("span", { class: "cd-inv-stat__sub" }, L.claimed(fmtDeep(s.claimedDeep)))
      ),
      el(
        "div",
        { class: "cd-inv-stat" },
        el("span", { class: "cd-inv-stat__label" }, L.invited),
        el("strong", { class: "cd-inv-stat__val" }, String(s.invitedCount)),
        el("span", { class: "cd-inv-stat__sub" }, L.paidInvited(s.paidInvited))
      ),
      el(
        "div",
        { class: "cd-inv-stat" },
        el("span", { class: "cd-inv-stat__label" }, L.rate),
        el("strong", { class: "cd-inv-stat__val" }, `${s.rebatePercent}%`),
        el("span", { class: "cd-inv-stat__sub" }, L.rateMeta(s.includePasses))
      )
    );

    const share = el(
      "div",
      { class: "cd-inv-share" },
      el("span", { class: "cd-inv-share__label" }, L.linkLabel),
      el(
        "div",
        { class: "cd-inv-share__row" },
        el(
          "div",
          { class: "cd-inv-link", id: "inviteLinkOut", tabindex: "0" },
          s.loading ? L.loading : s.linkUsable ? s.link : L.linkMissing
        ),
        makeCopyBtn(
          {
            type: "button",
            id: "copyInviteBtn",
            class: "cd-inv-btn cd-inv-btn--primary",
            disabled: !s.linkUsable,
            onclick: (ev) => copyText(s.link, ev.currentTarget, onFlash),
          },
          L.copyBtn
        )
      ),
      el("p", { class: "cd-inv-share__hint" }, L.linkHint)
    );

    const steps = el(
      "ol",
      { class: "cd-inv-steps" },
      el("li", { class: "cd-inv-step" }, el("span", { class: "cd-inv-step__num" }, "1"), el("div", {}, el("strong", {}, L.step1t), L.step1d)),
      el("li", { class: "cd-inv-step" }, el("span", { class: "cd-inv-step__num" }, "2"), el("div", {}, el("strong", {}, L.step2t), L.step2d)),
      el("li", { class: "cd-inv-step" }, el("span", { class: "cd-inv-step__num" }, "3"), el("div", {}, el("strong", {}, L.step3t), L.step3d))
    );

    const isFirstEnter = !hasEnteredInv && root.offsetParent !== null;
    if (isFirstEnter) hasEnteredInv = true;

    root.replaceChildren(
      el(
        "div",
        { class: `cd-inv${isFirstEnter ? " is-inv-enter" : ""}` },
        head,
        banner ? el("p", { class: `cd-inv-banner cd-inv-banner--${banner.kind}` }, banner.text) : null,
        strip,
        share,
        steps,
        recordsNode(s)
      )
    );

    syncTabIndicator();
  }

  return {
    update(summary, { isDisabled = false } = {}) {
      lastSummary = summary || {};
      disabled = Boolean(isDisabled);
      paint();
    },
    loadRecords(force = false) {
      if (!hasEnteredInv && root && root.offsetParent !== null) {
        const wrap = root.querySelector(".cd-inv");
        if (wrap) {
          wrap.classList.add("is-inv-enter");
          hasEnteredInv = true;
        }
      }
      return ensureTabData(force);
    },
  };
}
