import { act, api, banner, bar, btn, card, compact, confirmRun, dec, deep, dialog, duration, empty, errorBox, formDialog, h, int, kpi, kv, localList, mount, pill, select, skeleton, tabView, table, time, toast, usd } from "../ui.js";
import { customerLink, customerPicker, lookupCustomer, mono, sub } from "./shared.js";
import { MODE } from "./tokens.js";

const ST = { intent: ["待付款", "warn"], paid_unredeemed: ["已付款未啟用", "info"], queued: ["排隊中", "info"], active: ["使用中", "ok"], expired: ["已過期", ""], failed: ["失敗", "bad"], paused: ["已暫停", "warn"], revoked: ["已撤銷", "bad"], refunded: ["已退款", "bad"] };
const stPill = (s) => pill(...(ST[s] || [s, ""]));
const CARD = { unused: ["未使用", "info"], queued: ["排隊中", "info"], active: ["生效中", "ok"], expired: ["已過期", ""], refunded: ["已退款", "bad"] };
const cardPill = (s) => pill(...(CARD[s] || [s, ""]));
const FAIL = { pay_unknown: "付款狀態不明", consume_failed: "兌換失敗", consume_unconfirmed: "兌換未確認", refused_after_expiry: "過期後被拒", refund_after_activation: "啟用後退款", admin_grant: "管理員發放" };
const AUD = { grant: "發放", pause: "暫停", resume: "恢復", extend: "延長", revoke: "撤銷", reset_card: "記錄重置卡", refund_card: "退款並作廢卡片", config_write: "修改設定" };
const TIER = { go: "Go", plus: "Go Plus", pro: "Pro", max: "Max" };
const SOURCE = { channels: "依啟用中的上游帳號自動計算", default: "通道狀態資料過舊，以全部設定帳號計算", total: "管理員設定的總額" };
const cny = (v) => (v == null ? "—" : `¥${Number(v).toFixed(2)}`);
const WIN = [["5h", "5 小時"], ["24h", "24 小時"], ["7d", "7 天"], ["30d", "30 天"]];

