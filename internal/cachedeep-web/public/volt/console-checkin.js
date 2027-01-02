/**
 * Standalone ES module for CacheDeep Daily Check-in (簽到) & Streak Credits:
 * - Header pill (`mountCheckinHeaderPill`)
 * - `#dash` 7-day strip + UTC+8 countdown + adaptive captcha + history drawer (`mountCheckinStrip`)
 *
 * Security: pure DOM creation (`createElement` / `textContent`), zero `innerHTML`.
 * Talks strictly to same-origin `/api/pay/checkin/*` (cookie `cd_pay_session`).
 */

const DEVICE_ID_KEY = "cachedeep-device-id-v1";

const COPY = {
  "zh-Hant": {
    pillUnclaimed: "今日簽到",
    pillClaimed: "已簽到",
    title: "每日簽到",
    streak: "連續 {n} 天",
    longest: "最長 {n} 天",
    monthCap: "本月 {e} / {c} Deep",
    nonWithdrawable: "獎勵 Deep 僅限 API 消費，不可提現、不可退費、不計入首儲與邀請門檻。",
    claimCta: "今日簽到 +{d} Deep",
    claimedCta: "今日已簽到 · {t} 後重置",
    claiming: "簽到中…",
    claimedOk: "簽到成功，已入帳 +{d} Deep（連續 {n} 天）。",
    historyBtn: "紀錄",
    hideHistoryBtn: "收起",
    captchaPrompt: "偵測到共網段或新帳號，請先完成人機驗證後再簽到。",
    captchaConfirm: "完成驗證並簽到",
    colDate: "日期",
    colStreak: "連續",
    colReward: "獎勵",
    colStatus: "狀態",
    statusCredited: "已領取",
    statusPending: "處理中",
    statusFailed: "未成功",
    emptyHist: "尚無簽到紀錄。",
    disabled: "每日簽到目前暫停。",
    loadErr: "暫時無法讀取簽到狀態。",
    errNoActivity: "新帳號需註冊滿 24 小時，或完成至少 1 次 API 呼叫／儲值後即可簽到。",
    errGeneric: "簽到失敗，請稍後再試。",
    ledgerNote: "簽到獎勵已統一併入餘額紀錄。",
    ledgerLink: "前往查看 →",
  },
  "zh-Hans": {
    pillUnclaimed: "今日签到",
    pillClaimed: "已签到",
    title: "每日签到",
    streak: "连续 {n} 天",
    longest: "最长 {n} 天",
    monthCap: "本月 {e} / {c} Deep",
    nonWithdrawable: "奖励 Deep 仅限 API 消费，不可提现、不可退费、不计入首充与邀请门槛。",
    claimCta: "今日签到 +{d} Deep",
    claimedCta: "今日已签到 · {t} 后重置",
    claiming: "签到中…",
    claimedOk: "签到成功，已入账 +{d} Deep（连续 {n} 天）。",
    historyBtn: "记录",
    hideHistoryBtn: "收起",
    captchaPrompt: "检测到同网段或新账号，请先完成人机验证后再签到。",
    captchaConfirm: "完成验证并签到",
    colDate: "日期",
    colStreak: "连续",
    colReward: "奖励",
    colStatus: "状态",
    statusCredited: "已领取",
    statusPending: "处理中",
    statusFailed: "未成功",
    emptyHist: "暂无签到记录。",
    disabled: "每日签到目前暂停。",
    loadErr: "暂时无法读取签到状态。",
    errNoActivity: "新账号需注册满 24 小时，或完成至少 1 次 API 调用／充值后即可签到。",
    errGeneric: "签到失败，请稍后再试。",
    ledgerNote: "签到奖励已统一并入余额记录。",
    ledgerLink: "前往查看 →",
  },
  en: {
    pillUnclaimed: "Check in",
    pillClaimed: "Checked in",
    title: "Daily Check-in",
    streak: "{n}-day streak",
    longest: "Best {n}d",
    monthCap: "Month {e} / {c} Deep",
    nonWithdrawable: "Bonus Deep is for API usage only — non-withdrawable, non-refundable, excluded from top-up/referral thresholds.",
    claimCta: "Check in +{d} Deep",
    claimedCta: "Claimed · resets in {t}",
    claiming: "Claiming…",
    claimedOk: "Checked in! +{d} Deep credited ({n}-day streak).",
    historyBtn: "History",
    hideHistoryBtn: "Hide",
    captchaPrompt: "Shared network or new account detected — please complete verification to check in.",
    captchaConfirm: "Verify & Check in",
    colDate: "Date",
    colStreak: "Streak",
    colReward: "Reward",
    colStatus: "Status",
    statusCredited: "Credited",
    statusPending: "Pending",
    statusFailed: "Failed",
    emptyHist: "No check-in history yet.",
    disabled: "Daily check-in is temporarily paused.",
    loadErr: "Could not load check-in status.",
    errNoActivity: "New accounts need 24h account age or at least 1 API call / top-up to check in.",
    errGeneric: "Check-in failed. Please try again later.",
    ledgerNote: "Check-in rewards are listed together in your balance records.",
    ledgerLink: "View records →",
  },
};

