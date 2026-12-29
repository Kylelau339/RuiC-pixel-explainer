import { act, ago, api, banner, btn, can, card, changed, confirmBox, confirmRun, dec, diffList, dialog, empty, errorText, formDialog, h, int, kpi, kv, mini, mount, pill, state, tabView, table, time, toLocalInput, toast, toneClass, until, usd } from "../ui.js";
import { FUNDING, WORKSPACE_TYPE, pctText, quotaSummary, tierText, windowText } from "../quota-display.js";
import { accountTitle, odLoginDialog } from "./od-login.js";
import { channelPill, confPill, jsonField, meter, mono, pctTone, pretty, rowEditor, sub } from "./shared.js";

const ANCHOR = { "402": "上游耗盡回應", "5h": "5 小時視窗", snapshot: "快照", manual: "手動設定", live: "OpenDesign 即時讀數" };
const SRC = { log: "請求日誌", reaper: "渠道巡檢", snapshot: "快照", "402": "上游耗盡回應", retry: "重試紀錄", channel: "渠道停用狀態" };
const feeOf = (p, t) => p.tiers[t]?.feeUsd ?? p.monthlyUsd;
const effectiveField = { k: "effectiveAt", label: "成本變更生效時間", type: "datetime-local", hint: "留空則從現在起生效，之前的成本不會重算", noreview: true, span: 2 };
const mappingRows = (models, mapping) => models.map((m) => ({ model: m, upstream: mapping[m] || "" }));
const mappingEditor = (models, mapping) => rowEditor([{ k: "model", l: "渠道模型" }, { k: "upstream", l: "上游模型", ph: "留空則相同" }], mappingRows(models, mapping), { add: "新增模型" });
const readMapping = (ed) => {
  const rows = ed.value();
  return { models: rows.map((r) => r.model), mapping: Object.fromEntries(rows.filter((r) => r.upstream).map((r) => [r.model, r.upstream])) };
};

