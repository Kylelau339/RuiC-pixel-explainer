/**
 * Admin Console — #/changelog Publisher (Swiss Neutral Monochrome).
 * Fully compliant with strict CSP (script-src 'self', zero innerHTML).
 * Connects to /admin/api/changelog/* -> sidecar /api/pay/admin/changelog/*.
 */
import { act, ago, api, banner, btn, can, card, confirmBox, empty, formDialog, h, mount, pill, s, tabView, table, time, toast } from "../ui.js";
import { sub } from "./shared.js";

const CATS = [
  ["models", "模型 Models"],
  ["pricing", "定價 Pricing"],
  ["features", "功能 Features"],
  ["reliability", "穩定性 Reliability"],
  ["fixes", "修復 Fixes"],
];
const CAT_LABEL = Object.fromEntries(CATS);
const STATUS_PILL = {
  draft: ["草稿", ""],
  published: ["已發布", "ok"],
  unpublished: ["已下架", "warn"],
};
const TONE_VAR = {
  accent: "var(--c4)",
  ink: "var(--c1)",
  muted: "var(--c3)",
  ok: "var(--ok-bar)",
  warn: "var(--warn-bar)",
};

const SAMPLE_CHART = {
  schema: 1,
  type: "bar_compare",
  title_zh: "deepseek-v4.1-flash 每 1M Tokens 價格對照",
  title_en: "deepseek-v4.1-flash price per 1M tokens",
  unit: "USD",
  direction: "lower_better",
  series: [
    { key: "official", label_zh: "官方原價（高峰）", label_en: "Official Peak", tone: "muted" },
    { key: "cachedeep", label_zh: "CacheDeep（高峰）", label_en: "CacheDeep Peak", tone: "accent" },
  ],
  items: [
    { label_zh: "輸入未命中", label_en: "Input Miss", values: { official: 0.3, cachedeep: 0.15 } },
    { label_zh: "快取命中", label_en: "Cache Hit", values: { official: 0.006, cachedeep: 0.003 } },
    { label_zh: "輸出", label_en: "Output", values: { official: 1.2, cachedeep: 0.6 } },
  ],
  footnote_zh: "資料來源：公開定價表",
};

function safePreviewChart(chart) {
  if (!chart || typeof chart !== "object" || chart.schema !== 1 || !Array.isArray(chart.series) || !Array.isArray(chart.items) || !chart.series.length || !chart.items.length) {
    return null;
  }
  const unit = String(chart.unit || "");
  if (chart.type === "range_table") {
    return h(
      "div",
      { class: "card", style: { padding: "12px" } },
      h("b", { style: { display: "block", marginBottom: "8px" } }, chart.title_zh || "對照表"),
      h(
        "table",
        { class: "dense" },
        h("thead", {}, h("tr", {}, h("th", {}, "項目"), chart.series.map((se) => h("th", { class: "r" }, se.label_zh || se.key)))),
        h("tbody", {}, chart.items.map((it) => h("tr", {}, h("td", {}, it.label_zh || ""), chart.series.map((se) => h("td", { class: "r mono" }, `${it.values?.[se.key] ?? "—"} ${unit}`)))))
      )
    );
  }
  const maxVal = Math.max(1e-9, ...chart.items.flatMap((it) => chart.series.map((se) => Number(it.values?.[se.key]) || 0)));
  const rowH = 12;
  const gap = 4;
  const labelW = 120;
  const plotW = 280;
  const valW = 86;
  const W = labelW + plotW + valW;
  const gH = chart.series.length * rowH + Math.max(0, chart.series.length - 1) * gap;
  const H = 12 + chart.items.length * (gH + 12);
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", role: "img", "aria-label": chart.title_zh || "圖表預覽" });
  chart.items.forEach((it, idx) => {
    const gy = 6 + idx * (gH + 12);
    svg.append(s("text", { x: labelW - 8, y: gy + gH / 2 + 4, "text-anchor": "end", fill: "var(--ink-2)", "font-size": "11" }, it.label_zh || ""));
    chart.series.forEach((se, si) => {
      const v = Number(it.values?.[se.key]) || 0;
      const bw = Math.max(v > 0 ? 3 : 0, (v / maxVal) * plotW);
      const y = gy + si * (rowH + gap);
      svg.append(s("rect", { x: labelW, y, width: plotW, height: rowH, fill: "var(--panel-2)" }));
      if (bw > 0) svg.append(s("rect", { x: labelW, y, width: bw.toFixed(1), height: rowH, fill: TONE_VAR[se.tone] || TONE_VAR.accent }));
      svg.append(s("text", { x: labelW + plotW + 8, y: y + rowH - 2, fill: "var(--ink)", "font-size": "10.5", "font-family": "var(--font-mono)" }, `${v}${unit ? ` ${unit}` : ""}`));
    });
  });
  return h(
    "div",
    { style: { border: "1px solid var(--line)", padding: "12px", borderRadius: "var(--radius-sm)", background: "var(--panel)" } },
    h("div", { class: "row between", style: { marginBottom: "8px" } }, h("b", {}, chart.title_zh || "圖表預覽"), h("span", { class: "faint mono" }, unit)),
    svg,
    chart.footnote_zh ? h("div", { class: "faint", style: { fontSize: "11px", marginTop: "6px" } }, chart.footnote_zh) : null
  );
}