function getLang() {
  try {
    const s = localStorage.getItem("cachedeep-lang") || "";
    if (COPY[s]) return s;
  } catch { /* ignore */ }
  const doc = document.documentElement.lang || "";
  if (COPY[doc]) return doc;
  return "zh-Hant";
}

function tr(key, vars = {}) {
  const dict = COPY[getLang()] || COPY["zh-Hant"];
  let s = dict[key] || COPY["zh-Hant"][key] || key;
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "on") {
      for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
    } else {
      node.setAttribute(k, v === true ? "" : String(v));
    }
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child == null || child === false) continue;
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function deviceId() {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY) || "";
    if (!id) {
      const rand = crypto?.randomUUID
        ? crypto.randomUUID().replace(/-/g, "")
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
      id = `dev_${rand}`;
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return "";
  }
}

function formatCountdown(iso) {
  const ms = Math.max(0, Date.parse(iso || "") - Date.now());
  const totalSec = Math.floor(ms / 1000);
  const h = String(Math.floor(totalSec / 3600)).padStart(2, "0");
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

/** Shared state subscription so header pill and `#dash` strip stay in sync. */
const listeners = new Set();
let sharedStatus = null;

function notifyAll(next) {
  sharedStatus = next;
  for (const fn of listeners) fn(next);
}

export async function fetchCheckinStatus(apiBase = "/api/pay/checkin") {
  const res = await fetch(`${apiBase}/status`, {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.error || `http_${res.status}`);
  notifyAll(data);
  return data;
}

/**
 * Mount the top-nav check-in pill.
 */
export function mountCheckinHeaderPill(container, { onOpen, apiBase = "/api/pay/checkin" } = {}) {
  if (!container) return { refresh: async () => {} };
  const btn = el("button", {
    type: "button",
    class: "cd-ck-pill",
    hidden: true,
    on: { click: () => onOpen?.() },
  }, [
    el("span", { class: "cd-ck-pill__dot", "aria-hidden": "true" }),
    el("span", { class: "cd-ck-pill__text", text: tr("pillUnclaimed") }),
  ]);
  container.replaceChildren(btn);

  const sync = (st) => {
    if (!st || !st.enabled) {
      btn.hidden = true;
      return;
    }
    btn.hidden = false;
    btn.classList.toggle("is-done", Boolean(st.claimed_today));
    const txt = btn.querySelector(".cd-ck-pill__text");
    if (txt) {
      txt.textContent = st.claimed_today
        ? tr("pillClaimed")
        : `${tr("pillUnclaimed")} +${Number(st.next_reward_deep || 0).toFixed(2)}`;
    }
  };
  listeners.add(sync);
  if (sharedStatus) sync(sharedStatus);

  return {
    refresh: () => fetchCheckinStatus(apiBase).catch(() => {}),
    destroy: () => listeners.delete(sync),
  };
}

/**
 * Mount the `#dash` 7-day check-in strip + adaptive captcha + history drawer.
 */
export function mountCheckinStrip(
  container,
  { apiBase = "/api/pay/checkin", onClaimed, onOpenLedger, mountCaptcha, onGoSettings } = {}
) {
  if (!container) return { refresh: async () => {} };
  const state = {
    status: sharedStatus,
    loading: false,
    claiming: false,
    msg: "",
    msgKind: "",
    needCaptcha: false,
    history: null,
  };
  let countdownTimer = null;

  const stopTimer = () => {
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
  };

  const loadHistory = async () => {
    try {
      const res = await fetch(`${apiBase}/history?limit=20`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        state.history = data.items || [];
        paint();
      }
    } catch { /* ignore */ }
  };

  const submitClaim = async (extraPayload = {}) => {
    if (state.claiming) return;
    state.claiming = true;
    state.msg = tr("claiming");
    state.msgKind = "";
    paint();
    try {
      const dev = deviceId();
      const res = await fetch(`${apiBase}/claim`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(dev ? { "X-CD-Device-Id": dev } : {}),
        },
        body: JSON.stringify({ device_id: dev, ...extraPayload }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        state.needCaptcha = false;
        state.msg = tr("claimedOk", {
          d: Number(data.reward_deep || 0).toFixed(2),
          n: data.current_streak || data.streak_day || 1,
        });
        state.msgKind = "ok";
        await fetchCheckinStatus(apiBase).catch(() => {});
        void loadHistory();
        onClaimed?.(data);
        return;
      }
      if (data?.captcha_required || data?.error === "captcha_required") {
        state.needCaptcha = true;
        state.msg = tr("captchaPrompt");
        state.msgKind = "err";
        return;
      }
      state.msg =
        data?.message ||
        (data?.error === "no_activity" ? tr("errNoActivity") : tr("errGeneric"));
      state.msgKind = "err";
    } catch {
      state.msg = tr("errGeneric");
      state.msgKind = "err";
    } finally {
      state.claiming = false;
      paint();
    }
  };

  const paint = () => {
    stopTimer();
    const st = state.status;
    if (!st) {
      container.replaceChildren();
      return;
    }
    const strip = el("section", {
      class: `cd-ck-strip${st.claimed_today ? " is-claimed" : ""}`,
      "aria-label": tr("title"),
    });

    const claimBtn = el("button", {
      type: "button",
      class: `cd-c-btn${st.claimed_today ? " cd-c-btn--ghost" : " cd-c-btn--primary"}`,
      disabled: !st.enabled || st.claimed_today || !st.eligible || state.claiming,
      text: !st.enabled
        ? tr("disabled")
        : st.claimed_today
          ? tr("claimedCta", { t: formatCountdown(st.next_reset_at) })
          : state.claiming
            ? tr("claiming")
            : tr("claimCta", { d: Number(st.next_reward_deep || 0).toFixed(2) }),
      on: { click: () => void submitClaim() },
    });

    if (st.claimed_today && st.next_reset_at) {
      countdownTimer = setInterval(() => {
        claimBtn.textContent = tr("claimedCta", { t: formatCountdown(st.next_reset_at) });
      }, 1000);
    }

    strip.appendChild(
      el("div", { class: "cd-ck-top" }, [
        el("div", { class: "cd-ck-meta" }, [
          el("div", { class: "cd-ck-title" }, [
            el("span", { text: tr("title") }),
            el("span", { class: "cd-ck-streak", text: tr("streak", { n: st.current_streak || 0 }) }),
            el("span", {
              class: "cd-subtle cd-mono-num",
              style: "font-size:13px",
              text: `${tr("longest", { n: st.longest_streak || 0 })} · ${tr("monthCap", {
                e: Number(st.month_earned_deep || 0).toFixed(2),
                c: Number(st.month_cap_deep || 0).toFixed(0),
              })}`,
            }),
          ]),
          el("span", { class: "cd-ck-note", text: tr("nonWithdrawable") }),
        ]),
        el("div", { class: "cd-ck-actions" }, [claimBtn]),
      ])
    );

    const daysGrid = el("div", { class: "cd-ck-days" });
    for (const d of st.week_schedule || []) {
      daysGrid.appendChild(
        el("div", { class: `cd-ck-day is-${d.state || "locked"}` }, [
          el("span", { class: "cd-ck-day__label", text: `D${d.day}` }),
          el("span", { class: "cd-ck-day__val", text: `+${Number(d.reward_deep || 0).toFixed(2)}` }),
        ])
      );
    }
    strip.appendChild(daysGrid);

    if (state.msg) {
      strip.appendChild(
        el("p", {
          class: `cd-ck-status${state.msgKind ? ` is-${state.msgKind}` : ""}`,
          role: "status",
          text: state.msg,
        })
      );
    } else if (!st.eligible && st.ineligible_reason) {
      const reasonMap = {
        checkin_disabled: "每日簽到目前暫停，請稍後再試。",
        user_banned: "此帳號目前無法參與簽到，如有疑問請建立客服工單。",
        user_not_found: "找不到帳號資料，請重新登入後再試。",
        account_disabled: "帳號已停用，如有疑問請建立客服工單。",
        unverified_email: "帳號尚未綁定有效的 Email，簽到需先綁定並驗證 Email。",
        disposable_domain: "此 Email 網域無法參與簽到，請改用常見信箱。",
        no_activity: tr("errNoActivity"),
        monthly_cap_reached: "本月簽到獎勵已達上限，下個月再繼續。",
        budget_fused: "今日全站簽到額度已發放完畢，請明日再來。",
        device_cap: "此裝置今日已簽到過，請於明日 UTC+8 00:00 後再試。",
        ip_cap: "此網路今日簽到次數已達上限，請於明日再試。",
        subnet_cap: "此網段今日簽到次數已達上限，請於明日再試。",
      };
      const reasonText = reasonMap[st.ineligible_reason] || "目前暫不符合簽到資格，如有疑問請建立客服工單。";
      const goSettings = st.ineligible_reason === "unverified_email" || st.ineligible_reason === "disposable_domain";
      strip.appendChild(
        el("div", { class: "cd-ck-status", style: "display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px" }, [
          el("span", { text: reasonText }),
          goSettings && onGoSettings
            ? el("button", { type: "button", class: "cd-c-btn cd-c-btn--sm", text: "前往設定綁定 Email →", on: { click: () => onGoSettings() } })
            : null,
        ])
      );
    }

    if (state.needCaptcha) {
      const capHost = el("div", { "data-captcha": "checkin" });
      const verifyBtn = el("button", {
        type: "button",
        class: "cd-c-btn cd-c-btn--primary cd-c-btn--sm",
        text: tr("captchaConfirm"),
        on: {
          click: () => {
            const kind = capHost.dataset.captchaKind || capHost.dataset.captchaMode || "turnstile";
            const slideTicket = capHost.dataset.slideTicket || "";
            const turnstileToken = capHost.dataset.token || "";
            void submitClaim({ captcha_kind: kind, slideTicket, turnstileToken });
          },
        },
      });
      strip.appendChild(
        el("div", { class: "cd-ck-captcha" }, [
          capHost,
          verifyBtn,
        ])
      );
      if (typeof mountCaptcha === "function") {
        void mountCaptcha(capHost);
      }
    }

    const histBox = el("div", { class: "cd-ck-history" });
    const rows = state.history || [];
    if (!rows.length) {
      histBox.appendChild(el("div", { class: "cd-empty", text: tr("emptyHist") }));
    } else {
      const thead = el("thead", {}, [
        el("tr", {}, [
          el("th", { text: tr("colDate") }),
          el("th", { class: "is-num", text: tr("colStreak") }),
          el("th", { class: "is-num", text: tr("colReward") }),
          el("th", { text: tr("colStatus") }),
        ]),
      ]);
      const tbody = el("tbody");
      for (const r of rows) {
        tbody.appendChild(
          el("tr", {}, [
            el("td", { class: "cd-mono-num", text: r.day_cst }),
            el("td", { class: "is-num cd-mono-num", text: String(r.streak_day || r.cycle_day || 1) }),
            el("td", { class: "is-num cd-mono-num", text: `+${Number(r.reward_deep || 0).toFixed(2)} Deep` }),
            el("td", {}, [
              el("span", {
                class: `cd-ck-hist-state ${r.status === "credited" ? "is-ok" : r.status === "pending" ? "is-warn" : "is-down"}`,
                text: r.status === "credited" ? tr("statusCredited") : r.status === "pending" ? tr("statusPending") : tr("statusFailed"),
              }),
            ]),
          ])
        );
      }
      histBox.appendChild(el("div", { class: "cd-table-wrap" }, [el("table", { class: "cd-c-table", style: "min-width:360px" }, [thead, tbody])]));
    }
    if (typeof onOpenLedger === "function") {
      histBox.appendChild(
        el("div", { style: "display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:8px" }, [
          el("span", { class: "cd-subtle", style: "font-size:12.5px", text: tr("ledgerNote") }),
          el("button", { type: "button", class: "cd-c-btn cd-c-btn--ghost cd-c-btn--sm", text: tr("ledgerLink"), on: { click: () => onOpenLedger() } }),
        ])
      );
    }
    strip.appendChild(histBox);

    container.replaceChildren(strip);
  };

  const onShared = (st) => {
    state.status = st;
    paint();
  };
  listeners.add(onShared);

  const refresh = async () => {
    state.loading = true;
    try {
      await fetchCheckinStatus(apiBase);
    } catch {
      if (!state.status) {
        container.replaceChildren(el("div", { class: "cd-empty", text: tr("loadErr") }));
      }
    } finally {
      state.loading = false;
    }
  };

  void refresh();
  void loadHistory();
  return {
    refresh,
    destroy: () => {
      stopTimer();
      listeners.delete(onShared);
    },
  };
}
