import { act, ago, api, banner, bar, btn, can, card, chart, confirmBox, confirmRun, dec, dialog, formDialog, h, int, kv, live, latencyClass, pct, pill, seg, tabView, table, toast, toggle, toneClass } from "../ui.js";
import { routingUnsupported, splitCard } from "./routing.js";
import { STATUS, channelPill, modelPill, mono, priceGrid, sub } from "./shared.js";

const POOL = { text_simple: "簡單文字", text_full: "完整文字", vision: "圖片", model: "獨立模型", kimi: "Kimi", unknown: "未知" };
const scale = (f, m) => ({ input: f.input * m, cache: f.cache * m, output: f.output * m });

export default async function (ctx) {
  const days = ["1", "7", "30"].includes(ctx.params.days) ? ctx.params.days : "7";
  const d = await api(`/models?days=${days}`);
  const chName = (id) => d.channels.find((c) => c.id === id)?.name || `#${id}`;

  function form(m) {
    const f = m?.faceUsd || d.base.faceUsd;
    const s = m?.sell || m?.sellUsd?.peak || d.base.sellUsd.peak;
    const isLive = m?.status === "published";
    formDialog(m ? `編輯模型 · ${m.label}` : "新增模型", [
      { k: "name", label: "公開模型 ID", value: m?.name || "", required: true, disabled: isLive ? "已上線的模型不能更改 ID" : false, hint: "客戶呼叫時使用的名稱", section: "基本資料" },
      { k: "label", label: "顯示名稱", value: m?.label || "", section: "基本資料" },
      { k: "upstreamModel", label: "上游模型 ID", value: m?.upstreamModel || "", placeholder: "留空則與公開 ID 相同", hint: "成本倍率依此模型計算", section: "基本資料" },
      { k: "maxTokens", label: "輸出 tokens 上限", type: "number", min: 0, step: 1, value: m?.maxTokens ?? "", placeholder: "不限", section: "基本資料" },
      { k: "poolId", label: "帳號池", type: "select", value: m?.poolId || d.pools[0]?.id || "", options: [["", "不指定"], ...d.pools.map((p) => [p.id, p.name])], section: "渠道與開放範圍", span: 2 },
      { k: "channelIds", label: "指定渠道", type: "multi", numeric: true, value: m?.channelIds || [], options: d.channels.map((c) => [c.id, c.name]), hint: "不選則使用帳號池內全部渠道", section: "渠道與開放範圍", span: 2 },
      { k: "groups", label: "開放群組", type: "multi", value: m?.groups || [], options: [...new Set([...d.groups, ...(m?.groups || [])])].map((g) => [g, g]), hint: "不選則開放給所有群組", section: "渠道與開放範圍", span: 2 },
      { k: "fi", label: "輸入牌價（USD / 1M）", type: "number", min: 0.0002, value: f.input, required: true, section: "官方牌價" },
      { k: "fc", label: "快取牌價（USD / 1M）", type: "number", min: 0, value: f.cache, required: true, section: "官方牌價" },
      { k: "fo", label: "輸出牌價（USD / 1M）", type: "number", min: 0.0002, value: f.output, required: true, section: "官方牌價" },
      { k: "costMultiplier", label: "備用成本倍率", type: "number", min: 0, max: 10, value: m?.costMultiplier ?? 1, hint: "帳號池沒有此上游模型的倍率時使用", section: "官方牌價" },
      { k: "flat", label: "尖峰與離峰使用相同售價", type: "checkbox", value: Boolean(m?.sell), span: 2, section: "售價", hint: "關閉時售價跟隨標準的尖峰與離峰倍率" },
      { k: "si", label: "輸入售價（USD / 1M）", type: "number", min: 0.0001, value: s.input, required: true, section: "售價", when: (v) => v.flat },
      { k: "sc", label: "快取售價（USD / 1M）", type: "number", min: 0, value: s.cache, required: true, section: "售價", when: (v) => v.flat },
      { k: "so", label: "輸出售價（USD / 1M）", type: "number", min: 0.0001, value: s.output, required: true, section: "售價", when: (v) => v.flat },
      { k: "cacheFree", label: "跟隨快取免費活動", type: "checkbox", value: m?.cacheFree ?? true, span: 2, section: "售價" },
      { k: "notes", label: "備註", type: "textarea", value: m?.notes || "", span: 2, section: "其他" },
    ], async (v) => {
      const { fi, fc, fo, flat, si, sc, so, ...rest } = v;
      const body = { ...rest, face: { input: fi, cache: fc, output: fo }, sell: flat ? { input: si, cache: sc, output: so } : null };
      await act(m ? `/models/${m.id}` : "/models", { method: m ? "PUT" : "POST", body });
      toast("已儲存模型"); ctx.reload();
    }, { wide: true, review: isLive });
  }

  const showTest = (m) => dialog(`測試結果 · ${m.label}`, h("div", { class: "stack" },
    banner(m.test.ok ? "ok" : "bad", m.test.ok ? "測試通過，可以上線。" : "測試未通過。"),
    table([{ t: "渠道", f: (r) => r.name }, { t: "結果", f: (r) => (r.ok ? pill(`通過 · ${int(r.ms)} ms`, "ok") : h("span", { class: "neg wrap-any" }, r.error)) }], m.test.results, { dense: true })));

  function modelCard(m) {
    const ext = Boolean(m.managed);
    const live = m.status === "published";
    const busy = m.status === "publishing";
    const chans = live || ext ? m.attached : m.targets;
    return card(m.label, h("div", { class: "stack" },
      h("div", { class: "row" }, modelPill(m.status), m.sellUsd.followsPeak ? pill("全天同 DeepSeek 尖峰價", "accent") : m.sellUsd.flat ? pill("全天同價", "accent") : null, m.cacheFreeNow ? pill("快取免費中", "ok") : null),
      m.publishError ? banner("bad", `上線未完成：${m.publishError}`) : null,
      m.detachPending ? banner("warn", "正在從渠道移除此模型。") : null,
      kv([
        ["公開 ID", mono(m.name)], ["上游模型", mono(m.upstreamModel)],
        ["成本倍率", `${m.cost.plan}×（錢包 ${m.cost.wallet}×）`],
        ext ? ["上游帳號", chans.length ? h("span", { title: chans.map(chName).join("、") }, `${chans.filter((id) => d.channels.find((c) => c.id === id)?.kimi === "active").length} / ${chans.length} 個啟用`) : "尚未建立 Kimi 渠道"]
          : ["渠道", chans.length ? h("span", { title: chans.map(chName).join("、") }, `${chans.length} 個`) : "未選擇"],
        ext && d.kimiProbe ? ["狀態探測", h("span", { class: "row", style: { justifyContent: "flex-end" }, title: d.kimiProbe.error || "" }, pill(...(STATUS[d.kimiProbe.state] || [d.kimiProbe.state, ""])), ago(d.kimiProbe.at))] : null,
        ["開放群組", m.groups.length ? m.groups.join("、") : "全部"],
        m.maxTokens ? ["輸出上限", `${int(m.maxTokens)} tokens`] : null,
        m.live && ["線上倍率", `模型 ${m.live.modelRatio ?? "—"} · 輸出 ${m.live.completionRatio ?? "—"} · 快取 ${m.live.cacheRatio ?? "—"}`],
        m.test && ["最近測試", h("button", { type: "button", class: "link", onclick: () => showTest(m) }, `${m.test.ok ? "通過" : "失敗"} · ${ago(m.test.at)}`)],
        m.notes && ["備註", m.notes],
      ]),
      priceGrid([["尖峰售價", m.sellUsd.peak], ["離峰售價", m.sellUsd.offPeak], ["官方牌價", m.faceUsd], ["上游點數", scale(m.faceUsd, m.cost.plan)]]),
      ext ? h("div", { class: "stack" }, h("p", { class: "faint sm-t" }, "售價跟隨 DeepSeek 尖峰價，並適用快取免費活動。每個上游帳號有一個 Kimi 分身渠道，由部署流程建立。"), h("div", {}, h("a", { class: "btn sm", href: "#/pricing" }, "調整售價"))) : h("div", { class: "row" },
        !busy && btn("編輯", () => form(m), { sm: true, role: live ? "owner" : "operator", live }),
        !busy && btn("測試", async () => { if (!(await confirmBox(`測試 ${m.name}`, m.status === "published" ? "會向每個渠道送出一次測試請求。" : "會暫時寫入此模型的價格與渠道設定，並在測試後移除。測試期間客戶無法使用此模型。", { ok: "開始測試" }))) return; const r = await act(`/models/${m.id}/test`); ctx.reload(); showTest(r); }, { sm: true, role: "operator", live: true, busyLabel: "測試中" }),
        !live && btn(busy ? "繼續上線" : "上線", () => confirmRun("上線模型", `上線後客戶即可透過 API 呼叫 ${m.name}。`, () => act(`/models/${m.id}/publish`), { done: "模型已上線", after: ctx.reload }), { sm: true, tone: "primary", role: "owner", live: true, disabled: !busy && !m.tested, title: m.tested ? "" : "請先通過測試" }),
        (live || busy) && btn(busy ? "取消上線" : "下線", () => confirmRun("下線模型", `下線 ${m.name}？客戶將無法再呼叫此模型。`, () => act(`/models/${m.id}/unpublish`), { danger: true, done: "模型已下線", after: ctx.reload }), { sm: true, tone: "danger", role: "owner", live: true }),
        !live && !busy && btn("刪除", () => confirmRun("刪除模型", `刪除 ${m.name}？`, () => act(`/models/${m.id}`, { method: "DELETE" }), { danger: true, done: "已刪除", after: ctx.reload }), { sm: true, tone: "danger", role: "operator" })),
    ));
  }

  function catalog() {
    const pub = d.internal.find((x) => x.role === "public");
    const eco = d.internal.find((x) => x.role === "internal");
    const ups = (x) => [...new Map((x?.channels || []).map((c) => [c.upstream, c.multiplier]))];
    const main = ups(pub)[0];
    return [
      !d.gateway.supported ? routingUnsupported(d.gateway) : null,
      d.issues?.length ? banner("warn", `定價問題：${d.issues.map((i) => `${i.model_name}（${i.reason}）`).join("、")}`) : null,
      h("div", { class: "row between" }, h("span", { class: "muted sm-t" }, "每個公開模型獨立計價與統計。"), btn("新增模型", () => form(), { tone: "primary", role: "operator" })),
      h("div", { class: "grid g2" },
        card(d.base.label, h("div", { class: "stack" },
          h("div", { class: "row" }, modelPill("published"), pub.locked ? pill("倍率已鎖定", "accent") : pill("倍率偏離預設", "bad")),
          kv([
            ["公開 ID", mono(d.publicModel)],
            ["完整路由", h("div", { class: "chips", style: { justifyContent: "flex-end" } }, ups(pub).map(([u, x]) => pill(`${u} · ${x}×`)))],
            ["Eco 路由", h("div", { class: "chips", style: { justifyContent: "flex-end" } }, ups(eco).map(([u, x]) => pill(`${u} · ${x}×`)))],
            ["渠道", `${pub.channels.filter((c) => c.state === "active").length} / ${pub.channels.length} 個啟用`],
            ["線上倍率", `模型 ${pub.modelRatio} · 輸出 ${pub.completionRatio} · 快取 ${pub.cacheRatio}`],
          ]),
          priceGrid([["尖峰售價", d.base.sellUsd.peak], ["離峰售價", d.base.sellUsd.offPeak], ["官方牌價", d.base.faceUsd], main && ["上游點數", scale(d.base.faceUsd, main[1])]]),
          h("div", {}, h("a", { class: "btn sm", href: "#/pricing" }, "調整售價")))),
        d.registry.map(modelCard)),
      card("DeepSeek 內部路由", table([
        { t: "路由", f: (x) => [x.role === "public" ? "完整路由" : "Eco 路由", sub(x.model)] },
        { t: "渠道", f: (x) => h("div", { class: "chips" }, x.channels.map((c) => h("span", { title: c.upstream }, c.state === "active" ? pill(c.name) : channelPill(c.state)))) },
        { t: "模型倍率", r: true, f: (x) => x.modelRatio ?? "—" }, { t: "輸出倍率", r: true, f: (x) => x.completionRatio ?? "—" }, { t: "快取倍率", r: true, f: (x) => x.cacheRatio ?? "—" },
      ], d.internal), { flush: true }),
      card("模型清單設定", h("div", { class: "row between" },
        h("div", {}, h("b", {}, "只公開已上線的模型"), h("div", { class: "muted sm-t" }, "開啟後，/v1/models 只列出 DeepSeek、Kimi 與在此上線的模型。")),
        toggle(d.settings.catalogOnly, async (on, input) => {
          input.checked = !on;
          if (!(await confirmBox("模型清單設定", on ? "只公開已上線的模型？" : "恢復原本的模型清單？"))) return;
          try { await act("/model-settings", { method: "PUT", body: { catalogOnly: on } }); toast("已更新"); ctx.reload(); } catch (e) { toast(e.message, "bad"); }
        }, { label: "只公開已上線的模型", disabled: !can("owner") || !d.gateway.supported || !live() }))),
      d.catalog.length ? card("New API 模型目錄", table([{ t: "模型", f: (c) => mono(c.name) }, { t: "說明", f: (c) => c.description || "—" }, { t: "狀態", f: (c) => pill(c.enabled ? "啟用" : "停用", c.enabled ? "ok" : "") }], d.catalog, { dense: true }), { flush: true }) : null,
    ];
  }

  function perf() {
    const r = d.routing;
    return [
      h("div", {}, seg([["1", "今日"], ["7", "7 天"], ["30", "30 天"]], days, (v) => { ctx.setParams({ days: v === "7" ? "" : v }); ctx.reload(); }, "時間範圍")),
      card("模型表現", table([
        { t: "模型", f: (p) => mono(p.model) },
        { t: "請求", r: true, sort: (p) => p.requests, f: (p) => int(p.requests) },
        { t: "成功率", r: true, sort: (p) => p.successRate, f: (p) => h("span", { class: p.successRate < 0.95 ? "neg" : p.successRate < 0.99 ? "warnc" : "pos" }, pct(p.successRate, 2)) },
        { t: "平均延遲", r: true, sort: (p) => p.avgLatencyMs, f: (p) => (p.avgLatencyMs == null ? "—" : h("span", { class: toneClass(latencyClass(p.avgLatencyMs / 1000)) }, `${dec(p.avgLatencyMs / 1000, 1)} 秒`)) },
        { t: "首字延遲", r: true, f: (p) => (p.ttftMs == null ? "—" : `${dec(p.ttftMs / 1000, 1)} 秒`) },
        { t: "輸出速度", r: true, f: (p) => (p.tokensPerSec == null ? "—" : `${dec(p.tokensPerSec, 0)} tok/s`) },
      ], d.perf, { emptyText: "此期間沒有資料" }), { flush: true }),
      splitCard(d.gateway, ctx.reload),
      r.available ? [
        card("路由分布", chart(r.daily, [{ k: "eco", l: "簡單文字", c: "var(--c1)" }, { k: "full", l: "完整文字", c: "var(--c2)" }, { k: "vision", l: "圖片", c: "var(--c3)" }, { k: "model", l: "獨立模型", c: "var(--c4)" }], { fmt: int, label: "路由分布" }), { sub: `共 ${int(r.total)} 次請求` }),
        h("div", { class: "grid g2" },
          card("路由類型", h("div", { class: "gap-m" }, Object.entries(r.pools).sort((a, b) => b[1] - a[1]).map(([k, n]) => h("div", { class: "meter-row" }, h("div", { class: "row between sm-t" }, h("span", {}, POOL[k] || k), h("span", { class: "num" }, `${int(n)} · ${pct(n / r.total)}`)), bar([[n / r.total]]))))),
          card("回應狀態碼", table([{ t: "狀態碼", f: ([k]) => pill(k, k.startsWith("2") ? "ok" : k.startsWith("5") ? "bad" : "warn") }, { t: "次數", r: true, f: ([, n]) => int(n) }, { t: "比例", r: true, f: ([, n]) => pct(n / r.total) }], Object.entries(r.status).sort((a, b) => b[1] - a[1]), { dense: true }), { flush: true })),
        card("分流原因", table([{ t: "原因", f: (x) => mono(x.reason) }, { t: "次數", r: true, f: (x) => int(x.count) }], r.reasons, { dense: true }), { flush: true }),
      ] : banner("info", "尚未收到路由紀錄。"),
    ];
  }

  await tabView(ctx, [["catalog", "公開模型"], ["perf", "表現與分流"]], (t) => (t === "perf" ? perf() : catalog()));
}
