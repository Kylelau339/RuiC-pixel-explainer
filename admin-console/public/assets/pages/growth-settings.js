/**
 * Admin Console — Unified Growth & Live Config Control Center (#/growth)
 * Swiss Neutral Monochrome (uses shared ui.js primitives only).
 * Tabs:
 *   1. 簽到設定  -> /admin/api/checkin/{config,stats,ban}
 *   2. Stripe 費率 -> /admin/api/stripe-config
 *   3. 郵件與召回 -> /admin/api/email/{overview,settings,campaigns,triggers,suppressions,templates}
 *   4. 漏斗總覽  -> /admin/api/analytics/funnel (graceful empty state if unmounted)
 */
import { act, api, banner, btn, can, card, confirmBox, dec, empty, formDialog, h, int, kpi, kv, pct, pill, tabView, table, time, toast, toggle } from "../ui.js";
import { sub } from "./shared.js";

const PACKS = [
  { id: "pack_10", deep: 10, cny: 7.8 },
  { id: "pack_30", deep: 30, cny: 20 },
  { id: "pack_50", deep: 50, cny: 33.5 },
  { id: "pack_100", deep: 100, cny: 66 },
  { id: "pack_500", deep: 500, cny: 330 },
];

const DEFAULT_STRIPE = {
  cardPctRate: 0.039,
  cardFixedHkd: 2.35,
  wechatPctRate: 0.022,
  wechatFixedHkd: 2.0,
  invoicePctRate: 0.004,
  invoiceCapHkd: 15.6,
  hkdPerUsd: 7.8,
  minStripeDeep: 30,
  mode: "gross_up_intl_card",
};

const CAMP_STATUS = {
  draft: ["草稿", ""],
  previewed: ["已預覽", "info"],
  queued: ["排程中", "info"],
  sending: ["寄送中", "info"],
  paused: ["已暫停", "warn"],
  completed: ["完成", "ok"],
  cancelled: ["已取消", ""],
};

const AUDIENCES = [
  ["opted_in", "已訂閱產品更新"],
  ["changelog_optin", "僅更新日誌訂閱者"],
  ["unused_welcome", "註冊滿 48h 未使用 1 Deep"],
  ["paid", "曾付費客戶"],
  ["idle_14d", "14–29 日未呼叫舊客"],
  ["idle_30d_paid", "30 日以上未呼叫付費舊客"],
  ["group", "指定群組"],
  ["user", "單一客戶"],
];

const TRIGGER_META = [
  ["welcome48h", "註冊 48 小時未使用 1 Deep 提醒"],
  ["lowBalance", "低餘額提醒"],
  ["abandon2h", "儲值未完成（2–24 小時）提醒"],
  ["winback14d", "14–29 日未呼叫問候舊客"],
  ["winback30d", "30 日以上付費舊客召回"],
  ["comebackEnabled", "30 日舊客召回自動贈送 Deep"],
  ["ticketReply", "工單回覆交易通知"],
];

function computeGrossUp(deep, cfg) {
  const baseHkd = deep * 0.1 * Number(cfg.hkdPerUsd || 7.8);
  const pctRate = Number(cfg.cardPctRate || 0.039);
  const fixed = Number(cfg.cardFixedHkd || 2.35);
  const invPct = Number(cfg.invoicePctRate || 0.004);
  const invCap = Number(cfg.invoiceCapHkd || 15.6);
  let gross = (baseHkd + fixed) / Math.max(0.05, 1 - pctRate - invPct);
  const invFeeRaw = gross * invPct;
  if (invFeeRaw > invCap) {
    gross = (baseHkd + fixed + invCap) / Math.max(0.05, 1 - pctRate);
  }
  const chargeHkd = Math.ceil(gross * 100) / 100;
  const invFee = Math.min(invCap, chargeHkd * invPct);
  const netCard = chargeHkd - chargeHkd * pctRate - fixed - invFee;
  const netWechat = chargeHkd - chargeHkd * Number(cfg.wechatPctRate || 0.022) - Number(cfg.wechatFixedHkd || 2.0) - invFee;
  return { baseHkd, chargeHkd, invFee, netCard, netWechat };
}

