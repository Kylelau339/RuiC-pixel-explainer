import { act, ago, banner, btn, card, confirmBox, formDialog, h, int, kv, pill, toast } from "../ui.js";

const WEIGHTS = [["input_tokens", "輸入長度"], ["output_demand", "輸出需求"], ["structure", "結構"], ["multi_turn", "多輪對話"], ["cognitive_verbs", "推理動詞"], ["trivial", "簡單任務"], ["tools", "工具"]];
const GATEWAY = [
  ["max_inflight", "同時請求上限", 0, 64, "0 為不限"],
  ["inflight_queue_max", "排隊長度", 0, 200],
  ["inflight_wait_ms", "排隊等待 (ms)", 0, 60000],
  ["upstream_retries", "上游重試次數", 0, 2],
  ["upstream_retry_ms", "重試間隔 (ms)", 50, 2000],
  ["no_channel_retry_ms", "無渠道重試間隔 (ms)", 100, 3000],
  ["stream_bootstrap_retries", "串流啟動重試", 0, 2],
  ["max_tokens_cap", "輸出 tokens 上限", 0, 1e9, "0 為不限"],
  ["sse_keepalive_ms", "SSE 保活 (ms)", 0, 120000, "0 為關閉，或至少 5000"],
  ["client_keepalive_ms", "客戶端保活 (ms)", 5000, 600000],
  ["upstream_keepalive_ms", "上游保活 (ms)", 1000, 600000],
  ["upstream_max_sockets", "上游連線數", 4, 256],
];

const RETRY = { "402_wallet": "上游餘額不足", auth_account_unusable: "上游帳號不可用", no_available_channel: "沒有可用渠道", "5xx_transient": "暫時性 5xx" };
const ZERO = { max_inflight: "不限", max_tokens_cap: "不限", sse_keepalive_ms: "關閉" };
const gv = (k, v) => (v === 0 && ZERO[k] ? ZERO[k] : int(v));
const save = async (body, reload) => { await act("/routing", { method: "PUT", body }); toast("路由閘道設定已套用"); reload(); };

export const routingUnsupported = (r) => banner("warn", r?.capable ? "路由閘道支援線上設定，但營運台尚未取得設定權限。啟用寫入後會自動完成配對。" : "目前的路由閘道版本不支援線上設定。更新路由閘道後即可調整分流、閘道參數及上線新模型。");

export function splitCard(r, reload) {
  if (!r?.supported) return routingUnsupported(r);
  const s = r.settings;
  const weight = (k) => s.weights?.[k] ?? r.defaults?.weights?.[k];
  const edit = () => formDialog("分流設定", [
    { k: "enable_heuristic", label: "啟用複雜度分流", type: "checkbox", value: s.enable_heuristic, hint: "關閉後文字請求都走完整路由" },
    { k: "T_simple", label: "分流門檻（T_simple）", type: "number", min: 0, max: 100, value: s.T_simple, hint: `低於此分數走 Eco。預設 ${r.defaults.T_simple}` },
    ...WEIGHTS.map(([k, l]) => ({ k: `w_${k}`, label: `${l}權重`, type: "number", min: -100, max: 100, value: weight(k) })),
  ], (v) => save({ enable_heuristic: v.enable_heuristic, T_simple: v.T_simple, weights: Object.fromEntries(WEIGHTS.map(([k]) => [k, v[`w_${k}`]])) }, reload), { wide: true, review: true });
  return card("分流設定", [r.error ? banner("bad", `設定讀取失敗：${r.error}`) : null, kv([
    ["複雜度分流", pill(s.enable_heuristic ? "開啟" : "關閉", s.enable_heuristic ? "ok" : "warn")],
    ["分流門檻（T_simple）", `${s.T_simple}${s.T_simple !== r.defaults.T_simple ? `（預設 ${r.defaults.T_simple}）` : ""}`],
    ["評分權重", WEIGHTS.map(([k, l]) => `${l} ${weight(k) ?? "—"}`).join("、")],
  ])], { sub: r.updatedAt ? `更新於 ${ago(r.updatedAt)}` : "使用預設值", actions: btn("編輯分流", edit, { sm: true, role: "owner", live: true }) });
}

export function gatewayCard(r, g, reload) {
  const s = r?.settings;
  const edit = () => formDialog("路由閘道設定", GATEWAY.map(([k, label, min, max, hint]) => ({ k, label, type: "number", min, max, step: 1, value: s[k], hint: hint || `預設 ${r.defaults[k]}` })), (v) => save(v, reload), { wide: true, review: true });
  const reset = async () => {
    if (await confirmBox("還原預設", "把分流與閘道設定全部還原為部署預設值？", { ok: "還原" })) await save({ reset: true }, reload);
  };
  const rows = [
    ["進行中請求", g?.inflight ? `${g.inflight.active} / ${g.inflight.max || "不限"}` : "—"],
    ["排隊中", g?.inflight?.waiting ?? "—"],
    ...(s ? GATEWAY.map(([k, l]) => [l, h("span", {}, gv(k, s[k]), s[k] !== r.defaults[k] ? h("span", { class: "faint" }, ` · 預設 ${gv(k, r.defaults[k])}`) : null)])
      : g ? [["上游重試", g.retries], ["串流啟動重試", g.streamBootstrapRetries], ["SSE 保活 (ms)", g.sseKeepaliveMs], ["客戶端保活 (ms)", g.clientKeepaliveMs], ["輸出 tokens 上限", g.maxTokensCap || "不限"]] : []),
    g && ["重試條件", (g.retryOn || []).map((x) => RETRY[x] || x).join("、")],
  ];
  return card("路由閘道", g ? h("div", { class: "stack" }, s ? null : routingUnsupported(r), kv(rows)) : banner("bad", "無法讀取路由閘道狀態"), {
    sub: s ? "修改後即時生效，重啟後保留" : "",
    actions: s ? [Object.keys(r.overrides || {}).length ? btn("還原預設", reset, { sm: true, role: "owner", live: true }) : null, btn("編輯", edit, { sm: true, role: "owner", live: true })] : null,
  });
}