export default async function (ctx) {
  const d = await api("/passes", { timeout: 70000 });
  if (!d.available) return ctx.show(card("通行證", empty("付款服務尚未提供通行證功能。")));
  const S = d.summary, E = d.engine, C = E.config || {}, pool = E.pool || {};
  const plans = C.plans || [];
  const liveOf = (sku) => (sku ? E.liveOptions?.find((o) => o.sku_id === sku) : null);
  const saveEngine = async (config) => { await act("/passes/engine", { method: "PUT", body: { config } }); toast("通行證設定已儲存"); ctx.reload(); };
  const grant = (userId) => formDialog("發放通行證", [
    { k: "userId", label: "客戶 ID", type: "number", min: 1, step: 1, value: userId, required: true },
    { k: "planId", label: "方案", type: "select", value: plans[0]?.id, options: plans.map((p) => [p.id, p.name]) },
  ], async (v, idempotencyKey) => { await act("/passes/grant", { body: { ...v, idempotencyKey } }); toast("已發放通行證"); ctx.reload(); }, { ok: "發放", extra: customerPicker("userId", userId), review: async (v) => {
    const p = plans.find((x) => x.id === v.planId);
    if (!p) throw new Error("請選擇方案");
    const c = await lookupCustomer(v.userId);
    return { summary: [["客戶", c.label], ["方案", p.name], ["有效期", WIN.find(([k]) => k === p.window)?.[1] || p.window], ["用量上限", usd(p.hard_usd)], ["售價", cny(liveOf(p.sku_id)?.price ?? p.price_cny)]], note: `為 ${c.username} 發放「${p.name}」。若已有卡片生效，這張會排隊。不會收費。` };
  } });
  ctx.tools(btn("同步上游資料", async () => { await act("/passes/sync"); toast("已同步倍率、帳號等級與重置時間"); ctx.reload(); }, { role: "owner", live: true }), btn("發放通行證", () => grant(), { tone: "primary", role: "owner", live: true }));

  function detail(p) {
    const dlg = dialog(p.display_name || p.sku_id || "通行證", skeleton(1), { drawer: true });
    const load = async () => {
      mount(dlg.body, skeleton(1));
      try {
        const x = await api(`/passes/${encodeURIComponent(p.id)}`, { timeout: 70000 });
        const u = x.usage;
        mount(dlg.body, h("div", { class: "stack" },
          card("通行證", kv([["客戶", customerLink(p.uid, p.username)], ["狀態", stPill(x.status)], ["金額", cny(x.gross_cny)], ["手續費", cny(x.fee_cny)], ["實收", cny(x.net_cny)], ["付款時間", time(x.paid_at)], ["啟用時間", time(x.redeemed_at)], ["有效期間", x.valid_from ? `${time(x.valid_from)} → ${time(x.valid_until)}` : "—"], ["用量", `${dec(x.usage_used)} / ${x.usage_cap ?? "—"}`], ["交易編號", mono(x.trade_no)], ["即時剩餘次數", x.live_remaining ? (x.live_remaining.error ? "查詢失敗" : x.live_remaining.remaining ?? "—") : "未查詢"]])),
          card("卡片", table([{ t: "卡片", f: (c) => c.name }, { t: "狀態", f: (c) => cardPill(c.status) }, { t: "有效期間", f: (c) => (c.valid_from ? `${time(c.valid_from)} → ${time(c.valid_until)}` : "啟用後開始") }], x.cards || [], { emptyText: "沒有卡片", dense: true }), { flush: true }),
          card("期間用量", u?.ok ? kv([["請求", int(u.requests)], ["Tokens", compact(u.tokens)], ["快取命中", compact(u.cache_hit_tokens)], ["完整 / Eco 路由", `${int(u.flash)} / ${int(u.eco)}`], ["錢包用量", deep(u.wallet_deep)]]) : empty("沒有用量資料")),
          card("事件", table([{ t: "時間", f: (e) => time(e.at) }, { t: "事件", f: (e) => FAIL[e.kind] || e.kind }], x.events || [], { emptyText: "沒有事件", dense: true }), { flush: true })));
      } catch (e) { mount(dlg.body, errorBox(e, load)); }
    };
    load();
  }

  const windowBar = (label, w) => w && h("div", { class: "meter-row" }, h("div", { class: "row between" }, h("span", {}, label), h("span", { class: "num" }, `${dec(w.burned_credits_usd)} / ${dec(w.budget_credits_usd)} 點`)), bar([[w.budget_credits_usd ? w.burned_credits_usd / w.budget_credits_usd : 0, w.exhausted ? "var(--c4)" : w.alert ? "var(--c3)" : "var(--c1)"]]));

  function overview() {
    const fails = Object.entries(S.failures || {});
    return [
      S.switched_on === false ? banner("warn", "通行證目前關閉（CD_PASS_ENABLED 未開啟）。客戶看不到通行證，已購買的卡片保留在卡包中。") : !S.configured ? banner("warn", "尚未設定通行證付款金鑰，客戶暫時無法購買。") : null,
      pool.pass_blocked ? banner("bad", "通行證目前暫停接納新請求。") : null,
      h("div", { class: "grid g4" },
        kpi("今日銷售", cny(S.today?.gross_cny), `${int(S.today?.count)} 張 · 實收 ${cny(S.today?.net_cny)}`),
        kpi("本月銷售", cny(S.month?.gross_cny), `${int(S.month?.count)} 張 · 實收 ${cny(S.month?.net_cny)}`),
        kpi("使用中", int(S.active), `未啟用 ${int(S.paid_unredeemed)} · 排隊中 ${int(S.queued)} · 今日到期 ${int(S.expired_today)}`),
        kpi("24 小時用量", usd((E.pilot.official_micro_usd_24h || 0) / 1e6), `上游 ${dec((E.pilot.upstream_micro_usd_24h || 0) / 1e6)} 點 · 快取命中 ${E.pilot.cache_hit_pct ?? 0}%`)),
      h("div", { class: "grid g2" },
        card("共用額度池", h("div", { class: "stack" }, windowBar("7 天", pool.window_7d), pool.window_5h?.applies ? windowBar("5 小時", pool.window_5h) : null,
          kv([["計入帳號", `${int(pool.accounts)} 個（${Object.entries(pool.account_tiers || {}).map(([t, n]) => `${TIER[t] || t} ×${n}`).join("、") || "—"}）`], ["額度來源", SOURCE[pool.budget_source] || pool.budget_source || "—"],
            !pool.window_5h?.applies && ["5 小時窗口", `僅顯示 Go 帳號用量（${dec(pool.window_5h?.burned_credits_usd)} / ${dec(pool.window_5h?.budget_credits_usd)} 點）；有 Go Plus 帳號啟用時不限制通行證`],
            ["下次重置", pool.reset_countdown_ms == null ? "—" : `${duration(pool.reset_countdown_ms / 1000)}後`], ["剩餘可用牌價（完整）", usd(pool.remaining_face_usd?.flash_1214)], ["剩餘可用牌價（Eco）", usd(pool.remaining_face_usd?.eco)], ["用量來源", pool.burn_source === "consume_logs" ? "全部請求日誌" : "僅通行證用量"], ["未結算預扣", int(d.openHolds)]]))),
        card("異常事件", fails.length ? kv(fails.map(([k, n]) => [FAIL[k] || k, int(n)])) : empty("沒有異常事件"))),
      card("本月各方案銷售", table([{ t: "方案", f: (r) => r.display_name }, { t: "數量", r: true, f: (r) => int(r.count) }, { t: "銷售額", r: true, f: (r) => cny(r.gross_cny) }, { t: "手續費", r: true, f: (r) => cny(r.fee_cny) }, { t: "實收", r: true, f: (r) => cny(r.net_cny) }], S.month?.by_sku || [], { emptyText: "本月尚未售出通行證" }), { flush: true }),
    ];
  }

  function sales() {
    const status = ctx.params.status || "";
    const rows = d.passes.filter((p) => !status || p.status === status);
    return card("銷售紀錄", localList(rows, (list) => table([
      { t: "方案", f: (p) => [p.display_name || p.sku_id || "—", sub(p.sku_id)] }, { t: "客戶", f: (p) => customerLink(p.uid, p.username) },
      { t: "金額", r: true, f: (p) => cny(p.gross_cny) }, { t: "付款時間", f: (p) => time(p.paid_at) }, { t: "到期", hide: true, f: (p) => time(p.valid_until) }, { t: "狀態", f: (p) => stPill(p.status) },
    ], list, { onRow: detail, emptyText: "沒有通行證紀錄" }), { match: (p) => `${p.username} ${p.user_id} ${p.display_name} ${p.sku_id} ${p.trade_no}`, placeholder: "搜尋客戶、方案、交易編號", filters: select([["", "全部狀態"], ...["intent", "paid_unredeemed", "queued", "active", "expired", "refunded", "failed"].map((k) => [k, ST[k][0]])], status, (v) => { ctx.setParams({ status: v }); ctx.reload(); }, { "aria-label": "狀態" }) }), { flush: true });
  }

  function wallet() {
    const status = ctx.params.card || "";
    const rows = d.cards.filter((c) => !status || c.status === status);
    const count = (k) => d.cards.filter((c) => c.status === k).length;
    const refund = (c) => formDialog(`退款並作廢卡片 · ${c.username || `#${c.userId}`}`, [
      { k: "reason", label: "退款原因", type: "textarea", required: true, span: 2 },
    ], async (v) => { await act("/passes/refund-card", { body: { userId: c.userId, cardId: c.id, reason: v.reason } }); toast("卡片已作廢"); ctx.reload(); }, {
      ok: "確認作廢", danger: true,
      intro: banner("warn", "此操作只作廢卡片。請先在付款商後台把款項退回客戶，或在訂單頁對該訂單退款。"),
      review: (v) => ({ summary: [["客戶", c.username || `#${c.userId}`], ["卡片", c.name], ["退款原因", v.reason]], note: "作廢後此卡不能再啟用。" }),
    });
    return [
      h("div", { class: "grid g4" }, kpi("未使用", int(count("unused")), "可申請退款"), kpi("生效中", int(count("active")), `排隊中 ${int(count("queued"))}`), kpi("已過期", int(count("expired"))), kpi("已退款", int(count("refunded")))),
      card("卡包卡片", localList(rows, (list) => table([
        { t: "客戶", f: (c) => customerLink(c.userId, c.username) }, { t: "卡片", f: (c) => [c.name, sub(c.planId)] }, { t: "購買時間", f: (c) => time(c.paidAt) },
        { t: "有效期間", f: (c) => (c.from ? `${time(c.from)} → ${time(c.until)}` : "啟用後開始") }, { t: "狀態", f: (c) => [cardPill(c.status), c.activating ? sub("啟用確認中") : null] },
        { t: "", act: true, f: (c) => (c.refundable ? btn("退款作廢", () => refund(c), { sm: true, tone: "danger", role: "owner", live: true }) : c.status === "refunded" && c.refundReason ? sub(c.refundReason) : null) },
      ], list, { emptyText: "卡包內沒有卡片" }), { match: (c) => `${c.username} ${c.userId} ${c.name} ${c.planId}`, placeholder: "搜尋客戶或卡片", filters: select([["", "全部狀態"], ...Object.entries(CARD).map(([k, v]) => [k, v[0]])], status, (v) => { ctx.setParams({ card: v }); ctx.reload(); }, { "aria-label": "卡片狀態" }) }), { flush: true }),
    ];
  }

  function ents() {
    const who = (e) => e.username || `#${e.userId}`;
    return [
      card("客戶權益", localList(d.entitlements, (list) => table([
        { t: "客戶", f: (e) => customerLink(e.userId, e.username) }, { t: "方案", f: (e) => [e.name, sub(e.source === "admin_grant" ? "管理員發放" : "購買")] },
        { t: "開始", hide: true, f: (e) => time(e.from) }, { t: "到期", f: (e) => time(e.until) }, { t: "用量", r: true, f: (e) => `${dec(e.used)}${e.cap != null ? ` / ${dec(e.cap)}` : ""}` }, { t: "狀態", f: (e) => stPill(e.status) },
        // Actions go to the same entitlement the sidecar acts on: the latest one that is not queued.
        { t: "", act: true, f: (e) => (!e.current ? null : [
          e.status !== "expired" ? btn(e.status === "paused" ? "恢復" : "暫停", () => confirmRun(e.status === "paused" ? "恢復通行證" : "暫停通行證", `${e.status === "paused" ? "恢復" : "暫停"} ${who(e)} 的通行證？`, () => act("/passes/pause", { body: { userId: e.userId, paused: e.status !== "paused" } }), { after: ctx.reload }), { sm: true, role: "operator", live: true }) : null,
          btn("延長", () => formDialog(`延長 ${who(e)} 的通行證`, [{ k: "hours", label: "延長時數", type: "number", min: 1, max: 8784, value: 24, required: true, span: 2 }], async (v) => { await act("/passes/extend", { body: { userId: e.userId, hours: v.hours } }); toast("已延長"); ctx.reload(); }, { ok: "延長" }), { sm: true, role: "owner", live: true }),
          btn("撤銷", () => confirmRun("撤銷通行證", `撤銷 ${who(e)} 目前的通行證？撤銷後無法恢復，排隊中的卡片會提前開始。`, () => act("/passes/revoke", { body: { userId: e.userId } }), { danger: true, done: "已撤銷", after: ctx.reload }), { sm: true, tone: "danger", role: "owner", live: true }),
        ]) },
      ], list, { emptyText: "尚無客戶權益" }), { match: (e) => `${e.username} ${e.userId} ${e.name}`, placeholder: "搜尋客戶或方案" }), { flush: true }),
      card("金鑰計費模式", table([{ t: "客戶", f: (b) => customerLink(b.userId, b.username) }, { t: "金鑰", f: (b) => (b.tokenId ? `#${b.tokenId}` : "—") }, { t: "模式", f: (b) => pill(MODE[b.mode] || b.mode) }, { t: "更新時間", f: (b) => time(b.at) }], d.billingModes, { emptyText: "所有金鑰都使用預設模式", dense: true }), { flush: true }),
    ];
  }

  function planForm(p) {
    const x = p || { kind: "day", window: "24h", route: "eco", concurrency: 1, tok_s: 30, soft_usd: 5, soft_tok_s: 12, hard_usd: 10, max_input: 128000 };
    const live = E.liveOptions;
    const n = (k, label, o = {}) => ({ k, label, type: "number", min: 0, value: x[k] ?? "", section: "限制", ...o });
    formDialog(p ? `編輯方案 · ${p.name}` : "新增方案", [
      { k: "id", label: "方案 ID", value: x.id, required: true, disabled: p ? "方案 ID 不能更改" : false, section: "基本資料" },
      { k: "name", label: "名稱", value: x.name, required: true, section: "基本資料" },
      { k: "kind", label: "類型", type: "select", value: x.kind, options: [["day", "日卡"], ["week", "週卡"], ["month", "月卡"]], section: "基本資料" },
      { k: "window", label: "有效期", type: "select", value: x.window, options: WIN, section: "基本資料" },
      { k: "price_cny", label: "參考售價（CNY）", type: "number", min: 0, value: x.price_cny ?? "", section: "基本資料", hint: "對應付款商品後，名稱與售價以 OPCPay 為準" },
      live ? { k: "sku_id", label: "付款商品", type: "select", value: x.sku_id || "", options: [["", "未對應"], ...live.map((o) => [o.sku_id, `${o.display_name} · ¥${o.price}`]), ...(x.sku_id && !live.some((o) => o.sku_id === x.sku_id) ? [[x.sku_id, `${x.sku_id}（OPCPay 目前沒有此商品）`]] : [])], section: "基本資料" }
        : { k: "sku_id", label: "付款商品 ID", value: x.sku_id || "", section: "基本資料", hint: "目前讀不到 OPCPay 商品清單" },
      { k: "published", label: "上架銷售", type: "checkbox", value: x.published, span: 2, section: "基本資料" },
      { k: "route", label: "路由", type: "select", value: x.route, options: [["eco", "Eco 路由"], ["fast_then_eco", "先完整後 Eco"]], section: "限制" },
      n("concurrency", "並發", { min: 1, step: 1 }), n("tok_s", "速度（tok/s）", { min: 1, step: 1 }), n("max_input", "輸入上限（tokens）", { min: 1, step: 1 }),
      n("soft_usd", "降速門檻（USD）"), n("soft_tok_s", "降速後速度", { min: 1, step: 1 }), n("hard_usd", "用量上限（USD）"),
      n("eco_concurrency", "Eco 並發", { min: 1, step: 1, when: (v) => v.route === "fast_then_eco" }), n("eco_tok_s", "Eco 速度", { min: 1, step: 1, when: (v) => v.route === "fast_then_eco" }),
      n("throttle_usd", "節流門檻（USD）", { when: (v) => v.route === "fast_then_eco" }),
    ], (v) => {
      if (!p && plans.some((y) => y.id === v.id)) throw new Error("方案 ID 已存在");
      const taken = plans.find((y) => v.sku_id && y.sku_id === v.sku_id && y.id !== (p ? p.id : v.id));
      if (taken) throw new Error(`此付款商品已對應到「${taken.name}」`);
      const { prefer_plus, ...base } = x;
      const next = { ...base, eco_concurrency: null, eco_tok_s: null, throttle_usd: null, ...v, sku_id: v.sku_id || null, id: p ? p.id : v.id };
      return saveEngine({ ...C, plans: p ? plans.map((y) => (y.id === p.id ? next : y)) : [...plans, next] });
    }, { wide: true, review: true });
  }

  function engineForm() {
    const f = (k, label, value, section, o = {}) => ({ k, label, type: "number", min: 0, value, required: true, section, ...o });
    const opt = (v) => (v === "" || v == null ? null : Number(v));
    formDialog("通行證引擎設定", [
      f("flash_1214", "完整路由倍率", C.multipliers?.flash_1214, "成本", { min: 0.01 }), f("eco", "Eco 路由倍率", C.multipliers?.eco, "成本", { min: 0.01 }),
      f("monthly_fee_usd", "月費（USD）", C.monthly_fee_usd, "成本"), f("reset_card_cost_usd", "重置卡成本（USD）", C.reset_card_cost_usd, "成本"),
      f("cny_per_usd", "CNY 匯率", C.fx?.cny_per_usd, "成本", { min: 0.01 }), f("hkd_per_usd", "HKD 匯率", C.fx?.hkd_per_usd, "成本", { min: 0.01 }),
      f("alert_pct", "告警比例（%）", C.pool?.alert_pct, "額度池", { min: 1, max: 100 }),
      { k: "total_7d_credits_usd", label: "7 天總額覆寫（點）", type: "number", min: 0, value: C.pool?.total_7d_credits_usd ?? "", section: "額度池", hint: `留空則按啟用帳號的等級自動計算，目前 ${dec(pool.window_7d?.budget_credits_usd)} 點` },
      { k: "total_5h_credits_usd", label: "5 小時總額覆寫（點）", type: "number", min: 0, value: C.pool?.total_5h_credits_usd ?? "", section: "額度池", hint: "留空則為 Go 帳號 5 小時額度之和；設定後 5 小時窗口一律生效" },
      f("shield_7d_credits_usd", "7 天保留", C.pool?.shield_7d_credits_usd, "額度池"),
      f("shield_5h_credits_usd", "5 小時保留", C.pool?.shield_5h_credits_usd, "額度池"),
      f("reset_cards_per_owner_utc_month", "每月重置卡上限", C.pool?.reset_cards_per_owner_utc_month, "額度池", { min: 1, step: 1 }),
      f("reserved_slots", "錢包保留名額", C.payg?.reserved_slots, "並發與濫用", { step: 1 }), f("max_inflight", "總並發上限", C.payg?.max_inflight, "並發與濫用", { min: 1, step: 1 }),
      f("min_requests", "濫用檢查最少請求", C.abuse?.min_requests, "並發與濫用", { min: 1, step: 1 }), f("min_prompt_tokens", "濫用檢查最少輸入", C.abuse?.min_prompt_tokens, "並發與濫用", { min: 1, step: 1 }),
      f("max_cache_hit_pct", "濫用快取命中上限（%）", C.abuse?.max_cache_hit_pct, "並發與濫用"),
    ], (v) => saveEngine({
      ...C, multipliers: { ...C.multipliers, flash_1214: v.flash_1214, eco: v.eco }, fx: { cny_per_usd: v.cny_per_usd, hkd_per_usd: v.hkd_per_usd }, monthly_fee_usd: v.monthly_fee_usd, reset_card_cost_usd: v.reset_card_cost_usd,
      pool: { ...C.pool, alert_pct: v.alert_pct, total_7d_credits_usd: opt(v.total_7d_credits_usd), total_5h_credits_usd: opt(v.total_5h_credits_usd), shield_7d_credits_usd: v.shield_7d_credits_usd, shield_5h_credits_usd: v.shield_5h_credits_usd, reset_cards_per_owner_utc_month: v.reset_cards_per_owner_utc_month },
      payg: { reserved_slots: v.reserved_slots, max_inflight: v.max_inflight }, abuse: { min_requests: v.min_requests, min_prompt_tokens: v.min_prompt_tokens, max_cache_hit_pct: v.max_cache_hit_pct },
    }), { wide: true, review: () => ({ note: "成本倍率會同步到上游帳號池。" }) });
  }

  function settings() {
    const drift = (d.shared.flash_1214 != null && d.shared.flash_1214 !== C.multipliers?.flash_1214) || (d.shared.eco != null && d.shared.eco !== C.multipliers?.eco);
    return [
      drift ? banner("warn", `通行證倍率與上游帳號池不一致（上游：完整 ${d.shared.flash_1214}×、Eco ${d.shared.eco}×）。按「同步上游資料」以上游為準。`) : null,
      E.liveOptions == null ? banner("warn", "目前讀不到 OPCPay 商品清單，方案只能以商品 ID 對應。") : null,
      card("方案", table([
        { t: "方案", f: (p) => [h("b", {}, p.name), sub(p.id)] },
        { t: "付款商品", f: (p) => (p.sku_id ? [liveOf(p.sku_id)?.display_name || (E.liveOptions ? pill("OPCPay 無此商品", "bad") : "—"), sub(p.sku_id)] : "未對應") },
        { t: "售價", r: true, f: (p) => (liveOf(p.sku_id) ? cny(liveOf(p.sku_id).price) : cny(p.price_cny)) }, { t: "有效期", f: (p) => WIN.find(([k]) => k === p.window)?.[1] || p.window },
        { t: "並發 / 速度", r: true, hide: true, f: (p) => `${p.concurrency} / ${p.tok_s}` }, { t: "用量上限", r: true, f: (p) => usd(p.hard_usd) }, { t: "狀態", f: (p) => pill(p.published ? "上架中" : "未上架", p.published ? "ok" : "") },
        { t: "", act: true, f: (p) => btn("編輯", () => planForm(p), { sm: true, role: "owner", live: true }) },
      ], plans), { flush: true, actions: btn("新增方案", () => planForm(), { sm: true, role: "owner", live: true }) }),
      h("div", { class: "grid g2" },
        card("上游帳號額度", table([{ t: "通道", f: (a) => `#${a.id}` }, { t: "等級", f: (a) => TIER[a.tier] || a.tier }, { t: "7 天", r: true, f: (a) => `${dec(a.credits_7d)} 點` }, { t: "5 小時", r: true, f: (a) => (a.credits_5h == null ? "—" : `${dec(a.credits_5h)} 點`) }], pool.account_list || [], { emptyText: "沒有啟用中的帳號", dense: true }), { flush: true, sub: "等級與點數來自上游帳號設定，按「同步上游資料」更新" }),
        card("引擎設定", kv([["成本倍率", `完整 ${C.multipliers?.flash_1214}× · Eco ${C.multipliers?.eco}×`], ["7 天額度", `${dec(pool.window_7d?.budget_credits_usd)} 點（保留 ${C.pool?.shield_7d_credits_usd}）${C.pool?.total_7d_credits_usd ? " · 手動覆寫" : ""}`], ["告警比例", `${C.pool?.alert_pct}%`], ["並發", `總上限 ${C.payg?.max_inflight} · 錢包保留 ${C.payg?.reserved_slots}`], ["匯率", `CNY ${C.fx?.cny_per_usd} · HKD ${C.fx?.hkd_per_usd}`], ["更新時間", time(C.updated_at)]]), { actions: btn("編輯", engineForm, { sm: true, role: "owner", live: true }) })),
      card("重置卡紀錄", table([{ t: "帳號", f: (r) => [r.owner, sub(r.note)] }, { t: "成本", r: true, f: (r) => usd(r.cost_usd) }, { t: "時間", f: (r) => time(r.at) }], [...E.resetCards].reverse().slice(0, 20), { emptyText: "沒有重置卡紀錄", dense: true }), { flush: true, actions: btn("記錄", () => formDialog("記錄重置卡", [{ k: "owner", label: "上游帳號", required: true, span: 2 }, { k: "note", label: "備註", span: 2 }], async (v) => { const r = await act("/passes/reset-card", { body: v }); toast(`已記錄（本月 ${r.used} / ${r.max}）`); ctx.reload(); }), { sm: true, role: "operator", live: true }) }),
      card("操作紀錄", table([{ t: "時間", f: (a) => time(a.at) }, { t: "操作人", f: (a) => a.actor || "—" }, { t: "動作", f: (a) => AUD[a.action] || a.action || "—" }, { t: "對象", f: (a) => (a.userId ? customerLink(String(a.userId).replace("cd_uid_", "")) : a.owner || a.cardId || "—") }], [...E.audit].reverse(), { emptyText: "沒有紀錄", dense: true }), { flush: true }),
    ];
  }

  await tabView(ctx, [["overview", "概覽"], ["sales", "銷售"], ["wallet", "卡包"], ["ents", "客戶權益"], ["settings", "方案與設定"]], (t) => ({ overview, sales, wallet, ents, settings })[t]());
}
