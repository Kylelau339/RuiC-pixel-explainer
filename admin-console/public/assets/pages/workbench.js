import { act, api, banner, bar, btn, can, card, formDialog, h, int, kpi, kv, pct, pill, seg, table, time, toast } from "../ui.js";
import { gatewayCard, splitCard } from "./routing.js";
import { CHANNEL, STATUS, serviceList } from "./shared.js";
import { probeError } from "./network.js";

const POOL = { text_simple: "簡單文字", text_full: "完整文字", vision: "圖片", model: "獨立模型", kimi: "Kimi", unknown: "未知" };
const REASON = { public_kimi: "客戶指定 Kimi", published_model: "客戶指定獨立模型", image_parts: "請求包含圖片", vision_capability_ask: "詢問圖片能力", heuristic_disabled: "複雜度分流已關閉", unknown: "未知" };
const reasonText = (r) => {
  const s = String(r || "");
  if (s.includes("cross_fallback_kimi")) return `${s}（最後防護：切往 Kimi）`;
  if (s.includes("cross_fallback_deepseek")) return `${s}（最後防護：切往 DeepSeek 1214）`;
  if (s.includes("eco_fallback_1214")) return `${s}（Eco 失敗回退 1214）`;
  const m = /^score N (<|>=) T_simple (\d+)$/.exec(s);
  if (m) return m[1] === "<" ? `複雜度低於門檻 ${m[2]}` : `複雜度達到門檻 ${m[2]}`;
  if (s.startsWith("scorer_error")) return "評分失敗，改走完整路由";
  return REASON[s] || s;
};

const RANGES = [["24h", "24 小時"], ["7d", "7 天"], ["30d", "30 天"]];
const BREAKER_TONE = { closed: ["正常", "ok"], degraded: ["降級中", "warn"], open: ["熔斷開啟", "bad"] };
const SKIP_LABEL = {
  disabled: "開關已關閉",
  pass_only: "通行證請求略過",
  json_schema: "不支援 json_schema",
  context_limit: "超過 232K 上下文",
  max_tokens: "輸出上限 > 32K",
  target_open: "備援模型熔斷中",
};

function breakerPill(b) {
  const [label, tone] = BREAKER_TONE[b?.state] || ["未知", ""];
  return pill(label, tone, b?.last_error || "");
}