function previewBlock(values) {
  let chart = null;
  let chartErr = "";
  if (values.chartJson && values.chartJson.trim()) {
    try {
      chart = JSON.parse(values.chartJson);
    } catch {
      chartErr = "圖表 JSON 格式錯誤";
    }
  }
  return h(
    "div",
    { class: "gap-m", style: { border: "1px solid var(--line)", padding: "14px", borderRadius: "var(--radius)", background: "var(--panel-2)" } },
    h("div", { class: "row" }, pill(CAT_LABEL[values.category] || values.category || "—"), values.version_tag ? pill(values.version_tag) : null, h("span", { class: "faint mono" }, "即時安全預覽（純 DOM）")),
    h("h4", { style: { fontSize: "16px" } }, values.title_zh || "（未填標題）"),
    h("p", { class: "muted" }, values.summary_zh || "（未填摘要）"),
    chartErr ? banner("bad", chartErr) : safePreviewChart(chart),
    h("pre", { class: "logbox", style: { maxHeight: "140px" } }, values.body_md_zh || "")
  );
}

function openEditor(existing, ctx) {
  const isNew = !existing;
  const highlightsText = existing?.highlights?.length ? JSON.stringify(existing.highlights, null, 2) : "[]";
  const chartText = existing?.chart ? JSON.stringify(existing.chart, null, 2) : "";

  const fields = [
    { k: "slug", label: "Slug（網址錨點）", value: existing?.slug || "", required: true, placeholder: "2026-12-half-price", hint: "3–80 小寫英數字與連字號" },
    { k: "category", label: "分類", type: "select", value: existing?.category || "features", options: CATS },
    { k: "version_tag", label: "版本標籤（選填）", value: existing?.version_tag || "", placeholder: "v6.1" },
    { k: "cta_label", label: "CTA 按鈕文字（選填）", value: existing?.cta_label || "", placeholder: "查看定價" },
    { k: "cta_url", label: "CTA 連結（選填）", value: existing?.cta_url || "", span: 2, placeholder: "/pricing/ 或 https://cachedeep.com/docs/" },
    { k: "title_zh", label: "標題（繁體中文）", value: existing?.title_zh || "", required: true, span: 2, section: "繁體中文（必填）" },
    { k: "summary_zh", label: "摘要（繁體中文）", type: "textarea", rows: 2, value: existing?.summary_zh || "", required: true, span: 2, section: "繁體中文（必填）" },
    { k: "body_md_zh", label: "內文 Markdown（繁體中文）", type: "textarea", rows: 6, mono: true, value: existing?.body_md_zh || "", required: true, span: 2, section: "繁體中文（必填）" },
    { k: "title_hans", label: "標題（簡體中文，選填）", value: existing?.title_hans || "", span: 2, section: "多語系（選填）" },
    { k: "summary_hans", label: "摘要（簡體中文，選填）", type: "textarea", rows: 2, value: existing?.summary_hans || "", span: 2, section: "多語系（選填）" },
    { k: "body_md_hans", label: "內文 Markdown（簡體中文，選填）", type: "textarea", rows: 4, mono: true, value: existing?.body_md_hans || "", span: 2, section: "多語系（選填）" },
    { k: "title_en", label: "Title (English, optional)", value: existing?.title_en || "", span: 2, section: "多語系（選填）" },
    { k: "summary_en", label: "Summary (English, optional)", type: "textarea", rows: 2, value: existing?.summary_en || "", span: 2, section: "多語系（選填）" },
    { k: "body_md_en", label: "Body Markdown (English, optional)", type: "textarea", rows: 4, mono: true, value: existing?.body_md_en || "", span: 2, section: "多語系（選填）" },
    { k: "highlightsJson", label: "重點指標 Chips JSON（最多 6 項）", type: "textarea", rows: 3, mono: true, value: highlightsText, span: 2, section: "指標與宣告式圖表（禁止 HTML/JS）", hint: '範例：[{"label":"離峰輸出","value":"$0.30/1M","tone":"accent"}]' },
    { k: "chartJson", label: "圖表 JSON（bar_compare / horizontal_metric / range_table，≤8KB）", type: "textarea", rows: 8, mono: true, value: chartText, span: 2, section: "指標與宣告式圖表（禁止 HTML/JS）" },
  ];

  formDialog(isNew ? "新增更新日誌草稿" : `編輯更新日誌：${existing.slug}`, fields, async (v) => {
    let highlights = [];
    let chart = null;
    try {
      highlights = v.highlightsJson.trim() ? JSON.parse(v.highlightsJson) : [];
    } catch {
      throw new Error("重點指標 Chips JSON 格式錯誤");
    }
    try {
      chart = v.chartJson.trim() ? JSON.parse(v.chartJson) : null;
    } catch {
      throw new Error("圖表 JSON 格式錯誤");
    }
    const payload = {
      slug: v.slug.trim(),
      category: v.category,
      version_tag: v.version_tag.trim(),
      cta_label: v.cta_label.trim(),
      cta_url: v.cta_url.trim(),
      title_zh: v.title_zh,
      summary_zh: v.summary_zh,
      body_md_zh: v.body_md_zh,
      title_hans: v.title_hans,
      summary_hans: v.summary_hans,
      body_md_hans: v.body_md_hans,
      title_en: v.title_en,
      summary_en: v.summary_en,
      body_md_en: v.body_md_en,
      highlights,
      chart,
    };
    if (isNew) {
      await act("/changelog", { method: "POST", body: payload });
      toast("草稿已建立");
    } else {
      await act(`/changelog/${existing.id}`, { method: "PUT", body: payload });
      toast("已儲存修改");
    }
    ctx.reload();
  }, {
    wide: true,
    ok: isNew ? "建立草稿" : "儲存變更",
    preview: previewBlock,
    extra: (formApi) =>
      h(
        "div",
        { class: "row", style: { marginBottom: "6px" } },
        btn("載入價格對照圖表範本", () => {
          formApi.set("chartJson", JSON.stringify(SAMPLE_CHART, null, 2));
          toast("已填入範本 JSON");
        }, { sm: true }),
        btn("清空圖表", () => formApi.set("chartJson", ""), { sm: true, tone: "ghost" })
      ),
  });
}