async function safeGet(path) {
  try {
    return { ok: true, data: await api(path) };
  } catch (e) {
    return { ok: false, status: e.status || 0, error: e.message || "無法讀取" };
  }
}

export default async function (ctx) {
  const refresh = () => ctx.reload();
  const isOwner = can("owner");

  async function checkinTab() {
    const [cfgRes, statsRes] = await Promise.all([safeGet("/checkin/config"), safeGet("/checkin/stats")]);
    if (!cfgRes.ok && cfgRes.status === 404) {
      return [banner("warn", "簽到後端路由（/admin/api/checkin/*）尚未掛載。掛載完成後即可在此即時調整 D1–D7 獎勵與防作弊上限。")];
    }
    const cfg = cfgRes.data?.config || cfgRes.data || {};
    const stats = statsRes.data?.stats || statsRes.data || {};
    const curve = Array.isArray(cfg.curve) && cfg.curve.length === 7 ? cfg.curve : [0.1, 0.1, 0.15, 0.15, 0.2, 0.2, 0.5];

    const editConfig = () =>
      formDialog(
        "簽到設定",
        [
          { k: "enabled", label: "啟用每日簽到", type: "checkbox", value: Boolean(cfg.enabled !== false), span: 2 },
          { k: "d1", label: "Day 1 Deep", type: "number", step: "0.01", min: 0, max: 10, value: curve[0], section: "連續簽到曲線" },
          { k: "d2", label: "Day 2 Deep", type: "number", step: "0.01", min: 0, max: 10, value: curve[1], section: "連續簽到曲線" },
          { k: "d3", label: "Day 3 Deep", type: "number", step: "0.01", min: 0, max: 10, value: curve[2], section: "連續簽到曲線" },
          { k: "d4", label: "Day 4 Deep", type: "number", step: "0.01", min: 0, max: 10, value: curve[3], section: "連續簽到曲線" },
          { k: "d5", label: "Day 5 Deep", type: "number", step: "0.01", min: 0, max: 10, value: curve[4], section: "連續簽到曲線" },
          { k: "d6", label: "Day 6 Deep", type: "number", step: "0.01", min: 0, max: 10, value: curve[5], section: "連續簽到曲線" },
          { k: "d7", label: "Day 7 Deep", type: "number", step: "0.01", min: 0, max: 10, value: curve[6], section: "連續簽到曲線" },
          { k: "dailyBudgetDeep", label: "全站每日預算熔斷（Deep）", type: "number", min: 1, max: 100000, value: cfg.dailyBudgetDeep ?? 200, section: "風控與上限" },
          { k: "monthlyUserCapDeep", label: "單一用戶每月上限（Deep）", type: "number", min: 0.1, max: 500, value: cfg.monthlyUserCapDeep ?? 10, section: "風控與上限" },
          { k: "minAgeHours", label: "最小帳號註冊時數", type: "number", min: 0, max: 720, value: cfg.minAgeHours ?? 24, section: "風控與上限" },
          { k: "minApiCallsOrPaid", label: "最少呼叫次數或曾付費", type: "number", min: 0, max: 100, value: cfg.minApiCallsOrPaid ?? 1, section: "風控與上限" },
          { k: "maxPerIpDay", label: "同 IP 每日上限", type: "number", min: 1, max: 50, value: cfg.maxPerIpDay ?? 2, section: "風控與上限" },
          { k: "maxPerSubnetDay", label: "同網段每日上限", type: "number", min: 1, max: 100, value: cfg.maxPerSubnetDay ?? 5, section: "風控與上限" },
          { k: "maxPerDeviceDay", label: "同裝置每日上限", type: "number", min: 1, max: 20, value: cfg.maxPerDeviceDay ?? 1, section: "風控與上限" },
          { k: "requireAdaptiveCaptcha", label: "風險時要求人機驗證", type: "checkbox", value: Boolean(cfg.requireAdaptiveCaptcha !== false), span: 2, section: "風控與上限" },
        ],
        async (v) => {
          const payload = {
            enabled: v.enabled,
            curve: [v.d1, v.d2, v.d3, v.d4, v.d5, v.d6, v.d7].map((n) => Number(n) || 0),
            dailyBudgetDeep: v.dailyBudgetDeep,
            monthlyUserCapDeep: v.monthlyUserCapDeep,
            minAgeHours: v.minAgeHours,
            minApiCallsOrPaid: v.minApiCallsOrPaid,
            maxPerIpDay: v.maxPerIpDay,
            maxPerSubnetDay: v.maxPerSubnetDay,
            maxPerDeviceDay: v.maxPerDeviceDay,
            requireAdaptiveCaptcha: v.requireAdaptiveCaptcha,
          };
          await act("/checkin/config", { method: "PUT", body: payload });
          toast("簽到設定已更新");
          refresh();
        },
        { wide: true }
      );

    const banUser = () =>
      formDialog(
        "封鎖／解除簽到資格",
        [
          { k: "userId", label: "客戶 ID", type: "number", min: 1, step: 1, required: true },
          { k: "banned", label: "停用簽到資格", type: "checkbox", value: true },
          { k: "reason", label: "備註原因", span: 2 },
        ],
        async (v) => {
          await act("/checkin/ban", { body: v });
          toast(v.banned ? `已停用 #${v.userId} 簽到` : `已恢復 #${v.userId} 簽到`);
          refresh();
        }
      );

    return [
      !cfgRes.ok ? banner("bad", `簽到設定讀取失敗：${cfgRes.error}`) : null,
      h(
        "div",
        { class: "grid g4" },
        kpi("今日簽到人數", int(stats.todayClaims ?? 0)),
        kpi("今日發放 Deep", `${dec(stats.todayDeep ?? 0, 2)}`, `預算上限 ${dec(cfg.dailyBudgetDeep ?? 200, 0)} Deep`),
        kpi("活躍連續用戶", int(stats.activeStreaks ?? 0)),
        kpi("今日攔截／風控", int(stats.blockedToday ?? 0), undefined, stats.blockedToday > 0 ? "warnc" : "")
      ),
      h(
        "div",
        { class: "grid g2" },
        card(
          "D1–D7 連續簽到獎勵",
          kv(curve.map((v, i) => [`Day ${i + 1}`, `${dec(v, 2)} Deep`])),
          {
            sub: cfg.enabled === false ? "目前停用" : "即時生效 · 獎勵不可提現且不計入付費累計",
            actions: btn("編輯設定", editConfig, { sm: true, tone: "primary", role: "owner", live: true }),
          }
        ),
        card(
          "風控參數",
          kv([
            ["啟用狀態", pill(cfg.enabled === false ? "已停用" : "啟用中", cfg.enabled === false ? "" : "ok")],
            ["月上限／人", `${dec(cfg.monthlyUserCapDeep ?? 10, 2)} Deep`],
            ["帳號門檻", `註冊滿 ${int(cfg.minAgeHours ?? 24)} 小時 · ≥${int(cfg.minApiCallsOrPaid ?? 1)} 次呼叫或曾付費`],
            ["IP／網段／裝置", `${int(cfg.maxPerIpDay ?? 2)} / ${int(cfg.maxPerSubnetDay ?? 5)} / ${int(cfg.maxPerDeviceDay ?? 1)} 次/日`],
            ["風險驗證", cfg.requireAdaptiveCaptcha === false ? "關閉" : "開啟"],
          ]),
          { actions: btn("管理封鎖名單", banUser, { sm: true, role: "owner", live: true }) }
        )
      ),
    ];
  }

  async function stripeTab() {
    const res = await safeGet("/stripe-config");
    const mounted = res.ok || res.status !== 404;
    const cfg = { ...DEFAULT_STRIPE, ...(res.data?.config || res.data || {}) };

    const editStripe = () =>
      formDialog(
        "Stripe 費率與最低門檻",
        [
          { k: "cardPctRate", label: "國際卡費率（%）", type: "number", step: "0.01", min: 0, max: 15, value: Number((cfg.cardPctRate * 100).toFixed(2)) },
          { k: "cardFixedHkd", label: "信用卡固定費（HKD）", type: "number", step: "0.01", min: 0, max: 20, value: cfg.cardFixedHkd },
          { k: "wechatPctRate", label: "WeChat Pay 費率（%）", type: "number", step: "0.01", min: 0, max: 15, value: Number((cfg.wechatPctRate * 100).toFixed(2)) },
          { k: "wechatFixedHkd", label: "WeChat Pay 固定費（HKD）", type: "number", step: "0.01", min: 0, max: 20, value: cfg.wechatFixedHkd },
          { k: "invoicePctRate", label: "Stripe Invoice 費率（%）", type: "number", step: "0.01", min: 0, max: 5, value: Number((cfg.invoicePctRate * 100).toFixed(2)) },
          { k: "invoiceCapHkd", label: "Invoice 單筆上限（HKD）", type: "number", step: "0.01", min: 0, max: 100, value: cfg.invoiceCapHkd },
          { k: "hkdPerUsd", label: "HKD / USD 匯率", type: "number", step: "0.01", min: 6, max: 10, value: cfg.hkdPerUsd },
          { k: "minStripeDeep", label: "Stripe 最低 Deep 門檻", type: "number", step: 1, min: 10, max: 500, value: cfg.minStripeDeep, hint: "預設 30，排除 10 Deep 僅限 OPCPay" },
        ],
        async (v) => {
          await act("/stripe-config", {
            method: "PUT",
            body: {
              cardPctRate: v.cardPctRate / 100,
              cardFixedHkd: v.cardFixedHkd,
              wechatPctRate: v.wechatPctRate / 100,
              wechatFixedHkd: v.wechatFixedHkd,
              invoicePctRate: v.invoicePctRate / 100,
              invoiceCapHkd: v.invoiceCapHkd,
              hkdPerUsd: v.hkdPerUsd,
              minStripeDeep: v.minStripeDeep,
            },
          });
          toast("Stripe 費率設定已更新");
          refresh();
        },
        { wide: true }
      );

    const previewRows = PACKS.map((p) => {
      const g = computeGrossUp(p.deep, cfg);
      const allowed = p.deep >= Number(cfg.minStripeDeep || 30);
      return { ...p, ...g, allowed, opcNetCny: p.cny * 0.99 };
    });

    return [
      !mounted ? banner("warn", "Stripe 設定路由（/admin/api/stripe-config）尚未掛載，以下以預設保本參數模擬。") : null,
      card(
        "5 個固定儲值包淨利預覽（精確保本 Gross-up）",
        table(
          [
            { t: "儲值包", f: (r) => [h("b", {}, `${r.deep} Deep`), sub(`OPCPay ¥${r.cny}`)] },
            { t: "Stripe 狀態", f: (r) => (r.allowed ? pill("開放", "ok") : pill("僅 OPCPay", "warn")) },
            { t: "底價（HKD）", r: true, f: (r) => `HK$${r.baseHkd.toFixed(2)}` },
            { t: "實收應付（HKD）", r: true, f: (r) => `HK$${r.chargeHkd.toFixed(2)}` },
            { t: "國際卡實收淨額", r: true, f: (r) => h("span", { class: r.netCard >= r.baseHkd - 0.01 ? "pos" : "neg" }, `HK$${r.netCard.toFixed(2)}`) },
            { t: "WeChat 實收淨額", r: true, f: (r) => h("span", { class: "pos" }, `HK$${r.netWechat.toFixed(2)}`) },
            { t: "Invoice 費", r: true, f: (r) => `HK$${r.invFee.toFixed(2)}` },
          ],
          previewRows
        ),
        {
          flush: true,
          sub: `國際卡 ${(cfg.cardPctRate * 100).toFixed(2)}% + HK$${cfg.cardFixedHkd} · WeChat ${(cfg.wechatPctRate * 100).toFixed(2)}% + HK$${cfg.wechatFixedHkd} · Invoice ${(cfg.invoicePctRate * 100).toFixed(2)}%（上限 HK$${cfg.invoiceCapHkd}）`,
          actions: mounted ? btn("編輯費率", editStripe, { sm: true, tone: "primary", role: "owner", live: true }) : null,
        }
      ),
    ];
  }

  async function emailTab() {
    const ov = await safeGet("/email/overview");
    if (!ov.ok && ov.status === 404) {
      return [banner("warn", "郵件引擎後端路由（/admin/api/email/*）尚未掛載。掛載後可管理 Resend 每日上限、觸發器、廣播、模板與退訂封鎖名單。")];
    }
    if (!ov.ok) return [banner("bad", `無法載入郵件引擎：${ov.error}`)];

    const { settings, budget, resendLive, unsubSecretSet, webhookSecretSet, comebackHookWired, suppressions, campaigns } = ov.data;
    const t = settings.triggers || {};

    const editSettings = () =>
      formDialog(
        "郵件引擎參數",
        [
          { k: "enabled", label: "啟用郵件引擎", type: "checkbox", value: Boolean(settings.enabled), span: 2 },
          { k: "dailyCap", label: "每日總發信上限（UTC）", type: "number", min: 1, max: 100000, value: settings.dailyCap, hint: "Resend Free 預設 90（保留 10 給 OTP）" },
          { k: "otpReserve", label: "OTP／系統信保留額", type: "number", min: 0, max: 5000, value: settings.otpReserve },
          { k: "batchSize", label: "Batch API 單批大小", type: "number", min: 1, max: 100, value: settings.batchSize },
          { k: "lowBalanceDeep", label: "預設低餘額門檻（Deep）", type: "number", step: "0.1", min: 0.1, max: 500, value: t.lowBalanceDeep ?? 5 },
          { k: "comebackDeep", label: "30 日舊客回歸贈額（Deep）", type: "number", step: "0.1", min: 0, max: 50, value: t.comebackDeep ?? 2 },
          { k: "fromAuth", label: "交易信寄件者（From）", value: settings.fromAuth, span: 2 },
          { k: "fromNews", label: "行銷／召回信寄件者（From）", value: settings.fromNews, span: 2 },
          { k: "replyTo", label: "回信地址（Reply-To）", value: settings.replyTo, span: 2 },
        ],
        async (v) => {
          await act("/email/settings", {
            method: "PUT",
            body: {
              enabled: v.enabled,
              dailyCap: v.dailyCap,
              otpReserve: v.otpReserve,
              batchSize: v.batchSize,
              fromAuth: v.fromAuth,
              fromNews: v.fromNews,
              replyTo: v.replyTo,
              triggers: { ...t, lowBalanceDeep: v.lowBalanceDeep, comebackDeep: v.comebackDeep },
            },
          });
          toast("郵件設定已更新");
          refresh();
        },
        { wide: true }
      );

    const newCampaign = () =>
      formDialog(
        "建立並預覽群發郵件",
        [
          { k: "audience", label: "收件對象", type: "select", value: "opted_in", options: AUDIENCES },
          { k: "locale", label: "模板語言", type: "select", value: "zh-Hant", options: [["zh-Hant", "繁體中文"], ["zh-Hans", "簡體中文"], ["en", "English"]] },
          { k: "templateSlug", label: "模板", type: "select", value: "changelog_update", options: [["changelog_update", "changelog_update"], ["winback_14d", "winback_14d"], ["winback_30d_2deep", "winback_30d_2deep"], ["welcome_nudge_48h", "welcome_nudge_48h"], ["low_balance", "low_balance"], ["checkout_abandon", "checkout_abandon"]] },
          { k: "userId", label: "客戶 ID", type: "number", min: 1, when: (v) => v.audience === "user" },
          { k: "group", label: "群組", when: (v) => v.audience === "group" },
          { k: "subject", label: "自訂主旨（選填，留空套用模板）", span: 2 },
          { k: "text", label: "自訂內文（選填，純文字）", type: "textarea", rows: 6, span: 2 },
        ],
        async (v) => {
          const r = await act("/email/campaigns", {
            body: {
              kind: "broadcast",
              templateSlug: v.templateSlug,
              subject: v.subject || undefined,
              text: v.text || undefined,
              segment: { audience: v.audience, locale: v.locale, group: v.group, userId: v.userId },
              queueNow: true,
            },
          });
          toast(`活動 ${r.campaign?.id || ""} 已加入發送佇列`);
          refresh();
        },
        {
          wide: true,
          ok: "確認排隊寄送",
          review: async (v) => {
            const p = await act("/email/campaigns/preview", { body: { templateSlug: v.templateSlug, locale: v.locale, subject: v.subject, text: v.text, segment: { audience: v.audience, group: v.group, userId: v.userId } } });
            return {
              summary: [
                ["符合條件", int(p.matched)],
                ["實際將寄出", `${int(p.will_send)} 位`],
                ["已跳過（退訂／未訂閱）", int(p.skipped_unsub)],
                ["已跳過（退信／封鎖／免洗）", int((p.skipped_suppressed || 0) + (p.skipped_disposable || 0))],
                ["預估耗時", `${int(p.estimated_days_at_daily_cap)} 天（今日剩 ${int(p.daily_budget_left)} 封）`],
                ["樣本", (p.sample || []).join("、") || "—"],
              ],
              note: p.will_send ? "所有非交易信件皆會自動附加 RFC 8058 一鍵退訂標頭，且不包含追蹤像素。" : "沒有可寄送的收件人。",
              extra: p.rendered_preview ? h("pre", { class: "logbox" }, `${p.rendered_preview.subject}\n\n${p.rendered_preview.text}`) : null,
            };
          },
        }
      );

    const openSuppressions = async () => {
      const s = await safeGet("/email/suppressions?limit=100");
      const rows = s.data?.items || [];
      formDialog(
        "退信／封鎖名單",
        [
          { k: "email", label: "手動加入封鎖電郵", required: true, placeholder: "user@example.com" },
          { k: "reason", label: "原因", type: "select", value: "manual", options: [["manual", "manual"], ["hard_bounce", "hard_bounce"], ["complaint", "complaint"], ["invalid", "invalid"]] },
        ],
        async (v) => {
          await act("/email/suppressions", { body: v });
          toast("已加入封鎖名單");
          refresh();
        },
        {
          wide: true,
          ok: "加入封鎖",
          intro: table(
            [
              { t: "電郵", f: (r) => r.email_canonical },
              { t: "原因", f: (r) => pill(r.reason, r.reason === "complaint" ? "bad" : "warn") },
              { t: "時間", f: (r) => time(r.created_at) },
              { t: "", act: true, f: (r) => btn("移除", async () => { await act("/email/suppressions", { method: "DELETE", body: { email: r.email_canonical } }); toast("已移除"); refresh(); }, { sm: true, tone: "ghost", role: "owner", live: true }) },
            ],
            rows,
            { emptyText: "目前無封鎖名單" }
          ),
        }
      );
    };

    const openTemplates = async () => {
      const res = await safeGet("/email/templates");
      const items = res.data?.items || [];
      if (!items.length) return toast("沒有模板資料", "bad");
      formDialog(
        "檢視／編輯郵件模板",
        [
          { k: "pick", label: "選擇模板", type: "select", value: items[0].id, options: items.map((x) => [x.id, `${x.slug} · ${x.locale} (v${x.version})`]), span: 2, onChange: (val, f) => {
            const hit = items.find((x) => x.id === val);
            if (!hit) return;
            f.set("subject_tpl", hit.subject_tpl);
            f.set("text_tpl", hit.text_tpl);
            f.set("html_tpl", hit.html_tpl);
          } },
          { k: "subject_tpl", label: "主旨模板", value: items[0].subject_tpl, span: 2 },
          { k: "text_tpl", label: "純文字模板", type: "textarea", rows: 6, value: items[0].text_tpl, span: 2 },
          { k: "html_tpl", label: "HTML 模板（自動跳脫變數）", type: "textarea", rows: 6, mono: true, value: items[0].html_tpl, span: 2 },
        ],
        async (v) => {
          const hit = items.find((x) => x.id === v.pick);
          if (!hit) return;
          await act("/email/templates", {
            method: "PUT",
            body: { slug: hit.slug, locale: hit.locale, category: hit.category, subject_tpl: v.subject_tpl, text_tpl: v.text_tpl, html_tpl: v.html_tpl },
          });
          toast("模板已另存新版本並啟用");
        },
        { wide: true, ok: "儲存新版本" }
      );
    };

    const notes = [];
    if (!resendLive) notes.push(banner("warn", "尚未設定 RESEND_API_KEY，目前以 Mock 模式執行（不會真實寄信）。"));
    if (!unsubSecretSet) notes.push(banner("bad", "尚未設定 CD_EMAIL_UNSUB_SECRET，所有非交易郵件會自動 fail-closed 停發。"));
    if (!webhookSecretSet) notes.push(banner("warn", "尚未設定 RESEND_WEBHOOK_SECRET，無法接收自動退信／檢舉 Webhook。"));
    if (!comebackHookWired) notes.push(banner("warn", "尚未注入 grantBonusDeep 回呼；30 日舊客 2 Deep 回歸額度暫不自動發放。"));

    return [
      ...notes,
      h(
        "div",
        { class: "grid g4" },
        kpi("今日已寄出", `${int(budget.totalSentToday)} / ${int(budget.dailyCap)}`, `OTP 保留 ${int(budget.otpReserve)}`),
        kpi("行銷／召回剩餘配額", int(budget.marketingRemaining)),
        kpi("封鎖名單總數", int(suppressions.total), `退信 ${int(suppressions.hardBounce)} · 檢舉 ${int(suppressions.complaint)}`),
        kpi("活動紀錄", int(campaigns.length))
      ),
      h(
        "div",
        { class: "grid g2" },
        card(
          "自動化觸發開關",
          h(
            "div",
            { class: "gap-m" },
            TRIGGER_META.map(([k, label]) =>
              h(
                "div",
                { class: "row between" },
                h("span", {}, label, k === "comebackEnabled" ? sub(`每次 +${dec(t.comebackDeep ?? 2, 1)} Deep · 每季限一次`) : null),
                toggle(
                  Boolean(t[k]),
                  async (val, el) => {
                    el.disabled = true;
                    try {
                      await act("/email/settings", { method: "PUT", body: { triggers: { ...t, [k]: val } } });
                      t[k] = val;
                      toast(`${label}已${val ? "開啟" : "關閉"}`);
                    } catch (e) {
                      el.checked = !val;
                      toast(e.message, "bad");
                    } finally {
                      el.disabled = false;
                    }
                  },
                  { disabled: !isOwner, label }
                )
              )
            )
          ),
          {
            actions: [
              btn("Dry-Run 試跑", async () => {
                const r = await act("/email/triggers/run", { body: { dryRun: true } });
                toast(`試跑完成：預估觸發 ${int(r.triggered)} 封`);
              }, { sm: true, role: "owner" }),
              btn("立即執行", async () => {
                if (!(await confirmBox("執行自動化觸發", "將立即評估並發送符合條件的生命週期郵件（含已開啟之 30 日舊客 2 Deep）。", { ok: "執行", danger: true }))) return;
                const r = await act("/email/triggers/run", { body: { dryRun: false } });
                toast(`已觸發 ${int(r.triggered)} 封`);
                refresh();
              }, { sm: true, tone: "primary", role: "owner", live: true }),
            ],
          }
        ),
        card(
          "配額與發信設定",
          kv([
            ["總開關", pill(settings.enabled ? "啟用中" : "已停用", settings.enabled ? "ok" : "bad")],
            ["交易 From", settings.fromAuth],
            ["行銷 From", settings.fromNews],
            ["Reply-To", settings.replyTo],
            ["單批上限", `${int(settings.batchSize)} / 請求`],
            ["低餘額門檻", `${dec(t.lowBalanceDeep ?? 5, 1)} Deep`],
            ["回歸贈額", `${dec(t.comebackDeep ?? 2, 1)} Deep`],
          ]),
          {
            actions: [
              btn("模板", openTemplates, { sm: true, role: "owner" }),
              btn("封鎖名單", openSuppressions, { sm: true, role: "owner" }),
              btn("編輯參數", editSettings, { sm: true, tone: "primary", role: "owner", live: true }),
            ],
          }
        )
      ),
      card(
        "群發活動佇列（斷點續傳）",
        table(
          [
            { t: "模板／ID", f: (c) => [h("b", {}, c.template_slug), sub(`${c.id} · ${time(c.created_at)}`)] },
            { t: "狀態", f: (c) => pill(...(CAMP_STATUS[c.status] || [c.status, ""])) },
            { t: "已寄出", r: true, f: (c) => int(c.sent_count) },
            { t: "跳過", r: true, f: (c) => int(c.skipped_count) },
            { t: "失敗", r: true, f: (c) => int(c.failed_count) },
            { t: "游標 UID", r: true, f: (c) => int(c.cursor_user_id) },
            {
              t: "操作",
              act: true,
              f: (c) =>
                h(
                  "div",
                  { class: "row" },
                  ["queued", "sending"].includes(c.status) ? btn("暫停", async () => { await act(`/email/campaigns/${c.id}/pause`); refresh(); }, { sm: true, role: "owner", live: true }) : null,
                  c.status === "paused" ? btn("恢復", async () => { await act(`/email/campaigns/${c.id}/resume`); refresh(); }, { sm: true, role: "owner", live: true }) : null,
                  ["draft", "paused", "queued", "sending"].includes(c.status) ? btn("取消", async () => { await act(`/email/campaigns/${c.id}/cancel`); refresh(); }, { sm: true, tone: "ghost", role: "owner", live: true }) : null
                ),
            },
          ],
          campaigns,
          { emptyText: "尚未建立群發活動" }
        ),
        {
          flush: true,
          sub: "重啟自動自 cursor_user_id 續傳，不會重複寄送",
          actions: btn("建立群發活動", newCampaign, { sm: true, tone: "primary", role: "owner", live: true }),
        }
      ),
    ];
  }

  async function funnelTab() {
    const res = await safeGet("/analytics/funnel");
    if (!res.ok) {
      return [
        card(
          "轉化漏斗總覽",
          empty(
            res.status === 404
              ? "漏斗統計介面（/admin/api/analytics/funnel）尚未掛載。待整合 one-api.db + intents.json + orders.json + invite-ladder.json 後，將顯示註冊 → 首呼 → 付款意圖 → 付費 → 30 日復購 → 邀請達標完整轉化。"
              : `讀取失敗：${res.error}`
          )
        ),
      ];
    }
    const f = res.data?.funnel || res.data || {};
    const stages = [
      ["註冊用戶", f.registered ?? 0],
      ["24h 內首筆呼叫", f.first_call_24h ?? 0],
      ["發起儲值意圖", f.first_paid_intent ?? 0],
      ["完成首次付費", f.first_paid_settled ?? 0],
      ["30 日復購", f.repeat_paid_30d ?? 0],
      ["邀請達標（≥30 Deep）", f.invited_qualified ?? 0],
    ];
    const base = Math.max(1, stages[0][1]);
    return [
      card(
        "核心轉化漏斗",
        table(
          [
            { t: "階段", f: (r) => r[0] },
            { t: "人數", r: true, f: (r) => int(r[1]) },
            { t: "相對註冊轉化率", r: true, f: (r) => pct(r[1] / base, 1) },
          ],
          stages
        ),
        { flush: true }
      ),
      res.data?.byDomainFamily?.length
        ? card(
            "依信箱網域分布",
            table(
              [
                { t: "網域族群", f: (r) => r.family },
                { t: "註冊", r: true, f: (r) => int(r.registered) },
                { t: "已付費", r: true, f: (r) => int(r.paid) },
                { t: "付費率", r: true, f: (r) => pct(r.registered ? r.paid / r.registered : 0, 1) },
              ],
              res.data.byDomainFamily
            ),
            { flush: true }
          )
        : null,
    ];
  }

  await tabView(
    ctx,
    [
      ["checkin", "簽到設定"],
      ["stripe", "Stripe 費率"],
      ["email", "郵件與召回"],
      ["funnel", "漏斗總覽"],
    ],
    (t) => ({ checkin: checkinTab, stripe: stripeTab, email: emailTab, funnel: funnelTab })[t]()
  );
}