function topologyCard(d) {
  const cf = d.crossFallback || {};
  const ds = cf.deepseek || {};
  const km = cf.kimi || {};
  const fb = d.fallbacks || {};
  const mix = d.liveMix?.jsonl?.by_pool || d.liveMix?.by_pool || d.diskMix?.pools || {};
  const mixUp = d.liveMix?.jsonl?.by_upstream || d.liveMix?.by_upstream || d.diskMix?.upstream || {};
  const ch = d.channels || { deepseek: { active: 0, total: 0 }, kimi: { active: 0, total: 0 } };
  const ecoCount = Number(mixUp["deepseek-v4.1-flash-eco"] ?? mix.text_simple ?? 0);
  const fullCount = Number(mixUp["deepseek-v4.1-flash"] ?? mixUp["deepseek-v4.1-flash-1214"] ?? ((mix.text_full || 0) + (mix.vision || 0)));
  const kimiCount = Number(mixUp["kimi-k3.2-flash-eco"] ?? mix.kimi ?? 0);

  const node = (cls, title, sub, pills, stats) =>
    h("div", { class: `wb-node ${cls}` },
      h("div", { class: "wb-node-head" }, h("b", {}, title), h("div", { class: "row", style: { gap: "4px" } }, pills)),
      sub ? h("div", { class: "wb-node-sub" }, sub) : null,
      stats?.length ? h("div", { class: "wb-node-stats" }, stats.map(([k, v]) => h("div", {}, h("span", { class: "faint" }, k), h("strong", { class: "num" }, v)))) : null,
    );

  const flow = h("div", { class: "wb-flow", role: "region", "aria-label": "跨模型容錯與路由拓撲" },
    h("div", { class: "wb-col wb-entry" },
      node("entry", "客戶端請求", "/v1/chat/completions", [pill(d.liveMixOk ? "即時連線" : "磁碟紀錄", d.liveMixOk ? "ok" : "warn")], [
        ["閾值 T_simple", String(d.routing?.settings?.T_simple ?? d.routing?.defaults?.T_simple ?? 75)],
        ["啟用防護", cf.enabled === false ? "關閉" : "開啟"],
      ]),
    ),
    h("div", { class: "wb-arrow", "aria-hidden": "true" }, "→"),
    h("div", { class: "wb-col wb-primary" },
      node(`ds ${ds.state === "open" ? "is-open" : ds.state === "degraded" ? "is-warn" : ""}`, "DeepSeek Eco", "簡單文字與圖片 · 0.27×", [breakerPill(ds)], [
        ["請求數", int(ecoCount)],
        ["渠道", `${ch.deepseek.active}/${ch.deepseek.total}`],
      ]),
      h("div", { class: "wb-link-v" }, h("span", {}, `Eco 失敗 → 1214（${int(fb.eco_fallback_1214 || 0)}）`)),
      node(`ds ${ds.state === "open" ? "is-open" : ds.state === "degraded" ? "is-warn" : ""}`, "DeepSeek 1214", "複雜／長任務 · 0.42×", [pill("主備通道", "accent")], [
        ["請求數", int(fullCount)],
        ["連續失敗", String(ds.failures || 0)],
      ]),
    ),
    h("div", { class: "wb-bridge" },
      h("div", { class: `wb-bridge-pill ${cf.enabled === false ? "off" : "on"}` }, "最後一道防護"),
      h("div", { class: "wb-bridge-dir" }, h("span", {}, `DS → Kimi：${int(fb.cross_fallback_kimi || 0)}`)),
      h("div", { class: "wb-bridge-dir" }, h("span", {}, `Kimi → DS：${int(fb.cross_fallback_deepseek || 0)}`)),
    ),
    h("div", { class: "wb-col wb-fallback" },
      node(`km ${km.state === "open" ? "is-open" : km.state === "degraded" ? "is-warn" : ""}`, "Kimi K3.2 Eco", "全日固定價 · 0.42× · 僅 Chat", [breakerPill(km)], [
        ["請求數", int(kimiCount)],
        ["渠道", `${ch.kimi.active}/${ch.kimi.total}`],
      ]),
      d.kimiProbe ? h("div", { class: "wb-probe-meta" },
        pill(`探測 ${STATUS[d.kimiProbe.state]?.[0] || d.kimiProbe.state}`, d.kimiProbe.state === "ok" ? "ok" : d.kimiProbe.state === "down" ? "bad" : "warn"),
        d.kimiProbe.error ? h("span", { class: "faint sm-t" }, probeError(d.kimiProbe.error)) : null,
      ) : null,
    ),
  );

  return card("即時路由與跨模型容錯拓撲", flow, {
    sub: d.liveMixOk ? "數據直接來自 routing-proxy /route-mix 即時計數" : `即時端點不可達（${d.liveMixError || "offline"}），暫顯示磁碟 JSONL`,
  });
}