export default async function (ctx) {
  const d = await api("/upstream");
  const chan = (id) => d.channels.find((c) => c.id === id);
  const sources = d.channels.filter((c) => !c.sourceId || !chan(c.sourceId));
  const cloneOf = (c) => (c.cloneId ? chan(c.cloneId) : null);
  const pool = (id) => d.pools.find((p) => p.id === id) || d.pools[0];
  const done = (msg) => { toast(msg); document.querySelectorAll("dialog.drawer").forEach((x) => x.close()); ctx.reload(); };
  const tierOpts = (p) => Object.entries(p.tiers).map(([k, t]) => [k, `${t.label}（每週 ${t.weekly} 點 · ${usd(feeOf(p, k), 0)}/月）`]);
  const accOf = (c) => d.accounts.find((a) => a.channelId === c.id);
  const od = d.odQuota || { enabled: false, profiles: [] };
  const quotaText = (c) => {
    const a = accOf(c);
    if (!a) return "—";
    const q = quotaSummary(a);
    if (q.value == null) return "—";
    const short = q.live ? a.quota.durationSeconds < 86400 : a.estimate.limiting === "short";
    return h("span", {}, h("span", { class: `num ${toneClass(pctTone(q.value))}` }, `${q.text}${short ? "（5h）" : ""}`), " ", h("span", { class: "faint sm-t" }, q.label));
  };
  const sourcePill = (q) => pill(q.label, q.tone, q.live ? "直接讀自 OpenDesign 的剩餘百分比" : "依我們的請求日誌推算的剩餘百分比");

  function connectForm(a, opts) {
    if (!od.enabled || !od.ready) {
      dialog(`連接 OpenDesign · ${accountTitle(a)}`, banner("info", !od.enabled ? "伺服器尚未啟用 OpenDesign 即時額度讀取，目前只顯示估算。" : od.problem));
      return;
    }
    odLoginDialog(a, od, done, opts);
  }

  const pendingOd = (accounts = d.accounts) => accounts
    .filter((a) => !a.archived && !a.liveQuota?.connected)
    .sort((a, b) => (a.channelId || 999) - (b.channelId || 999) || String(a.label).localeCompare(String(b.label), "zh-Hant"));

  let sequencing = false;
  let seqGen = 0;
  async function connectSequence(accounts, continuing = false) {
    if (!od.enabled || !od.ready) {
      dialog("依序連接 OpenDesign", banner("info", !od.enabled ? "伺服器尚未啟用 OpenDesign 即時額度讀取，目前只顯示估算。" : od.problem));
      return;
    }
    if (!continuing && sequencing) return;
    const gen = continuing ? seqGen : ++seqGen;
    sequencing = true;
    const queue = pendingOd(accounts);
    if (!queue.length) { sequencing = false; toast("全部帳號已連接 OpenDesign"); ctx.reload(); return; }
    const next = queue[0];
    odLoginDialog(next, od, async (msg, info) => {
      if (gen !== seqGen) return;
      toast(msg);
      if (info?.dismissed || !ctx.alive()) { sequencing = false; if (ctx.alive()) ctx.reload(); return; }
      try {
        const fresh = await api("/upstream");
        if (gen !== seqGen) return;
        if (!ctx.alive()) { sequencing = false; return; }
        await connectSequence(fresh.accounts, true);
      } catch (e) {
        if (gen !== seqGen) return;
        sequencing = false;
        toast(errorText(e), "bad");
        if (ctx.alive()) ctx.reload();
      }
    }, { autoStart: true, sequence: true, remaining: queue.length, onCancel: () => { if (gen === seqGen) sequencing = false; } });
  }

  async function refreshLive(a) {
    const r = await act(`/accounts/${a.id}/od-quota/refresh`);
    document.querySelectorAll("dialog.drawer").forEach((x) => x.close());
    toast(r.state === "live" ? `已更新，即時剩餘 ${pctText(r.remainingPct)}` : r.error?.text || "尚未取得即時讀數", r.state === "live" ? "ok" : "bad");
    ctx.reload();
  }

  function liveCard(a) {
    const l = a.liveQuota || { connected: false, state: "disconnected" };
    const q = quotaSummary(a);
    const tiers = pool(a.poolId).tiers;
    const cooling = l.refreshAt && Date.parse(l.refreshAt) > Date.now();
    const actions = h("div", { class: "row" },
      !l.connected && !a.archived ? btn("連接 OpenDesign", () => connectForm(a), { sm: true, tone: "primary", role: "owner" }) : null,
      l.connected && od.enabled && !a.archived ? btn("立即讀取", () => refreshLive(a), { sm: true, role: "operator", busyLabel: "讀取中", disabled: l.paused || cooling || l.error?.code === "channel_changed", title: cooling ? `${time(l.refreshAt)} 後可再次讀取` : l.paused ? "請先重新登入 OpenDesign" : "" }) : null,
      l.connected && od.enabled && !a.archived ? btn("重新登入", () => connectForm(a), { sm: true, tone: l.paused ? "primary" : "", role: "owner" }) : null,
      l.connected ? btn("中斷連接", () => confirmRun("中斷連接", `停止讀取「${a.label}」的 OpenDesign 額度，並改用估算？伺服器上保存的登入憑證會一併刪除。如要確保登入完全失效，請再到 OpenDesign 撤銷此登入工作階段。`, () => act(`/accounts/${a.id}/od-quota`, { method: "DELETE" }), { danger: true, done: "已中斷連接", after: () => { document.querySelectorAll("dialog.drawer").forEach((x) => x.close()); ctx.reload(); } }), { sm: true, tone: "danger", role: "owner" }) : null);
    if (!l.connected) {
      return card("OpenDesign 即時額度", h("div", { class: "stack" },
        h("p", { class: "muted sm-t" }, od.enabled ? "尚未連接。連接後會定期讀取 OpenDesign 的實際剩餘百分比。" : "伺服器尚未啟用即時額度讀取，目前使用下方的估算。"),
        actions), { actions: pill(q.stateLabel, q.stateTone) });
    }
    const has = l.remainingPct != null;
    return card("OpenDesign 即時額度", h("div", { class: "stack" },
      q.problem ? banner(l.state === "error" ? "bad" : "warn", `${q.problem}。目前改用估算 ${pctText(a.estimate.remainingPct)}。`) : null,
      kv([
        [q.live ? "即時剩餘" : "上次即時讀數", has ? `${pctText(l.remainingPct)}${q.live ? "" : "（已失效）"}` : "—"],
        ["方案", has ? tierText(l.tier, tiers) : "—"],
        ["重置時間", !has ? "—" : l.resetsAt ? `${time(l.resetsAt)}（${until(l.resetsAt)}）` : "尚未開始計時"],
        ...(l.windows?.length > 1 ? l.windows.map((w) => [`${windowText(w.durationSeconds)}額度`, `${pctText(w.remainingPct)}${w.resetsAt ? ` · ${time(w.resetsAt)} 重置` : ""}`]) : []),
        has && l.funding !== "coding_plan" ? ["扣款來源", FUNDING[l.funding] || l.funding] : null,
        ["最後成功讀取", l.lastSuccessAt ? `${time(l.lastSuccessAt)}（${ago(l.lastSuccessAt)}）` : "從未"],
        l.error?.at ? ["最後失敗", time(l.error.at)] : null,
        ["下次讀取", l.paused ? "已暫停，等待重新登入" : l.nextAt ? time(l.nextAt) : "—"],
        l.account ? ["OpenDesign 帳號", l.account] : null,
        ["工作區", l.workspace ? `${l.workspace}${WORKSPACE_TYPE[l.workspaceType] ? `（${WORKSPACE_TYPE[l.workspaceType]}）` : ""}` : "—"],
      ]),
      actions), { actions: pill(q.stateLabel, q.stateTone) });
  }
  const toggleChannel = (c, after) => confirmRun(c.state === "active" ? "停用渠道" : "啟用渠道", `${c.state === "active" ? "停用" : "啟用"}「${c.name}」${c.cloneId ? "及其 Kimi 分身渠道" : ""}？`, async () => {
    const r = await act(`/channels/${c.id}/status`, { body: { enabled: c.state !== "active" } });
    if (r.cloneHeld) toast(`Kimi 分身保持停用：${r.cloneHeld}`, "bad");
  }, { danger: c.state === "active", done: "已更新渠道狀態", after });

  function accountForm(a, preset = {}) {
    const p = pool(a?.poolId || preset.poolId);
    const chans = d.channels.filter((c) => d.unlinkedChannels.includes(c.id) || c.id === a?.channelId);
    const t0 = a?.tier || p.defaultTier;
    const owner = can("owner");
    const lock = owner ? false : "需要擁有者權限";
    const fill = (f, np, k) => { const t = np.tiers[k]; f.set("weeklyCredits", t.weekly); f.set("fiveHourCredits", t.fiveHour); f.set("monthlyUsd", feeOf(np, k)); };
    formDialog(a ? `編輯 ${a.label}` : "為現有渠道建立帳號", [
      { k: "label", label: "帳號名稱", value: a?.label || preset.label || "", required: true, section: "基本資料" },
      { k: "poolId", label: "帳號池", type: "select", value: p.id, options: d.pools.map((x) => [x.id, x.name]), section: "基本資料", disabled: lock, onChange: (v, f) => { const np = pool(v); f.setOptions("tier", tierOpts(np), np.defaultTier); fill(f, np, np.defaultTier); } },
      { k: "channelId", label: "綁定渠道", type: "select", value: a?.channelId || preset.channelId || "", options: [["", "不綁定"], ...chans.map((c) => [c.id, `#${c.id} ${c.name}`])], section: "基本資料", disabled: lock },
      { k: "tier", label: "方案", type: "select", value: t0, options: tierOpts(p), section: "基本資料", disabled: lock, onChange: (v, f) => fill(f, pool(f.values().poolId), v) },
      { k: "weeklyCredits", label: "每週點數", type: "number", value: a?.weeklyCredits ?? p.tiers[t0].weekly, min: 0.01, required: true, section: "額度與費用", disabled: lock },
      { k: "fiveHourCredits", label: "5 小時點數", type: "number", value: a ? a.fiveHourCredits : p.tiers[t0].fiveHour, min: 0, hint: "沒有限制請留空", section: "額度與費用", disabled: lock },
      { k: "monthlyUsd", label: "月費（USD）", type: "number", value: a?.monthlyUsd ?? feeOf(p, t0), min: 0, required: true, section: "額度與費用", disabled: lock },
      { k: "bonusCredits", label: "贈送點數", type: "number", value: a?.bonusCredits || 0, min: 0, section: "額度與費用", disabled: lock, hint: "一次性贈送，用完即止" },
      { k: "billingStart", label: "開始計費", type: "datetime-local", value: toLocalInput(a?.billingStart || new Date().toISOString()), section: "額度與費用", disabled: lock },
      { k: "expiresAt", label: "方案到期", type: "datetime-local", value: toLocalInput(a?.expiresAt), section: "額度與費用", disabled: lock },
      { k: "resetAnchor", label: "已知重置時間", type: "datetime-local", value: toLocalInput(a?.resetAnchor), hint: "任一週期的重置時間", section: "額度與費用" },
      { k: "autoRenew", label: "自動續訂", type: "checkbox", value: a?.autoRenew ?? true, section: "額度與費用", disabled: lock },
      owner && a?.confirmed && { ...effectiveField, section: "額度與費用" },
      { k: "confirmed", label: "已確認方案與月費", type: "checkbox", value: a ? a.confirmed : true, span: 2, disabled: lock },
      a && { k: "archived", label: "封存此帳號", type: "checkbox", value: a.archived, span: 2, hint: "封存後停止攤提月費", disabled: lock },
      { k: "notes", label: "備註", type: "textarea", value: a?.notes || "", span: 2 },
    ], async (v) => {
      const body = owner ? { ...v, channelId: v.channelId ? Number(v.channelId) : null, plan: pool(v.poolId).tiers[v.tier]?.label } : v;
      await act(a ? `/accounts/${a.id}` : "/accounts", { method: a ? "PUT" : "POST", body });
      done("已儲存上游帳號");
    }, { wide: true, review: true, create: !a });
  }

  function snapshotForm(a) {
    let source = "manual";
    formDialog(`記錄額度快照 · ${a.label}`, [
      { k: "remainingPct", label: "剩餘額度（%）", type: "number", min: 0, max: 100, required: true },
      { k: "countdown", label: "重置倒數", placeholder: "例如 6d 1h" },
      { k: "windowResetsAt", label: "或指定重置時間", type: "datetime-local" },
      { k: "expiresAt", label: "方案到期", type: "datetime-local", value: toLocalInput(a.expiresAt), disabled: can("owner") ? false : "需要擁有者權限" },
      { k: "paygUsd", label: "錢包餘額（USD）", type: "number", min: 0, value: Math.round(((a.snapshot?.paygUsd ?? 0) + (a.payments || []).filter((x) => x.kind === "wallet" && (!a.snapshot || Date.parse(x.at) > Date.parse(a.snapshot.at))).reduce((t, x) => t + (Number(x.usd) || 0), 0)) * 100) / 100, hint: "已加上上次快照後記錄的錢包儲值，請依上游後台的實際餘額修正" },
      { k: "resetCards", label: "重置卡數量", type: "number", min: 0, step: 1, value: a.snapshot?.resetCards ?? 0 },
    ], async (v) => {
      const body = { ...v, source };
      if (body.expiresAt && toLocalInput(body.expiresAt) === toLocalInput(a.expiresAt)) delete body.expiresAt;
      await act(`/accounts/${a.id}/snapshot`, { body });
      done("已記錄快照並校準估算");
    }, {
      intro: h("p", { class: "muted sm-t" }, "填入上游後台目前顯示的數值。系統會用它校準自動估算。"),
      extra: state.session.vision && state.session.writes ? (f) => {
        const msg = h("small", { class: "muted" });
        const input = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", onchange: async () => {
          const file = input.files[0];
          if (!file) return;
          if (file.size > 4 * 1024 * 1024) { msg.textContent = "圖片需小於 4 MB"; return; }
          msg.textContent = "辨識中…";
          try {
            const image = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
            const r = await api("/snapshot/read", { method: "POST", body: { image } });
            for (const k of ["remainingPct", "countdown", "paygUsd", "resetCards"]) if (r[k] != null) f.set(k, r[k]);
            if (r.expiresAt && can("owner")) f.set("expiresAt", toLocalInput(r.expiresAt));
            source = "screenshot";
            msg.textContent = "已填入辨識結果，請核對後儲存";
          } catch (e) { msg.textContent = errorText(e); }
        } });
        return h("label", { class: "field" }, h("span", {}, "從截圖讀取"), input, msg);
      } : null,
    });
  }

  function paymentForm(a) {
    formDialog(`記錄付款 · ${a.label}`, [
      { k: "usd", label: "金額（USD）", type: "number", min: 0.01, value: a.monthlyUsd, required: true },
      { k: "kind", label: "類型", type: "select", value: "subscription", options: [["subscription", "訂閱"], ["wallet", "錢包儲值"]] },
      { k: "at", label: "付款時間", type: "datetime-local", value: toLocalInput(new Date().toISOString()) },
      { k: "note", label: "備註" },
    ], async (v) => { await act(`/accounts/${a.id}/payments`, { body: v }); done("已記錄付款"); });
  }

  function accountDrawer(a) {
    const e = a.estimate;
    const c = a.channelId ? chan(a.channelId) : null;
    const closeAll = () => { document.querySelectorAll("dialog.drawer").forEach((x) => x.close()); ctx.reload(); };
    dialog(a.label, h("div", { class: "stack" },
      e.alerts.filter((x) => x.code !== "od_quota" && x.code !== "od_credential").map((x) => banner(x.level === "critical" ? "bad" : "warn", x.text)),
      h("div", { class: "row" },
        btn("記錄快照", () => snapshotForm(a), { tone: "primary", role: "operator" }),
        btn("編輯", () => accountForm(a), { role: "operator" }),
        btn("記錄付款", () => paymentForm(a), { role: "owner" }),
        !a.confirmed && btn("確認方案與月費", () => confirmRun("確認方案與月費", kv([["方案", a.tierLabel], ["月費", usd(a.monthlyUsd)], ["每週點數", dec(a.weeklyCredits)], ["5 小時點數", a.fiveHourCredits ? dec(a.fiveHourCredits) : "無限制"]]), () => act(`/accounts/${a.id}`, { method: "PUT", body: { confirmed: true } }), { ok: "確認", done: "已確認", after: closeAll }), { role: "owner" })),
      c ? card("渠道", h("div", { class: "stack" },
        kv([["渠道", `#${c.id} ${c.name}`], ["狀態", channelPill(c.state)], ["優先級 / 權重", `${c.routePriority} / ${c.routeWeight}`],
          a.kimiChannel && ["Kimi 分身渠道", h("span", { class: "row", style: { justifyContent: "flex-end" } }, `#${a.kimiChannel.id}`, channelPill(a.kimiChannel.state))]]),
        d.heldClones?.[c.id] ? banner("warn", d.heldClones[c.id]) : null,
        h("div", { class: "row" },
          btn("調整優先級", () => formDialog(`優先級 · ${c.name}`, [{ k: "priority", label: "優先級", type: "number", step: 1, min: -1000, max: 1000, value: c.routePriority, required: true, span: 2, hint: `數字越大越優先。其他渠道：${sources.filter((x) => x.id !== c.id).map((x) => `${x.name} ${x.routePriority}`).join("、") || "無"}` }],
            async (v) => { await act(`/channels/${c.id}`, { method: "PUT", body: v }); done("已更新優先級"); }, { review: true }), { sm: true, role: "owner", live: true }),
          btn(c.state === "active" ? "停用渠道" : "啟用渠道", () => toggleChannel(c, closeAll), { sm: true, tone: c.state === "active" ? "danger" : "", role: "operator", live: true }),
          btn("渠道詳情", () => { document.querySelector("dialog.drawer")?.close(); channelDrawer(c); }, { sm: true }),
          h("a", { class: "btn sm", href: `#/logs?channel=${c.id}` }, "查看日誌")))) : null,
      liveCard(a),
      card("額度估算", kv([
        ["估算每週剩餘", e.remainingPct == null ? "—" : `${pctText(e.weeklyPct ?? e.remainingPct)}（${dec(e.remainingCredits)} / ${dec(e.budget)} 點）`],
        e.bonusCredits ? ["贈送點數剩餘", `${dec(e.bonusCredits)} 點`] : null,
        ["本週期已用", e.usedCredits == null ? "—" : `${dec(e.usedCredits)} 點`],
        e.baseline && ["估算基準", `${time(e.baseline.at)} 的${e.baseline.source === "live" ? "即時讀數" : "快照記錄"}剩餘 ${e.baseline.pct}%，之後依用量扣減`],
        e.short && ["5 小時剩餘", `${e.short.pct}%（${dec(e.short.remaining)} / ${dec(e.short.budget)} 點）${e.limiting === "short" ? " · 目前受此限制" : ""}`],
        e.burnPerDay != null && ["消耗速度", `每天約 ${dec(e.burnPerDay, 1)} 點`],
        e.runsOutAt && ["預計用完", h("span", { class: !e.resetsAt || e.runsOutAt < e.resetsAt ? "neg" : "" }, `${time(e.runsOutAt)}（${until(e.runsOutAt)}）${e.resetsAt && e.runsOutAt >= e.resetsAt ? " · 晚於重置" : ""}`)],
        ["週期開始", time(e.windowStart)],
        ["下次重置", e.resetsAt ? `${time(e.resetsAt)}（${until(e.resetsAt)}）` : "未知"],
        ["重置時間來源", ANCHOR[e.anchorSource] || "—"],
        ["校準係數", e.k == null ? "—" : `${e.k}×`],
        ["可信度", confPill(e.confidence)],
      ]), { sub: quotaSummary(a).live ? "依請求日誌推算，作為即時讀數失效時的備援" : "依請求日誌推算，目前採用此數值" }),
      card("方案與費用", kv([
        ["帳號池", a.poolName], ["方案", a.tierLabel], ["月費", usd(a.monthlyUsd)], ["每點成本", usd(a.unitUsd, 3)],
        ["開始計費", time(a.billingStart)], ["到期", time(a.expiresAt)], ["自動續訂", a.autoRenew ? "是" : "否"],
        !c && ["渠道", a.channelId ? `#${a.channelId}` : "未綁定"],
        ["確認狀態", a.confirmed ? `已確認${a.confirmedBy ? `（${a.confirmedBy}）` : ""}` : "待確認"],
        a.notes && ["備註", a.notes],
      ])),
      card("快照紀錄", table([{ t: "時間", f: (s) => time(s.at) }, { t: "剩餘", r: true, f: (s) => `${s.remainingPct}%` }, { t: "重置", f: (s) => time(s.windowResetsAt) }, { t: "錢包", r: true, f: (s) => usd(s.paygUsd) }, { t: "記錄者", f: (s) => s.by || "—" }], a.history, { emptyText: "尚無快照", dense: true }), { flush: true }),
      e.events?.length ? card("耗盡事件", table([{ t: "時間", f: (x) => time(x.at) }, { t: "預計恢復", f: (x) => time(x.resetAt) }, { t: "來源", f: (x) => SRC[x.source] || x.source }], e.events, { dense: true }), { flush: true }) : null,
      card("付款紀錄", table([{ t: "時間", f: (x) => time(x.at) }, { t: "類型", f: (x) => (x.kind === "wallet" ? "錢包" : "訂閱") }, { t: "金額", r: true, f: (x) => usd(x.usd) }, { t: "備註", f: (x) => x.note || "—" },
        { t: "", act: true, f: (x) => btn("刪除", () => confirmRun("刪除付款紀錄", `刪除 ${usd(x.usd)} 的付款紀錄？`, () => act(`/accounts/${a.id}/payments/${x.id}`, { method: "DELETE" }), { danger: true, done: "已刪除", after: () => { document.querySelector("dialog.drawer")?.close(); ctx.reload(); } }), { sm: true, tone: "danger", role: "owner" }) }], a.payments || [], { emptyText: "尚無付款紀錄", dense: true }), { flush: true }),
      h("div", { class: "row" },
        a.channelId && btn("重設額度估算", () => confirmRun("重設額度估算", "清除此帳號的校準資料與耗盡紀錄。更換上游帳號後才需要執行。", () => act(`/accounts/${a.id}/quota-reset`), { danger: true, done: "已重設估算", after: () => { document.querySelector("dialog.drawer")?.close(); ctx.reload(); } }), { role: "operator" }),
        btn("刪除帳號", () => confirmRun("刪除上游帳號", `刪除「${a.label}」的營運台紀錄？渠道本身會保留。`, () => act(`/accounts/${a.id}`, { method: "DELETE" }), { danger: true, done: "已刪除", after: () => { document.querySelector("dialog.drawer")?.close(); ctx.reload(); } }), { tone: "danger", role: "owner" })),
    ), { drawer: true });
  }

  function accountCard(a) {
    const e = a.estimate;
    const sev = e.alerts.some((x) => x.level === "critical") ? "bad" : e.alerts.length ? "warn" : "ok";
    const short = e.limiting === "short" && e.short;
    const q = quotaSummary(a);
    const l = a.liveQuota || {};
    const reset = q.resetsAt;
    return h("section", { class: `card acct sev-${sev}` },
      h("div", { class: "row between" }, h("div", {}, h("h4", {}, h("button", { type: "button", class: "rowlink", onclick: () => accountDrawer(a) }, accountTitle(a))), h("div", { class: "faint sm-t" }, `${a.poolName} · ${a.tierLabel} · ${usd(a.monthlyUsd)}/月`)), channelPill(a.channel?.state || "none")),
      h("div", { class: "meter-row" },
        h("div", { class: "row between" }, h("span", { class: "row" }, h("span", { class: `big ${toneClass(pctTone(q.value))}` }, q.text), sourcePill(q)), h("span", { class: "muted sm-t" }, q.live ? `${windowText(l.durationSeconds)}額度剩餘` : e.remainingCredits == null ? "無法估算" : short ? `5 小時額度剩 ${dec(e.short.remaining, 1)} / ${dec(e.short.budget, 1)} 點` : `每週額度剩 ${dec(e.remainingCredits, 1)} / ${dec(e.budget, 1)} 點`)),
        meter(q.value),
        h("div", { class: "row between sm-t" }, h("span", { class: "muted" }, reset ? `${until(reset)}重置 · ${time(reset)}` : q.live ? "尚未開始計時" : short ? "5 小時滾動計算" : "重置時間未知"), q.live ? null : confPill(e.confidence)),
        l.connected ? h("div", { class: "row between sm-t" },
          h("span", { class: "muted" }, l.lastSuccessAt ? `OpenDesign ${tierText(l.tier, pool(a.poolId).tiers)} · 最後成功讀取 ${time(l.lastSuccessAt)}` : "OpenDesign 尚未成功讀取"),
          pill(q.stateLabel, q.stateTone, q.problem || undefined)) : null,
        q.secondary ? h("span", { class: "faint sm-t" }, `${q.secondary.label} ${q.secondary.text}${q.secondary.source === "stale" ? "（已失效）" : ""}`) : null,
        !q.live && e.runsOutAt && (!e.resetsAt || e.runsOutAt < e.resetsAt) ? h("span", { class: "sm-t warnc" }, `依目前用量預計 ${until(e.runsOutAt)}用完`) : null),
      e.alerts.length ? h("div", { class: "chips" }, e.alerts.map((x) => pill(x.text, x.level === "critical" ? "bad" : "warn"))) : null,
      !a.confirmed ? h("div", {}, pill("方案與月費待確認", "info")) : null,
      mini([["7 天點數", dec(e.week.credits, 1)], ["7 天成本", usd(e.week.costUsd)], ["7 天請求", int(e.week.requests)]]),
      h("div", { class: "row" }, btn("記錄快照", () => snapshotForm(a), { sm: true, role: "operator" }),
        od.enabled && !l.connected ? btn("連接 OpenDesign", () => connectForm(a), { sm: true, role: "owner" }) : null, btn("編輯", () => accountForm(a), { sm: true, role: "operator" }), btn("詳情", () => accountDrawer(a), { sm: true, tone: "ghost" })));
  }

  function accountsTab() {
    const live = d.accounts.filter((a) => !a.archived);
    const archived = d.accounts.filter((a) => a.archived);
    const rem = live.reduce((t, a) => t + (a.estimate.remainingCredits || 0), 0);
    const cap = live.reduce((t, a) => t + a.weeklyCredits, 0);
    return [
      h("div", { class: "grid g4" },
        kpi("上游帳號", int(live.length), `${live.filter((a) => a.channel?.state === "active").length} 個啟用中`),
        kpi("估算剩餘點數", dec(rem, 1), `總容量 ${dec(cap, 0)} 點`),
        kpi("每月訂閱費", usd(live.reduce((t, a) => t + a.monthlyUsd, 0)), d.unconfirmed ? `${d.unconfirmed} 個待確認` : "全部已確認"),
        kpi("需要處理", int(d.alerts), `低於 ${d.rules.lowPct}% 會發出警示`, d.alerts ? "neg" : "")),
      od.enabled
        ? banner("info", h("b", {}, "額度說明："), `標示「即時讀數」的百分比直接讀自 OpenDesign，每 ${od.intervalMinutes} 分鐘更新一次。未連接、讀取失敗或讀數超過 ${od.staleMinutes} 分鐘時，改用標示「估算」的數值，該數值依我們的請求日誌推算。`)
        : banner("info", h("b", {}, "估算說明："), "這是依我們的請求日誌推算的即時估算，不是 OpenDesign 官方餘額。若帳號在其他地方也被使用，估算的剩餘額度會偏高。"),
      od.enabled && od.ready && pendingOd().length ? banner("warn", h("div", { class: "row between" },
        h("span", {}, `還有 ${pendingOd().length} 個帳號尚未連接 OpenDesign。請依對話框上的渠道編號，登入該渠道所屬的 OpenDesign 帳號。`),
        btn("依序連接剩餘帳號", () => connectSequence(), { sm: true, tone: "primary", role: "owner", disabled: sequencing }))) : null,
      h("div", { class: "row between" }, h("span", { class: "muted sm-t" }, "記錄快照可校準估算。"), h("div", { class: "row" },
        d.unlinkedChannels.length ? btn("綁定現有渠道", () => accountForm(), { role: "owner" }) : null,
        btn("新增帳號", newChannel, { tone: "primary", role: "owner", live: true }))),
      live.length ? h("div", { class: "grid g3" }, live.map(accountCard)) : h("div", { class: "card" }, empty("尚未建立上游帳號")),
      archived.length ? card("已封存", table([{ t: "帳號", f: (a) => a.label }, { t: "帳號池", f: (a) => a.poolName }, { t: "封存時間", f: (a) => time(a.archivedAt) }], archived, { onRow: accountDrawer }), { flush: true }) : null,
    ];
  }

  function poolForm(p) {
    const src = p || d.pools[0];
    const mult = rowEditor([{ k: "model", l: "上游模型" }, { k: "plan", l: "方案倍率", type: "number" }, { k: "wallet", l: "錢包倍率", type: "number" }], Object.entries(src.multipliers).map(([model, v]) => ({ model, ...v })), { add: "新增模型倍率", blank: { plan: 1, wallet: 1 } });
    const tiers = rowEditor([{ k: "key", l: "代號" }, { k: "label", l: "名稱" }, { k: "weekly", l: "每週點數", type: "number" }, { k: "fiveHour", l: "5 小時點數", type: "number" }, { k: "feeUsd", l: "月費 USD", type: "number" }], Object.entries(src.tiers).map(([key, t]) => ({ key, ...t })), { add: "新增方案" });
    const map = mappingEditor(src.profile.models, src.profile.mapping);
    const sec = (t, el, hint) => h("fieldset", { class: "fsec" }, h("legend", {}, t), hint ? h("p", { class: "faint sm-t", style: { marginBottom: "8px" } }, hint) : null, el);
    formDialog(p ? `編輯帳號池 · ${p.name}` : "新增帳號池", [
      { k: "name", label: "名稱", value: p?.name || "", required: true },
      { k: "provider", label: "供應商", value: p?.provider || "" },
      { k: "monthlyUsd", label: "預設月費（USD）", type: "number", min: 0, value: src.monthlyUsd },
      { k: "windowDays", label: "額度週期（天）", type: "number", min: 1, max: 365, value: src.windowDays },
      { k: "concurrency", label: "並發上限", type: "number", min: 0, value: src.concurrency },
      { k: "defaultTier", label: "預設方案", type: "select", value: src.defaultTier, options: tierOpts(src) },
      { k: "baseUrl", label: "上游網址", value: src.profile.baseUrl, required: true, section: "新渠道範本", span: 2 },
      { k: "groups", label: "服務群組", type: "multi", value: src.profile.groups, options: [...new Set([...d.groups, ...src.profile.groups])].map((g) => [g, g]), section: "新渠道範本", span: 2 },
      { k: "testModel", label: "測試模型", value: src.profile.testModel, section: "新渠道範本", span: 2 },
      { k: "setting", label: "渠道設定（setting）", type: "textarea", mono: true, value: src.profile.setting, section: "新渠道範本" },
      { k: "settings", label: "進階設定（settings）", type: "textarea", mono: true, value: src.profile.settings, section: "新渠道範本" },
      p && effectiveField,
      { k: "notes", label: "備註", type: "textarea", value: p?.notes || "", span: 2 },
    ], async (v) => {
      const { baseUrl, groups, testModel, setting, settings, ...rest } = v;
      jsonField(setting, "渠道設定"); jsonField(settings, "進階設定");
      const body = {
        ...rest,
        multipliers: Object.fromEntries(mult.value().map((r) => [r.model, { plan: r.plan, wallet: r.wallet }])),
        tiers: Object.fromEntries(tiers.value().map((r) => [r.key, { label: r.label, weekly: r.weekly, fiveHour: r.fiveHour, feeUsd: r.feeUsd }])),
        profile: { baseUrl, groups, testModel, setting, settings, ...readMapping(map) },
      };
      await act(p ? `/pools/${p.id}` : "/pools", { method: p ? "PUT" : "POST", body });
      done("已儲存帳號池");
    }, { wide: true, extra: () => [
      sec("上游模型成本倍率", mult.el, "依實際送往上游的模型計算。方案倍率用於訂閱點數，錢包倍率用於額度用盡後的按量計費。"),
      sec("方案", tiers.el),
      sec("新渠道模型", map.el),
    ] });
  }

  function poolsTab() {
    return [
      d.unmappedModels.length ? banner("warn", `以下上游模型缺少成本倍率：${d.unmappedModels.join("、")}。請在帳號池中補上。`) : null,
      h("div", { class: "row between" }, h("span", { class: "muted sm-t" }, "帳號池定義方案、成本倍率與新渠道範本。"), btn("新增帳號池", () => poolForm(), { tone: "primary", role: "owner" })),
      d.pools.map((p) => card(p.name, h("div", { class: "stack" },
        mini([["帳號", `${p.activeCount} / ${p.accountCount}`], ["剩餘點數", p.remainingCredits == null ? "—" : `${dec(p.remainingCredits, 1)} / ${dec(p.capacityCredits, 0)}`], ["每月費用", usd(p.monthlyUsdTotal)], ["7 天成本", usd(p.weekCostUsd)]]),
        h("div", { class: "grid g2" },
          h("div", { class: "card" }, table([{ t: "上游模型", f: ([m]) => mono(m) }, { t: "方案倍率", r: true, f: ([, v]) => `${v.plan}×` }, { t: "錢包倍率", r: true, f: ([, v]) => `${v.wallet}×` }], Object.entries(p.multipliers), { dense: true })),
          h("div", { class: "card" }, table([{ t: "方案", f: ([, t]) => t.label }, { t: "每週點數", r: true, f: ([, t]) => dec(t.weekly) }, { t: "5 小時", r: true, f: ([, t]) => (t.fiveHour ? dec(t.fiveHour) : "—") }, { t: "月費", r: true, f: ([k]) => usd(feeOf(p, k)) }], Object.entries(p.tiers), { dense: true }))),
        kv([["上游網址", mono(p.profile.baseUrl)], ["並發上限", int(p.concurrency)], ["額度週期", `${p.windowDays} 天`], ["新渠道模型", h("div", { class: "chips", style: { justifyContent: "flex-end" } }, p.profile.models.map((m) => pill(p.profile.mapping[m] ? `${m} → ${p.profile.mapping[m]}` : m)))], p.notes && ["備註", p.notes]])),
      { sub: p.provider, actions: [btn("編輯", () => poolForm(p), { sm: true, role: "owner" }), d.pools.length > 1 && !p.inUse ? btn("刪除", () => confirmRun("刪除帳號池", `刪除「${p.name}」？`, () => act(`/pools/${p.id}`, { method: "DELETE" }), { danger: true, done: "已刪除", after: ctx.reload }), { sm: true, tone: "danger", role: "owner" }) : null] })),
    ];
  }

  const testResult = (r) => (r.ok ? toast(`測試成功：${r.model} · ${int(r.ms)} ms`) : toast(`測試失敗：${r.error}`, "bad"));

  function channelForm(c) {
    const owner = can("owner");
    const map = mappingEditor(c.models, c.mapping);
    const base = { name: c.name, priority: c.routePriority, weight: c.routeWeight, tag: c.tag, remark: c.remark, autoBan: c.autoBan, groups: c.groups, testModel: c.testModel, baseUrl: c.baseUrl, setting: c.setting, settings: c.settings, paramOverride: c.paramOverride, headerOverride: c.headerOverride };
    const lock = owner ? false : "需要擁有者權限";
    formDialog(`編輯渠道 · ${c.name}`, [
      { k: "name", label: "名稱", value: c.name, required: true },
      { k: "tag", label: "標籤", value: c.tag },
      { k: "priority", label: "優先級", type: "number", step: 1, min: -1000, max: 1000, value: c.routePriority, disabled: lock, hint: "數字越大越優先" },
      { k: "weight", label: "權重", type: "number", step: 1, min: 0, max: 10000, value: c.routeWeight, disabled: lock },
      { k: "groups", label: "服務群組", type: "multi", span: 2, value: c.groups, disabled: lock, options: [...new Set([...d.groups, ...c.groups])].map((g) => [g, g]) },
      { k: "testModel", label: "測試模型", value: c.testModel },
      { k: "autoBan", label: "錯誤時自動停用", type: "checkbox", value: c.autoBan },
      { k: "remark", label: "備註", value: c.remark, span: 2 },
      { k: "baseUrl", label: "上游網址", value: c.baseUrl, disabled: lock, section: "進階設定", span: 2 },
      { k: "key", label: "更換上游金鑰", type: "password", placeholder: "留空則不變", disabled: lock, section: "進階設定", span: 2, hint: "更換後會重設額度估算" },
      { k: "setting", label: "渠道設定（setting）", type: "textarea", mono: true, value: c.setting, disabled: lock, section: "進階設定" },
      { k: "settings", label: "進階設定（settings）", type: "textarea", mono: true, value: c.settings, disabled: lock, section: "進階設定" },
      { k: "paramOverride", label: "參數覆寫", type: "textarea", mono: true, value: c.paramOverride, disabled: lock, section: "進階設定" },
      { k: "headerOverride", label: "標頭覆寫", type: "textarea", mono: true, value: c.headerOverride, disabled: lock, section: "進階設定" },
    ], async (v) => {
      const body = changed(v, base);
      if (!body.key) delete body.key;
      for (const k of ["setting", "settings", "paramOverride", "headerOverride"]) if (k in body) jsonField(body[k], k);
      if (owner) {
        const m = readMapping(map);
        if (JSON.stringify(m.models) !== JSON.stringify(c.models)) body.models = m.models;
        if (JSON.stringify(m.mapping) !== JSON.stringify(c.mapping)) body.mapping = m.mapping;
      }
      if (!Object.keys(body).length) return;
      const r = await act(`/channels/${c.id}`, { method: "PUT", body });
      done(r.unmapped?.length ? `已儲存。缺少成本倍率：${r.unmapped.join("、")}` : "已儲存渠道");
    }, {
      wide: true,
      extra: owner ? () => h("fieldset", { class: "fsec" }, h("legend", {}, "模型與上游對應"), map.el) : null,
      review: (v, rows) => {
        if (owner) {
          const m = readMapping(map);
          const fmt = (ms, mp) => ms.map((x) => (mp[x] ? `${x}→${mp[x]}` : x)).join("、");
          const a = fmt(c.models, c.mapping), b = fmt(m.models, m.mapping);
          if (a !== b) rows = [...rows, ["模型", a, b]];
        }
        if (!rows.length) throw new Error("沒有任何變更");
        return { rows, note: c.cloneId ? "金鑰、群組、優先級與進階設定會同步到 Kimi 分身渠道。" : undefined };
      },
    });
  }

  function newChannel() {
    const p = d.pools[0];
    const drafts = d.drafts || [];
    formDialog("新增上游帳號與渠道", [
      { k: "name", label: "名稱", required: true },
      { k: "poolId", label: "帳號池", type: "select", value: p.id, options: d.pools.map((x) => [x.id, x.name]), onChange: (v, f) => { const np = pool(v); f.setOptions("tier", tierOpts(np), np.defaultTier); f.set("monthlyUsd", feeOf(np, np.defaultTier)); } },
      { k: "key", label: "上游金鑰", type: "password", required: true, span: 2 },
      drafts.length ? { k: "draft", label: "服務模型", type: "select", value: "", span: 2, options: [["", "沿用設定來源的模型"], ...drafts.map((m) => [m.name, `只服務草稿模型 ${m.label}`])], hint: "草稿模型的專用渠道會在模型上線時啟用" } : null,
      { k: "templateId", label: "設定來源", type: "select", value: "", span: 2, options: [["", "帳號池範本"], ...sources.filter((c) => !c.sourceId).map((c) => [c.id, `複製 #${c.id} ${c.name}`])] },
      { k: "priority", label: "優先級", type: "number", step: 1, min: -1000, max: 1000, value: 0 },
      { k: "weight", label: "權重", type: "number", step: 1, min: 0, value: 0 },
      { k: "withAccount", label: "同時建立上游帳號", type: "checkbox", value: true, span: 2 },
      { k: "tier", label: "方案", type: "select", value: p.defaultTier, options: tierOpts(p), when: (v) => v.withAccount, onChange: (v, f) => f.set("monthlyUsd", feeOf(pool(f.values().poolId), v)) },
      { k: "monthlyUsd", label: "月費（USD）", type: "number", min: 0, value: feeOf(p, p.defaultTier), required: true, when: (v) => v.withAccount },
      { k: "expiresAt", label: "方案到期", type: "datetime-local", when: (v) => v.withAccount },
      { k: "resetAnchor", label: "已知重置時間", type: "datetime-local", hint: "任一週期的重置時間", when: (v) => v.withAccount },
      { k: "enable", label: "全部模型測試通過後啟用", type: "checkbox", value: true, span: 2 },
    ], async (v) => {
      const { withAccount, tier, monthlyUsd, expiresAt, resetAnchor, draft, ...rest } = v;
      const r = await act("/channels", { body: { ...rest, models: draft ? [draft] : undefined, templateId: rest.templateId || undefined, account: withAccount ? { tier, monthlyUsd, expiresAt, resetAnchor, confirmed: true } : null } });
      ctx.reload();
      const tests = [...r.tests, ...(r.kimi ? [{ model: "kimi-k3.2-flash", ...r.kimi }] : [])];
      const passed = r.tests.every((t) => t.ok);
      setTimeout(() => dialog("渠道已建立", h("div", { class: "stack" },
        banner(r.enabled ? "ok" : r.staged && passed ? "info" : "warn", r.enabled ? "模型測試通過，渠道已啟用。" : r.staged && passed ? (v.enable ? "草稿模型的專用渠道已建立，模型上線時會自動啟用。" : "草稿模型的專用渠道已建立，目前為停用狀態。") : "渠道目前為停用狀態。"),
        r.cloneId ? banner(r.kimi?.held ? "warn" : "info", r.kimi?.held ? `Kimi 分身渠道 #${r.cloneId} 保持停用。${r.kimi.held}` : `已同時建立 Kimi 分身渠道 #${r.cloneId}。`) : null,
        r.unmapped?.length ? banner("warn", `缺少成本倍率：${r.unmapped.join("、")}`) : null,
        table([{ t: "模型", f: (t) => mono(t.model) }, { t: "結果", f: (t) => (t.ok ? pill(`通過 · ${int(t.ms)} ms`, "ok") : h("span", { class: "neg" }, t.error)) }], tests))));
    }, { ok: "建立並測試", review: (v) => ({ note: [v.withAccount && !v.resetAnchor ? "未填重置時間，額度估算的可信度會偏低。" : "", ["pro", "max"].includes(v.tier) && !v.draft ? "此方案的 Kimi 分身會先保持停用。" : ""].filter(Boolean).join(" ") || undefined }), create: true });
  }

  function orderDialog() {
    const list = sources.filter((c) => !c.sourceId).sort((a, b) => b.routePriority - a.routePriority || a.id - b.id);
    if (!list.length) { toast("尚無可排序的渠道", "bad"); return; }
    let tiers = [...new Set(list.map((c) => c.routePriority))].map((p) => list.filter((c) => c.routePriority === p));
    const key = () => tiers.map((t) => t.map((c) => c.id).sort((a, b) => a - b).join()).join("|");
    const initial = key();
    // Keep each tier's current priority where the new order allows it.
    const levels = () => {
      const want = tiers.map((t) => Math.max(...t.map((c) => c.routePriority)));
      const anchor = tiers.reduce((best, t, i) => (t.length > tiers[best].length ? i : best), 0);
      const out = [...want];
      for (let i = anchor + 1; i < out.length; i++) out[i] = Math.min(want[i], out[i - 1] - 1);
      for (let i = anchor - 1; i >= 0; i--) out[i] = Math.max(want[i], out[i + 1] + 1);
      return out;
    };
    const next = () => { const l = levels(); return new Map(tiers.flatMap((t, i) => t.map((c) => [c.id, l[i]]))); };
    const box = h("div", { class: "stack" });
    const move = (c, from, to) => {
      tiers[from] = tiers[from].filter((x) => x !== c);
      if (to === "split") tiers.splice(from + 1, 0, [c]); else if (to === "top") tiers.unshift([c]); else tiers[to].push(c);
      tiers = tiers.filter((t) => t.length);
      draw();
    };
    const save = btn("檢查變更", async () => {
      const n = next();
      const rows = list.filter((c) => n.get(c.id) !== c.routePriority).map((c) => [`#${c.id} ${c.name}`, String(c.routePriority), String(n.get(c.id))]);
      if (!(await confirmBox("套用渠道優先級", h("div", { class: "stack" }, h("p", {}, "以下渠道的優先級會改變。數字越大越優先。"), diffList(rows)), { ok: "套用優先級" }))) return;
      await act("/channels/order", { body: { tiers: levels().map((priority, i) => ({ priority, ids: tiers[i].map((c) => c.id) })) } });
      dlg.close(); done("已更新渠道優先級");
    }, { tone: "primary" });
    const draw = () => {
      const n = next();
      const dirty = key() !== initial;
      save.disabled = !dirty;
      mount(box, tiers.map((t, i) => h("div", {},
        h("div", { class: "muted sm-t", style: { marginBottom: "4px" } }, `第 ${i + 1} 層 · 優先級 ${dirty ? n.get(t[0].id) : t[0].routePriority}${t.length > 1 ? " · 同層分流" : ""}`),
        h("div", { class: "list card" }, t.map((c) => h("div", { style: { flexWrap: "wrap" } }, h("span", { class: "grow", style: { minWidth: "120px" } }, c.name), h("span", { class: "sm-t", title: "剩餘額度" }, quotaText(c)), channelPill(c.state),
          i > 0 || t.length > 1 ? btn("置頂", () => move(c, i, "top"), { sm: true, aria: `${c.name} 移到最上層` }) : null,
          btn("上一層", () => move(c, i, i - 1), { sm: true, disabled: i === 0, aria: `${c.name} 移到上一層` }),
          btn("下一層", () => move(c, i, i + 1), { sm: true, disabled: i === tiers.length - 1, aria: `${c.name} 移到下一層` }),
          t.length > 1 ? btn("獨立一層", () => move(c, i, "split"), { sm: true, aria: `${c.name} 獨立一層` }) : null))))));
    };
    draw();
    const dlg = dialog("調整渠道優先級", h("div", { class: "stack" }, h("p", { class: "muted sm-t" }, "上層渠道優先接收請求，同一層的渠道共同分擔流量。Kimi 分身渠道會跟隨來源渠道。"), box), { footer: [btn("取消", () => dlg.close()), save] });
  }

  function channelDrawer(c) {
    const acc = accOf(c);
    const k = cloneOf(c);
    dialog(c.name, h("div", { class: "stack" },
      c.reason && c.state !== "active" ? banner(c.state === "auto_disabled" ? "bad" : "warn", `${c.reason}${c.statusAt ? `（${time(c.statusAt)}）` : ""}`) : null,
      h("div", { class: "row" },
        !c.sourceId && btn("編輯", () => channelForm(c), { tone: "primary", role: "operator", live: true }),
        !c.sourceId && btn("複製渠道", () => confirmRun("複製渠道", "建立一份停用狀態的副本？", () => act(`/channels/${c.id}/copy`), { done: "已複製渠道", after: () => { document.querySelector("dialog.drawer")?.close(); ctx.reload(); } }), { role: "owner", live: true }),
        !acc && !c.sourceId && btn("建立上游帳號", () => accountForm(null, { channelId: c.id, label: c.name }), { role: "owner" }),
        h("a", { class: "btn", href: `#/logs?channel=${c.id}` }, "查看日誌")),
      card("渠道資料", kv([
        ["編號", `#${c.id}`], ["狀態", channelPill(c.state)], ["上游網址", mono(c.baseUrl)], ["上游帳號", acc ? [acc.label, " · 剩 ", quotaText(c)] : "未綁定"],
        ["優先級 / 權重", `${c.routePriority} / ${c.routeWeight}`], ["自動停用", c.autoBan ? "開啟" : "關閉"], ["測試模型", c.testModel || "—"],
        ["最近測試", c.testAt ? `${ago(c.testAt)} · ${int(c.responseMs)} ms` : "—"], ["累計計費", usd(c.usedUsd + (k?.usedUsd || 0))],
        ["路由能力", `${c.abilitiesOn} / ${c.abilitiesTotal}`], c.resetAt && c.state !== "active" && ["預計恢復", time(c.resetAt)], c.remark && ["備註", c.remark],
      ])),
      card("模型", table([{ t: "渠道模型", f: (m) => mono(m) }, { t: "上游模型", f: (m) => mono(c.mapping[m] || m) },
        { t: "", act: true, f: (m) => btn("測試", async () => testResult(await act(`/channels/${c.id}/test`, { body: { model: m } })), { sm: true, role: "operator", live: true, busyLabel: "測試中" }) }], c.models, { dense: true }), { flush: true }),
      k ? card("Kimi 分身渠道", h("div", { class: "stack" },
        d.heldClones?.[c.id] && k.state !== "active" ? banner("warn", d.heldClones[c.id]) : null,
        k.reason && k.state !== "active" ? banner(k.state === "auto_disabled" ? "bad" : "warn", `${k.reason}${k.statusAt ? `（${time(k.statusAt)}）` : ""}`) : null,
        kv([["編號", `#${k.id}`], ["狀態", channelPill(k.state)], ["模型", mono(`${k.models[0]} → ${k.mapping[k.models[0]] || k.models[0]}`)], ["累計計費", usd(k.usedUsd)]]),
        h("div", { class: "row" },
          btn("測試 Kimi", async () => testResult(await act(`/channels/${k.id}/test`)), { sm: true, role: "operator", live: true, busyLabel: "測試中" }),
          btn(k.state === "active" ? "只停用 Kimi" : "啟用 Kimi", () => confirmRun(k.state === "active" ? "停用 Kimi" : "啟用 Kimi", `${k.state === "active" ? "停用" : "啟用"}「${c.name}」的 Kimi 分身渠道？DeepSeek 不受影響。`, () => act(`/channels/${k.id}/status`, { body: { enabled: k.state !== "active" } }), { danger: k.state === "active", done: "已更新 Kimi 渠道", after: () => { document.querySelector("dialog.drawer")?.close(); ctx.reload(); } }), { sm: true, role: "operator", live: true, disabled: c.state === "disabled" && k.state !== "active" }),
          h("a", { class: "btn sm", href: `#/logs?channel=${c.id}&model=kimi-k3.2-flash` }, "Kimi 日誌")))) : null,
      card("服務群組", h("div", { class: "chips" }, c.groups.map((g) => pill(g)))),
      [["渠道設定", c.setting], ["進階設定", c.settings], ["參數覆寫", c.paramOverride], ["標頭覆寫", c.headerOverride]].filter(([, v]) => v && v !== "{}").map(([l, v]) => h("details", { class: "more" }, h("summary", {}, l), h("pre", { class: "logbox" }, pretty(v)))),
      h("div", {}, btn("刪除渠道", () => confirmRun("刪除渠道", `永久刪除渠道「${c.name}」${k ? "及其 Kimi 分身渠道" : ""}？`, () => act(`/channels/${c.id}`, { method: "DELETE" }), { danger: true, done: "已刪除渠道", after: () => { document.querySelector("dialog.drawer")?.close(); ctx.reload(); } }), { tone: "danger", role: "owner", live: true })),
    ), { drawer: true });
  }

  function channelsTab() {
    const picked = new Set();
    const bulk = h("div");
    const drawBulk = () => mount(bulk, picked.size ? h("div", { class: "bulk" }, h("b", {}, `已選 ${picked.size} 個渠道`),
      [["enable", "啟用"], ["disable", "停用"], ["delete", "刪除"]].map(([action, l]) => btn(l, () => confirmRun(`批次${l}`, h("div", { class: "stack" }, h("p", {}, `${l}以下 ${picked.size} 個渠道？`), h("div", { class: "list card" }, [...picked].map((id) => { const c = chan(id); return h("div", {}, h("span", { class: "grow" }, `#${c.id} ${c.name}${c.cloneId ? "（含 Kimi 分身）" : ""}`), channelPill(c.state)); }))), () => act("/channels/batch", { body: { ids: [...picked], action } }), { danger: action !== "enable", done: `已${l}`, after: ctx.reload }), { sm: true, tone: action === "delete" ? "danger" : "", live: true }))) : null);
    const owner = can("owner");
    return card("渠道", [bulk, table([
      { t: "渠道", f: (c) => [c.name, sub(`#${c.id} · ${c.host}`)] },
      owner && { t: "選取", f: (c) => h("input", { type: "checkbox", checked: picked.has(c.id), "aria-label": `選取 ${c.name}`, onchange: (e) => { e.target.checked ? picked.add(c.id) : picked.delete(c.id); drawBulk(); } }) },
      { t: "狀態", f: (c) => [channelPill(c.state), c.state === "auto_disabled" && c.reason ? h("span", { class: "sub ellipsis", title: c.reason }, c.reason) : null] },
      { t: "剩餘額度", r: true, sort: (c) => accOf(c)?.quota?.remainingPct ?? 101, f: quotaText },
      { t: "優先級", r: true, sort: (c) => c.routePriority, f: (c) => c.routePriority },
      { t: "權重", r: true, hide: true, f: (c) => c.routeWeight },
      { t: "模型", f: (c) => h("div", { class: "chips" }, c.models.map((m) => pill(m, "", c.mapping[m] ? `上游：${c.mapping[m]}` : "")), cloneOf(c) ? pill(cloneOf(c).state === "active" ? "Kimi" : "Kimi 停用", cloneOf(c).state === "active" ? "accent" : "warn", `Kimi 分身渠道 #${c.cloneId}`) : null) },
      { t: "回應", r: true, hide: true, sort: (c) => c.responseMs, f: (c) => (c.responseMs ? `${int(c.responseMs)} ms` : "—") },
      { t: "累計計費", r: true, hide: true, sort: (c) => c.usedUsd + (cloneOf(c)?.usedUsd || 0), f: (c) => usd(c.usedUsd + (cloneOf(c)?.usedUsd || 0)) },
      { t: "", act: true, f: (c) => [
        btn("測試", async () => { testResult(await act(`/channels/${c.id}/test`)); ctx.reload(); }, { sm: true, role: "operator", live: true, busyLabel: "測試中" }),
        btn(c.state === "active" ? "停用" : "啟用", () => toggleChannel(c, ctx.reload), { sm: true, role: "operator", live: true }),
      ] },
    ], sources, { onRow: channelDrawer, emptyText: "尚無渠道" })], {
      flush: true, sub: `失敗重試 ${d.retryTimes} 次`,
      actions: [
        btn("修復路由能力", () => confirmRun("修復路由能力", "依渠道設定重建路由能力表？", () => act("/channels/fix"), { done: "已修復", after: ctx.reload }), { sm: true, role: "owner", live: true }),
        btn("調整優先級", orderDialog, { sm: true, role: "owner", live: true, disabled: !sources.some((c) => !c.sourceId) }),
        btn("新增渠道", newChannel, { sm: true, tone: "primary", role: "owner", live: true }),
      ],
    });
  }

  await tabView(ctx, [["accounts", `帳號（${d.accounts.filter((a) => !a.archived).length}）`], ["pools", `帳號池（${d.pools.length}）`], ["channels", `渠道（${sources.length}）`]],
    (t) => (t === "pools" ? poolsTab() : t === "channels" ? channelsTab() : accountsTab()));
  if (ctx.params.account) {
    const a = d.accounts.find((x) => x.id === ctx.params.account);
    ctx.setParams({ account: "" });
    if (a) accountDrawer(a);
  }
}