export default async function (ctx) {
  const d = await api("/changelog");
  const auditData = await api("/changelog/audit").catch(() => ({ items: [] }));

  ctx.tools(
    btn("新增草稿", () => openEditor(null, ctx), { tone: "primary", role: "operator" })
  );

  const notifyNote = d.notify_available
    ? null
    : banner("warn", "電郵訂閱偏好表（changelog_optin）尚未啟用。「通知已訂閱用戶」按鈕已安全鎖定，防止誤發未訂閱客戶。");

  const entriesTab = () => [
    notifyNote,
    card(
      "更新日誌列表",
      table(
        [
          {
            t: "標題",
            f: (e) => [
              e.pinned ? pill("置頂", "accent") : null,
              " ",
              e.title_zh,
              sub(`${e.slug}${e.version_tag ? ` · ${e.version_tag}` : ""}`),
            ],
          },
          { t: "分類", f: (e) => pill(CAT_LABEL[e.category] || e.category) },
          { t: "狀態", f: (e) => pill(...(STATUS_PILL[e.status] || [e.status, ""])) },
          { t: "圖表", f: (e) => (e.chart ? pill(e.chart.type, "info") : h("span", { class: "faint" }, "—")) },
          { t: "發布時間", f: (e) => (e.published_at ? [time(e.published_at), sub(ago(e.published_at))] : h("span", { class: "faint" }, "未發布")) },
          { t: "通知", f: (e) => (e.notified_at ? pill("已寄出", "ok", time(e.notified_at)) : h("span", { class: "faint" }, "—")) },
          {
            t: "操作",
            act: true,
            f: (e) =>
              h(
                "div",
                { class: "row" },
                btn("編輯", () => openEditor(e, ctx), { sm: true, role: "operator" }),
                btn(e.pinned ? "取消置頂" : "置頂", async () => {
                  await act(`/changelog/${e.id}/status`, { body: { pinned: !e.pinned } });
                  toast(e.pinned ? "已取消置頂" : "已置頂");
                  ctx.reload();
                }, { sm: true, role: "operator", tone: "ghost" }),
                e.status !== "published"
                  ? btn("發布", async () => {
                      if (!(await confirmBox("發布更新日誌", `確定公開發布「${e.title_zh}」到 /changelog/、RSS 與 JSON Feed 嗎？`, { ok: "發布" }))) return;
                      await act(`/changelog/${e.id}/status`, { body: { status: "published" } });
                      toast("已公開發布");
                      ctx.reload();
                    }, { sm: true, role: "operator", tone: "primary" })
                  : btn("下架", async () => {
                      if (!(await confirmBox("下架更新日誌", `確定暫時下架「${e.title_zh}」嗎？`, { ok: "下架", danger: true }))) return;
                      await act(`/changelog/${e.id}/status`, { body: { status: "unpublished" } });
                      toast("已下架");
                      ctx.reload();
                    }, { sm: true, role: "operator" }),
                e.status === "published" && !e.notified_at
                  ? btn("通知訂閱用戶", async () => {
                      const prev = await act(`/changelog/${e.id}/notify`, { body: { preview: true } });
                      if (!(await confirmBox("確認通知訂閱用戶", `將通知 ${prev.total ?? 0} 位已訂閱更新日誌的用戶（例如：${(prev.sample || []).join("、") || "無"}）。寄出後不可撤回。`, { ok: "確認寄出", danger: true }))) return;
                      await act(`/changelog/${e.id}/notify`, { body: { preview: false } });
                      toast("已排入寄送佇列");
                      ctx.reload();
                    }, { sm: true, role: "owner", live: true, disabled: !d.notify_available, title: d.notify_available ? "僅寄給已勾選 changelog_optin 的用戶" : "須先啟用訂閱偏好表" })
                  : null,
                e.status !== "published" && can("owner")
                  ? btn("刪除", async () => {
                      if (!(await confirmBox("刪除項目", `永久刪除草稿「${e.title_zh}」？`, { ok: "刪除", danger: true }))) return;
                      await act(`/changelog/${e.id}`, { method: "DELETE" });
                      toast("已刪除");
                      ctx.reload();
                    }, { sm: true, tone: "danger", role: "owner" })
                  : null
              ),
          },
        ],
        d.items,
        { emptyText: "尚未建立任何更新日誌", emptyAction: btn("建立第一筆草稿", () => openEditor(null, ctx), { tone: "primary", role: "operator" }) }
      ),
      { flush: true, sub: "公開頁面：/changelog/ · 動態來源：/changelog/rss.xml · /changelog/feed.json" }
    ),
  ];

  const auditTab = () => [
    card(
      "更新日誌稽核紀錄",
      table(
        [
          { t: "時間", f: (a) => [time(a.at), sub(ago(a.at))] },
          { t: "操作者", f: (a) => h("span", { class: "mono" }, a.actor) },
          { t: "動作", f: (a) => pill(a.action) },
          { t: "項目 ID", f: (a) => (a.entry_id ? `#${a.entry_id}` : "—") },
          { t: "明細", f: (a) => h("span", { class: "mono muted wrap-any" }, JSON.stringify(a.diff || {})) },
        ],
        auditData.items || [],
        { emptyText: "尚無稽核紀錄" }
      ),
      { flush: true }
    ),
  ];

  await tabView(ctx, [["entries", "更新日誌"], ["audit", "稽核紀錄"]], (t) => ({ entries: entriesTab, audit: auditTab })[t]());
}