export default async function (ctx) {
  ctx.auto = 30000;
  const range = RANGES.some(([k]) => k === ctx.params.range) ? ctx.params.range : "24h";
  const d = await api(`/routing?range=${range}`);
  const cf = d.crossFallback || {};
  const cfg = d.routing?.settings || {};
  const def = d.routing?.defaults || {};
  const enabled = cfg.cross_model_fallback_enabled ?? def.cross_model_fallback_enabled ?? cf.enabled ?? true;
  const clamp = cfg.cross_model_clamp_max_tokens ?? def.cross_model_clamp_max_tokens ?? cf.clamp_max_tokens ?? false;
  const failures = cfg.cross_model_breaker_failures ?? def.cross_model_breaker_failures ?? cf.failure_threshold ?? 3;
  const cooldownMs = cfg.cross_model_breaker_cooldown_ms ?? def.cross_model_breaker_cooldown_ms ?? cf.cooldown_ms ?? 60000;
  const c = d.gateway?.concurrency;

  const editCross = () => formDialog("最後一道防護設定（DeepSeek ↔ Kimi）", [
    { k: "enabled", label: "啟用跨模型最後一道防護", type: "checkbox", value: Boolean(enabled), span: 2 },
    { k: "clampMaxTokens", label: "DeepSeek → Kimi 時允許自動將 max_tokens 限制在 32,000", type: "checkbox", value: Boolean(clamp), span: 2, hint: "關閉時，若請求要求 > 32K 輸出會跳過 fallback 以免截斷。" },
    { k: "failureThreshold", label: "熔斷連續失敗門檻", type: "number", min: 1, max: 20, step: 1, value: failures, required: true },
    { k: "cooldownMs", label: "熔斷冷卻時間（毫秒）", type: "number", min: 10000, max: 600000, step: 1000, value: cooldownMs, required: true, hint: "例如 60000 = 60 秒" },
  ], async (v) => {
    await act("/routing/cross-fallback", { method: "PUT", body: v });
    toast("防護設定已熱更新");
    ctx.reload();
  }, { wide: true });

  const resetBreaker = async (family) => {
    await act("/routing/cross-fallback/reset", { method: "POST", body: { family } });
    toast(family === "all" ? "已重置所有熔斷器" : `已重置 ${family} 熔斷器`);
    ctx.reload();
  };

  const probeDs = async () => {
    const r = await act("/network/probe");
    toast(`DeepSeek 探測完成：${STATUS[r.sample?.state]?.[0] || "完成"}`);
    ctx.reload();
  };
  const probeKimi = async () => {
    const r = await act("/network/probe-kimi");
    toast(r.ok ? `Kimi 探測完成：${STATUS[r.sample?.state]?.[0] || "完成"}` : `Kimi 探測失敗：${probeError(r.error)}`);
    ctx.reload();
  };

  const skips = cf.counts?.skipped || {};
  const skipRows = Object.entries(skips).filter(([, n]) => n > 0).map(([k, n]) => ({ reason: SKIP_LABEL[k] || k, count: n }));

  return h("div", { class: "stack" },
    !d.routing?.supported ? banner("warn", d.routing?.reason === "missing_token"
      ? "尚未建立 routing-proxy runtime/token（可能為唯讀模式 CD_ADMIN_WRITES=0），目前只能檢視健康狀態。"
      : "目前無法讀取 routing-proxy /internal/runtime，請確認閘道服務狀態。") : null,
    c?.mismatch ? banner("warn", `並發設定不一致：上游帳號池顯示上限為 ${int(c.poolCap)}，但路由閘道實際限流 max_inflight 為 ${int(c.gatewayMax)}。實際生效以閘道 max_inflight 為準。`) : null,
    h("div", { class: "row between" },
      seg(RANGES, range, (r) => { ctx.setParams({ range: r === "24h" ? "" : r }); ctx.reload(); }, "時間範圍"),
      h("div", { class: "row" },
        btn("立即探測 DeepSeek", probeDs, { sm: true, role: "operator", live: true, busyLabel: "探測中" }),
        btn("立即探測 Kimi", probeKimi, { sm: true, role: "operator", live: true, busyLabel: "探測中" }),
        btn("設定防護", editCross, { sm: true, tone: "primary", role: "owner", live: true }),
      )),
    topologyCard(d),
    h("div", { class: "grid g4" },
      kpi("跨模型 DS → Kimi", int(cf.counts?.deepseek_to_kimi ?? d.fallbacks?.cross_fallback_kimi ?? 0), `成功 ${int(cf.counts?.deepseek_to_kimi_ok || 0)} 次`),
      kpi("跨模型 Kimi → DS", int(cf.counts?.kimi_to_deepseek ?? d.fallbacks?.cross_fallback_deepseek ?? 0), `成功 ${int(cf.counts?.kimi_to_deepseek_ok || 0)} 次`),
      kpi("Eco → 1214 回退", int(d.fallbacks?.eco_fallback_1214 || 0), `${range} 紀錄`),
      kpi("目前並發", c?.active == null ? "—" : `${int(c.active)} / ${int(c.limit)}`, c?.mismatch ? `池 ${int(c.poolCap)} ≠ 閘道 ${int(c.gatewayMax)}` : `排隊 ${int(c?.waiting || 0)}`),
    ),
    h("div", { class: "grid g2" },
      card("雙向熔斷器狀態", h("div", { class: "stack" },
        kv([
          ["防護開關", pill(enabled ? "啟用中" : "已關閉", enabled ? "ok" : "warn")],
          ["超長 max_tokens", clamp ? "自動 clamp 至 32K" : "跳過 fallback"],
          ["熔斷門檻 / 冷卻", `連續 ${failures} 次失敗 · ${Math.round(cooldownMs / 1000)} 秒冷卻`],
          ["DeepSeek 狀態", [breakerPill(cf.deepseek), cf.deepseek?.last_trip_at ? h("span", { class: "faint sm-t", style: { marginLeft: "6px" } }, `上次觸發 ${time(cf.deepseek.last_trip_at)}`) : null]],
          ["Kimi 狀態", [breakerPill(cf.kimi), cf.kimi?.last_trip_at ? h("span", { class: "faint sm-t", style: { marginLeft: "6px" } }, `上次觸發 ${time(cf.kimi.last_trip_at)}`) : null]],
        ]),
        skipRows.length ? h("div", { class: "gap-s" },
          h("div", { class: "faint sm-t" }, "跳過 fallback 統計（程序啟動以來）"),
          h("div", { class: "row" }, skipRows.map((x) => pill(`${x.reason}：${int(x.count)}`, "")))) : null,
      ), {
        actions: can("owner") ? h("div", { class: "row" },
          btn("重置 DS", () => resetBreaker("deepseek"), { sm: true, role: "owner", live: true }),
          btn("重置 Kimi", () => resetBreaker("kimi"), { sm: true, role: "owner", live: true }),
          btn("全部重置", () => resetBreaker("all"), { sm: true, role: "owner", live: true }),
        ) : null,
      }),
      card("基礎服務健康（含 Caddy）", serviceList(d.services || [])),
    ),
    h("div", { class: "grid g2" },
      splitCard(d.routing, ctx.reload),
      gatewayCard(d.routing, d.gateway, ctx.reload),
    ),
    card("近期 Fallback 事件", table([
      { t: "時間", f: (e) => time(e.ts) },
      { t: "原模型", cls: "mono", f: (e) => e.clientModel || "—" },
      { t: "實際上游", cls: "mono", f: (e) => e.upstream || "—" },
      { t: "狀態", f: (e) => pill(e.status || "—", String(e.status).startsWith("2") ? "ok" : String(e.status).startsWith("5") ? "bad" : "warn") },
      { t: "原因", f: (e) => h("span", { title: e.reason }, reasonText(e.reason)) },
    ], d.fallbackEvents || [], { emptyText: "此期間尚無回退或跨模型 fallback 事件", dense: true }), { flush: true }),
    card("上游帳號與 Kimi 分身快覽", table([
      { t: "帳號", f: (a) => `#${a.id} ${a.label || ""}` },
      { t: "層級", f: (a) => pill((a.tier || "").toUpperCase() || "—", a.tier === "plus" ? "accent" : "") },
      { t: "DeepSeek 渠道", f: (a) => pill(CHANNEL[a.state]?.[0] || a.state, a.state === "active" ? "ok" : "bad") },
      { t: "Kimi 分身", f: (a) => a.kimiState ? pill(CHANNEL[a.kimiState]?.[0] || a.kimiState, a.kimiState === "active" ? "ok" : "bad") : "—" },
      { t: "剩餘額度", r: true, f: (a) => a.remainingPct == null ? "—" : [h("span", { class: "num" }, pct(a.remainingPct / 100, 1)), h("span", { class: "faint sm-t", style: { marginLeft: "6px" } }, a.quotaSource === "live" ? "實測" : "估算")] },
    ], d.accounts || [], { dense: true }), { flush: true, actions: h("a", { class: "btn sm", href: "#/upstream" }, "管理帳號與渠道") }),
    d.diskMix?.available ? card("路由分布（磁碟紀錄）", h("div", { class: "gap-m" },
      Object.entries(d.diskMix.pools || {}).sort((a, b) => b[1] - a[1]).map(([k, n]) =>
        h("div", { class: "meter-row" },
          h("div", { class: "row between sm-t" }, h("span", {}, POOL[k] || k), h("span", { class: "num" }, `${int(n)} · ${pct(n / (d.diskMix.total || 1))}`)),
          bar([[n / (d.diskMix.total || 1)]])))), { sub: `共 ${int(d.diskMix.total)} 次請求` }) : null,
  );
}
