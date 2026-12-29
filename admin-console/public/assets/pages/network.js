import { act, ago, api, banner, bar, btn, can, card, changed, chart, confirmRun, dec, empty, formDialog, h, hm, int, kpi, kv, latencyClass, pct, pill, seg, tabView, table, time, toast } from "../ui.js";
import { logsHref } from "./logs.js";
import { CHANNEL, STATUS, levelPill, serviceList, statusHero, uptimeBars, uptimeText } from "./shared.js";

const sec = (v) => (v == null ? "—" : pill(`${dec(v, 1)} 秒`, latencyClass(v)));
const ms = (v) => (v == null ? "—" : `${int(v)} ms`);
const RANGES = [["today", "今日"], ["24h", "24 小時"], ["7d", "7 天"], ["30d", "30 天"]];

const PROBE_ERR = { probe_key_missing: "未設定探測金鑰", kimi_gateway_unavailable: "Kimi 閘道無法使用", "fetch failed": "連線失敗" };
function degradedBanner(latest) {
  if (!latest || latest.state !== "degraded" || latest.completion_ok !== true) return null;
  const failed = [latest.gateway_ok === false ? "閘道" : null, latest.status_ok === false ? "狀態介面" : null].filter(Boolean);
  if (failed.length) return banner("warn", `最近一次真實請求成功，但${failed.join("、")}檢查失敗，所以記為降級。`);
  if (typeof latest.ms === "number" && latest.ms >= 2500) return banner("warn", `最近一次真實請求成功，但耗時 ${int(latest.ms)} ms，超過 2500 ms，所以記為降級。服務卡片只檢查連線，所以仍可顯示正常。`);
  return banner("warn", "最近一次真實請求成功，但這次探測記為降級。");
}
export function probeError(e) {
  if (!e) return "";
  const m = /^completion_http_(\d+)$/.exec(e);
  if (m) return `模型請求失敗（HTTP ${m[1]}）`;
  if (/abort|timeout|timed out/i.test(e)) return "探測逾時";
  return PROBE_ERR[e] || e;
}
const go = (f) => { location.hash = logsHref(f); };

export default async function (ctx) {
  ctx.auto = 60000;
  const range = RANGES.some(([k]) => k === ctx.params.range) ? ctx.params.range : "24h";
  const d = await api(`/network?range=${range}`);
  const st = d.status, L = d.latency, g = d.gateway, p = d.policy, pay = d.payments;
  const rows = L.series.map((r) => ({ ...r, label: time(r.at) }));
  const xl = (r) => (L.bucketSec >= 86400 ? time(r.at).slice(5, 10) : range === "7d" ? time(r.at).slice(5, 10) : hm(r.at));
  const policy = async (body, msg = "設定已更新") => { await act("/network/policy", { method: "PUT", body }); toast(msg); ctx.reload(); };

  const probe = async () => {
    const r = await act("/network/probe");
    toast(r.cached ? "沿用最近一次探測結果" : `DeepSeek 探測完成：${STATUS[r.sample?.state]?.[0] || "完成"}`);
    ctx.reload();
  };
  const probeKimi = async () => {
    const r = await act("/network/probe-kimi");
    toast(r.ok ? `Kimi 探測完成：${STATUS[r.sample?.state]?.[0] || "完成"}` : `Kimi 探測失敗：${probeError(r.error)}`);
    ctx.reload();
  };
  const setIntervalMinutes = async (minutes) => {
    const next = Number(minutes) === 60 ? 60 : 10;
    if (next === (st.intervalMinutes === 60 ? 60 : 10)) return;
    await act("/network/probe-interval", { method: "PUT", body: { intervalMinutes: next } });
    toast(next === 60 ? "狀態檢查改為每小時一次" : "狀態檢查改為每 10 分鐘一次");
    ctx.reload();
  };
  const policyForm = () => {
    const base = { retryTimes: p.retryTimes, retryCodes: p.retryCodes, autoDisableCodes: p.autoDisableCodes, autoDisableKeywords: p.autoDisableKeywords, disableThreshold: p.disableThreshold, autoDisable: p.autoDisable, autoEnable: p.autoEnable };
    formDialog("重試與渠道策略", [
      { k: "retryTimes", label: "渠道重試次數", type: "number", min: Math.min(2, p.retryTimes), max: 10, step: 1, value: p.retryTimes, hint: p.retryTimes < 2 ? `目前為 ${p.retryTimes} 次，修改時最少設為 2 次` : "最少 2 次" },
      { k: "disableThreshold", label: "回應逾時停用門檻（秒）", type: "number", min: 0, max: 3600, value: p.disableThreshold },
      { k: "retryCodes", label: "重試狀態碼", value: p.retryCodes, span: 2 },
      { k: "autoDisableCodes", label: "自動停用狀態碼", value: p.autoDisableCodes, span: 2 },
      { k: "autoDisableKeywords", label: "自動停用關鍵字", type: "textarea", value: p.autoDisableKeywords, span: 2, hint: "每行一個" },
      { k: "autoDisable", label: "失敗時自動停用渠道", type: "checkbox", value: p.autoDisable },
      { k: "autoEnable", label: "恢復後自動啟用渠道", type: "checkbox", value: p.autoEnable },
    ], async (v) => { const body = changed(v, base); if (Object.keys(body).length) await policy(body); }, { wide: true, review: (v) => {
      if (v.retryTimes !== p.retryTimes && v.retryTimes < 2) throw new Error("渠道重試次數最少 2 次");
      return {};
    } });
  };
  const rl = p.rateLimit;
  const rateForm = () => formDialog("預設限流", [
    { k: "enabled", label: "啟用請求限流", type: "checkbox", value: rl.enabled, span: 2 },
    { k: "minutes", label: "限流時段（分鐘）", type: "number", min: 1, max: 1440, step: 1, value: rl.minutes, required: true, span: 2 },
    { k: "total", label: "總請求上限", type: "number", min: 0, step: 1, value: rl.total, required: true, hint: "0 為不限" },
    { k: "success", label: "成功請求上限", type: "number", min: 1, step: 1, value: rl.success || 60, required: true },
  ], (v) => policy({ rateLimit: v }, "限流已更新"), { review: true });
  const groupLimit = (group) => {
    const cur = rl.groups[group] || [rl.total, rl.success || 60];
    formDialog(`群組限流 · ${group}`, [
      { k: "total", label: "總請求上限", type: "number", min: 0, step: 1, value: cur[0], required: true, hint: "0 為不限" },
      { k: "success", label: "成功請求上限", type: "number", min: 1, step: 1, value: cur[1], required: true },
    ], (v) => policy({ groupLimits: { [group]: v } }, "群組限流已更新"), { review: true });
  };
  const logCard = (title, sub, l) => card(title, l.available ? h("div", { class: "stack" },
    l.events?.length ? h("div", { class: "gap-s" }, l.events.slice(0, 8).map((e) => h("div", { class: "row sm-t" }, levelPill(e.level), h("span", { class: "faint nowrap" }, time(e.at)), h("span", { class: "wrap-any" }, e.text)))) : null,
    h("details", { class: "more", open: !l.events?.length }, h("summary", {}, "原始紀錄"), h("pre", { class: "logbox" }, l.lines.join("\n") || "沒有紀錄"))) : banner("bad", "無法讀取此日誌檔，請確認主機上的日誌目錄已掛載。"),
  { sub: l.available ? `${sub} · 更新於 ${ago(l.modifiedAt)}` : sub });

  const views = {
    status: () => [
      h("section", { class: "card" }, statusHero(st, h("div", { class: "row" },
        can("owner") ? seg([["10", "每 10 分鐘"], ["60", "每小時"]], String(st.intervalMinutes === 60 ? 60 : 10), (v) => setIntervalMinutes(v), "狀態檢查間隔") : h("span", { class: "faint sm-t" }, st.intervalMinutes === 60 ? "每小時檢查" : "每 10 分鐘檢查"),
        btn("立即探測", probe, { tone: "primary", role: "operator", live: true, busyLabel: "探測中" }))),
        h("div", { class: "card-b stack", style: { paddingTop: 0 } },
          uptimeBars(st.days),
          st.latest && !st.realCompletion ? banner("warn", "目前的探測沒有包含真實模型請求。") : null,
          degradedBanner(st.latest),
          h("div", { class: "row" },
            h("span", {}, "24 小時 ", uptimeText(st.day.uptime)), h("span", {}, "7 天 ", uptimeText(st.week.uptime)),
            st.latest ? [["閘道", st.latest.gateway_ok], ["狀態介面", st.latest.status_ok], ["真實模型請求", st.latest.completion_ok]].filter(([, v]) => v != null).map(([l, v]) => pill(`${l} ${v ? "正常" : "失敗"}`, v ? "ok" : "bad")) : null,
            st.kimi ? pill(`Kimi ${st.kimi.state === "ok" ? "正常" : st.kimi.state === "stale" ? "探測逾時" : st.kimi.state === "degraded" ? "降級" : "失敗"}`, st.kimi.state === "ok" ? "ok" : st.kimi.state === "down" ? "bad" : "warn", `${time(st.kimi.at)}${st.kimi.error ? ` · ${probeError(st.kimi.error)}` : ""}`) : null,
            h("span", { class: "faint sm-t" }, `目前每 ${st.intervalMinutes === 60 ? "小時" : "10 分鐘"} 檢查一次 · 降級以一半計算可用率`)))),
      st.kimi ? card("Kimi 可用率", h("div", { class: "stack" },
        h("div", { class: "row" }, h("span", {}, "24 小時 ", uptimeText(st.kimi.day.uptime)), h("span", {}, "7 天 ", uptimeText(st.kimi.week.uptime)), h("span", { class: "faint sm-t" }, `最近探測 ${ago(st.kimi.at)}`), st.kimi.error ? pill(probeError(st.kimi.error), "bad") : null),
        h("div", { class: "row", style: { gap: "2px", flexWrap: "nowrap" }, role: "img", "aria-label": "Kimi 最近探測結果" }, st.kimi.recent.map((x) => h("i", { title: `${time(x.at)} · ${STATUS[x.state]?.[0] || x.state} · ${ms(x.ms)}`, style: { flex: "1", height: "18px", borderRadius: "2px", background: x.state === "ok" ? "#22c55e" : x.state === "degraded" ? "#f59e0b" : "#ef4444" } })))),
        { actions: h("div", { class: "row" },
          btn("探測 Kimi", probeKimi, { sm: true, role: "operator", live: true, busyLabel: "探測中" }),
          h("a", { class: "btn sm", href: logsHref({ model: "kimi-k3.2-flash", range: "24h" }) }, "查看 Kimi 日誌")) }) : null,
      card("服務", serviceList(d.services)),
      h("div", { class: "grid g2" },
        card("主機資源", d.host ? h("div", { class: "stack" },
          [["CPU", d.host.cpu], ["記憶體", d.host.memory], ["磁碟", d.host.disk]].map(([l, v]) => h("div", { class: "meter-row" }, h("div", { class: "row between" }, h("span", {}, l), h("span", { class: "num" }, v == null ? "—" : `${dec(v, 1)}%`)), bar([[(v || 0) / 100, v > 85 ? "var(--c4)" : "var(--c1)"]]))),
          kv([["New API 版本", d.host.version], ["啟動時間", time(d.host.startedAt)], ["最後回報", ago(d.host.lastSeenAt)], ["剩餘磁碟", d.host.diskFreeGb == null ? "—" : `${dec(d.host.diskFreeGb, 1)} GB`]])) : empty("沒有主機資料")),
        card("付款服務", pay && pay.ok !== false ? kv([
          ["Stripe", pill(pay.stripe?.stripe_ready ? "已就緒" : "未設定", pay.stripe?.stripe_ready ? "ok" : "warn")],
          ["免費卡計費", pay.free_cards ? `${pay.free_cards.billing_running ? "執行中" : "停止"} · ${ago(pay.free_cards.last_billing_at)}` : "—"],
          ["補單檢查", pay.settle_recover?.last_run ? `${ago(pay.settle_recover.last_run.at)} · 檢查 ${pay.settle_recover.last_run.checked} · 補單 ${pay.settle_recover.last_run.settled}` : "—"],
          ["免費 API 活動", pay.free_api_promo?.active ? "進行中" : "未進行"],
          ["滑塊驗證", pay.slide_captcha ? `通過 ${int(pay.slide_captcha.verifyOk)} · 失敗 ${int(pay.slide_captcha.verifyFail)}` : "—"],
          ["拋棄式信箱封鎖", pay.disposable_email ? `${pay.disposable_email.enabled ? "開啟" : "關閉"} · ${int(pay.disposable_email.count)} 個網域` : "—"],
        ]) : empty(pay?.error ? `無法讀取付款服務狀態：${pay.error}` : "無法讀取付款服務狀態"), { actions: pay && pay.ok !== false ? btn("執行免費卡計費", () => confirmRun("執行免費卡計費", "立即執行一次免費卡計費？", () => act("/network/free-card-billing"), { done: "已執行", after: ctx.reload }), { sm: true, role: "owner", live: true }) : null })),
      card("探測延遲", chart(st.recent.map((r) => ({ ...r, label: time(r.at) })), [{ k: "ms", l: "探測耗時", c: "var(--c1)", type: "line" }], { x: (r) => hm(r.at), fmt: ms, axis: int, height: 160, label: "探測延遲" })),
      card("近期異常", table([
        { t: "開始（HKT）", f: (i) => time(i.start) }, { t: "結束", f: (i) => time(i.end) },
        { t: "狀態", f: (i) => pill(i.state === "down" ? "中斷" : "降級", i.state === "down" ? "bad" : "warn") },
        { t: "次數", r: true, f: (i) => i.samples }, { t: "原因", f: (i) => probeError(i.error) || (i.maxMs ? `回應緩慢，最長 ${dec(i.maxMs / 1000, 1)} 秒` : "—") },
      ], st.incidents, { emptyText: "近期沒有異常", onRow: (i) => go({ from: new Date(Date.parse(i.start) - 60e3).toISOString(), to: new Date(Date.parse(i.end) + 120e3).toISOString(), ...(i.state === "down" ? { type: 5 } : { sort: "slow" }) }) }), { flush: true, sub: "點選異常可查看該時段的日誌" }),
    ],
    speed: () => [
      h("div", {}, seg(RANGES, range, (r) => { ctx.setParams({ range: r === "24h" ? "" : r }); ctx.reload(); }, "時間範圍")),
      h("div", { class: "grid g4" },
        kpi("請求（含內部）", int(L.requests), `重試 ${int(L.retried)} 次`, "", { to: logsHref({ range, flag: "retried" }) }),
        kpi("錯誤率", L.requests || L.errors ? pct(L.errorRate, 2) : "—", `${int(L.errors)} 次錯誤 · 服務端 ${int(L.serverErrors)}`, L.serverErrorRate > 0.05 ? "neg" : "", { to: logsHref({ type: 5, range }), tip: "服務端錯誤不含模型不存在、餘額不足等客戶端錯誤" }),
        kpi("耗時 P50 / P95", L.p50 == null ? "—" : `${dec(L.p50, 1)} / ${dec(L.p95, 1)} 秒`, L.p99 == null ? "此期間沒有請求" : `P99 ${dec(L.p99, 1)} 秒`, "", { to: logsHref({ range, type: 2, sort: "slow" }) }),
        kpi("首字 P50 / P95", L.ttftP50 == null ? "—" : `${dec(L.ttftP50 / 1000, 1)} / ${dec(L.ttftP95 / 1000, 1)} 秒`)),
      card("延遲分佈", h("div", { class: "meter-row" },
        bar([[L.bands.green / (L.requests || 1), "#22c55e"], [L.bands.orange / (L.requests || 1), "#f59e0b"], [L.bands.red / (L.requests || 1), "#ef4444"]], true),
        h("div", { class: "legend" }, [["50 秒以內", L.bands.green, "#22c55e", { max: 50 }], ["51–90 秒", L.bands.orange, "#f59e0b", { min: 51, max: 90 }], ["91 秒以上", L.bands.red, "#ef4444", { min: 91 }]].map(([l, n, c, f]) => h("a", { href: logsHref({ range, type: 2, sort: "slow", ...f }) }, h("i", { style: { background: c } }), `${l}：${int(n)}（${pct(n / (L.requests || 1))}）`)),
          h("a", { href: logsHref({ range, flag: "stream" }) }, `串流中斷：${int(L.streamErrors)}`)))),
      h("div", { class: "grid g2" },
        card("耗時趨勢", chart(rows, [{ k: "avgSec", l: "平均", c: "var(--c1)", type: "line" }, { k: "p95Sec", l: "P95", c: "var(--c3)", type: "line" }], { x: xl, fmt: (v) => `${dec(v, 1)} 秒`, axis: (v) => dec(v, 1), height: 180, label: "耗時趨勢" })),
        card("請求與錯誤", chart(rows, [{ k: "requests", l: "請求", c: "var(--c2)" }, { k: "errors", l: "錯誤", c: "var(--c4)" }], { x: xl, fmt: int, height: 180, label: "請求與錯誤" }))),
      card("各模型表現", table([
        { t: "模型", cls: "mono", f: (c) => c.model }, { t: "請求", r: true, sort: (c) => c.requests, f: (c) => int(c.requests) },
        { t: "錯誤", r: true, sort: (c) => c.errors, f: (c) => int(c.errors) }, { t: "平均耗時", r: true, sort: (c) => c.avgSec, f: (c) => sec(c.avgSec) }, { t: "P95", r: true, sort: (c) => c.p95Sec, f: (c) => sec(c.p95Sec) }, { t: "首字延遲", r: true, f: (c) => ms(c.ttftMs) },
      ], L.models, { onRow: (c) => go({ model: c.model, range }) }), { flush: true, sub: "包含內部帳號流量" }),
      card("各渠道表現", table([
        { t: "渠道", f: (c) => c.name }, { t: "請求", r: true, sort: (c) => c.requests, f: (c) => int(c.requests) },
        { t: "錯誤", r: true, sort: (c) => c.errors, f: (c) => int(c.errors) }, { t: "平均耗時", r: true, sort: (c) => c.avgSec, f: (c) => sec(c.avgSec) }, { t: "P95", r: true, sort: (c) => c.p95Sec, f: (c) => sec(c.p95Sec) }, { t: "首字延遲", r: true, f: (c) => ms(c.ttftMs) },
      ], L.channels, { onRow: (c) => go({ channel: c.channel, range }) }), { flush: true, sub: "Kimi 分身已併入原渠道" }),
      card("錯誤分類", table([
        { t: "狀態碼", f: (e) => pill(e.status || "—", e.client ? "warn" : "bad", e.client ? "客戶端錯誤" : "服務端錯誤") }, { t: "錯誤碼", cls: "mono", f: (e) => e.code || "—" },
        { t: "範例", f: (e) => h("span", { class: "ellipsis", title: e.sample }, e.sample) }, { t: "次數", r: true, f: (e) => int(e.count) }, { t: "最近", f: (e) => ago(e.last) },
      ], L.errorGroups, { emptyText: "此期間沒有錯誤", onRow: (e) => go({ type: 5, range, status: e.status || "", error: e.code || "" }) }), { flush: true }),
    ],
    policy: () => {
      const c = g?.concurrency;
      const groups = [...new Set([...p.groups, ...Object.keys(rl.groups)])].map((name) => ({ name, v: rl.groups[name], known: p.groups.includes(name) }));
      return [
        c?.active != null ? card("目前並發", h("div", { class: "meter-row" },
          c.mismatch ? banner("warn", `帳號池上限 ${int(c.poolCap)} 與閘道實際限流 max_inflight ${int(c.gatewayMax)} 不一致；實際以閘道 max_inflight 為準。`) : null,
          h("div", { class: "row between" }, h("b", {}, `${int(c.active)} / ${int(c.limit)}`), h("span", { class: "muted sm-t" }, `排隊 ${int(c.waiting)} · 閘道上限 ${int(c.gatewayMax)}`)), bar([[c.ratio || 0, c.level === "ok" ? "var(--c1)" : c.level === "near" ? "var(--c3)" : "var(--c4)"]], true),
          c.pass != null ? h("span", { class: "sm-t muted" }, `通行證 ${int(c.pass)} · 錢包 ${int(c.payg)}`) : null)) : null,
        card("請求限流", table([
          { t: "群組", f: (x) => [x.name, x.known ? null : h("span", { class: "sub" }, "群組已不存在")] },
          { t: "總請求上限", r: true, f: (x) => { const v = x.v ? x.v[0] : rl.total; return v ? int(v) : "不限"; } },
          { t: "成功請求上限", r: true, f: (x) => int(x.v ? x.v[1] : rl.success) },
          { t: "來源", f: (x) => (d.tierGroups?.includes(x.name) ? pill("會員等級", "info") : x.v ? pill("自訂", "accent") : pill("預設")) },
          { t: "", act: true, f: (x) => d.tierGroups?.includes(x.name) ? h("a", { href: "#/customers?tab=tiers" }, "到會員等級修改") : [x.known ? btn("編輯", () => groupLimit(x.name), { sm: true, role: "owner", live: true }) : null,
            x.v ? btn("恢復預設", () => confirmRun("恢復預設限流", `移除 ${x.name} 的自訂限流？`, () => act("/network/policy", { method: "PUT", body: { groupLimits: { [x.name]: null } } }), { done: "已恢復預設", after: ctx.reload }), { sm: true, role: "owner", live: true }) : null] },
        ], groups, { dense: true }), { flush: true, sub: rl.enabled ? `每 ${rl.minutes} 分鐘計算一次。預設總請求 ${rl.total || "不限"}、成功 ${rl.success}。` : "限流目前關閉", actions: btn("編輯預設", rateForm, { sm: true, role: "owner", live: true }) }),
        h("div", { class: "grid g2" },
          card("路由閘道與跨模型防護", h("div", { class: "stack" },
            h("p", { class: "muted sm-t", style: { margin: 0 } }, "max_inflight、上游重試、保活、複雜度分流權重與 DeepSeek↔Kimi 最後一道防護已統一收斂到「路由與容錯」工作台。"),
            d.gateway?.crossFallback ? kv([
              ["跨模型防護", pill(d.gateway.crossFallback.enabled === false ? "關閉" : "開啟", d.gateway.crossFallback.enabled === false ? "warn" : "ok")],
              ["DS → Kimi / Kimi → DS", `${int(d.gateway.crossFallback.counts?.deepseek_to_kimi || 0)} / ${int(d.gateway.crossFallback.counts?.kimi_to_deepseek || 0)}`],
            ]) : null,
          ), { actions: h("a", { class: "btn sm primary", href: "#/routing" }, "開啟工作台") }),
          card("重試與渠道策略", kv([
            ["渠道重試次數", pill(p.retryTimes, p.retryTimes >= 2 ? "ok" : "bad")], ["重試狀態碼", p.retryCodes || "預設"],
            ["自動停用", p.autoDisable ? "開啟" : "關閉"], ["自動停用狀態碼", p.autoDisableCodes || "預設"],
            ["自動停用關鍵字", `${(p.autoDisableKeywords || "").split("\n").filter(Boolean).length} 個`], ["逾時停用門檻", p.disableThreshold == null ? "—" : `${p.disableThreshold} 秒`],
            ["自動啟用", p.autoEnable ? "開啟" : "關閉"],
          ]), { actions: btn("編輯", policyForm, { sm: true, role: "owner", live: true }) })),
        card("新客戶註冊", h("div", { class: "row between" }, h("span", {}, p.registerEnabled ? "目前開放新客戶註冊。" : "目前關閉新客戶註冊。"),
          btn(p.registerEnabled ? "關閉註冊" : "開放註冊", () => confirmRun(p.registerEnabled ? "關閉註冊" : "開放註冊", p.registerEnabled ? "關閉後新客戶將無法註冊帳號。" : "開放後任何人都可以註冊帳號。", () => act("/network/policy", { method: "PUT", body: { registerEnabled: !p.registerEnabled } }), { danger: p.registerEnabled, done: "註冊設定已更新", after: ctx.reload }), { sm: true, role: "owner", live: true }))),
      ];
    },
    heal: () => [
      d.channelSnapshot ? card("渠道健康快照", table([
        { t: "渠道", f: (c) => `#${c.id} ${c.name}` }, { t: "狀態", f: (c) => pill(CHANNEL[c.state]?.[0] || (c.level === "ok" ? "正常" : "異常"), c.level === "ok" ? "ok" : "bad") },
        d.channelSnapshot.kimi_channels?.length && { t: "Kimi 分身", f: (c) => { const k = d.channelSnapshot.kimi_channels.find((x) => x.id === c.kimi_channel_id); return k ? pill(`#${k.id} ${CHANNEL[k.state]?.[0] || (k.level === "ok" ? "正常" : "異常")}`, k.level === "ok" ? "ok" : "bad", k.reason || "") : "—"; } },
        { t: "原因", f: (c) => c.reason || "—" }, { t: "重置", f: (c) => time(c.reset_at) },
      ], d.channelSnapshot.channels || []), { flush: true, sub: `${d.channelSnapshot.label || ""} · ${ago(d.channelSnapshot.at)}` }) : null,
      h("div", { class: "grid g2" }, logCard("自癒紀錄", "服務自動恢復", d.selfHeal), logCard("渠道巡檢", "上游渠道健康檢查", d.reaper)),
    ],
  };
  await tabView(ctx, [["status", "狀態"], ["speed", "速度與錯誤"], ["policy", "閘道與限流"], ["heal", "自癒與巡檢"]], (t) => views[t]());
}
