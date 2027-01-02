import { act, ago, api, banner, btn, can, card, confirmBox, confirmRun, copy, dec, deep, dialog, empty, formDialog, h, int, key, kpi, kv, localList, pill, saveText, state, tabView, table, time, toLocalInput, toast, toggle, usd } from "../ui.js";
import { costGrid, customerLink, modelPill, mono, price, priceGrid, rowEditor, sub } from "./shared.js";

const CMP = { draft: ["草稿", ""], scheduled: ["排程中", "info"], starting: ["啟動中", "warn"], active: ["進行中", "ok"], ending: ["結束中", "warn"], failed: ["啟動失敗", "bad"], ended: ["已結束", ""], cancelled: ["已取消", ""], expired: ["已過期", "warn"] };
const RED = { unused: ["未使用", "ok"], used: ["已使用", ""], revoked: ["已撤銷", "bad"], expired: ["已過期", "warn"] };
const SEV = { info: ["資訊", "info"], success: ["成功", "ok"], warning: ["警告", "warn"] };
const INV = { pending: ["待轉入", "warn"], holding: ["冷卻中", "warn"], claiming: ["轉入中", "info"], clawback_needed: ["待沖回", "bad"], bound: ["已綁定", "info"], qualified: ["已達標", "ok"], rewarded: ["已發放", "ok"], granted: ["已發放", "ok"], done: ["已完成", "ok"], dead: ["已放棄", "bad"], failed: ["失敗", "bad"], rejected: ["已拒絕", "bad"], blocked: ["已封鎖", "bad"], processing: ["處理中", "info"], expired: ["已過期", ""], posted: ["已入帳", "ok"], frozen: ["已凍結", "warn"], reversed: ["已沖回", "bad"], reserved: ["預留中", "info"], inflight: ["處理中", "info"], retrying: ["重試中", "warn"], claimed: ["已轉入", "ok"], completed: ["已完成", "ok"], active: ["有效", "ok"], ambiguous: ["待確認", "warn"], pending_risk: ["風險審查中", "warn"], revoked: ["已撤回", "bad"], error: ["錯誤", "bad"] };
const promoPill = (p) => (p.status === "revoked" ? pill("已撤銷", "bad") : p.expires_at && Date.parse(p.expires_at) <= Date.now() ? pill("已過期") : (p.used_count || 0) >= p.max_uses ? pill("已用完") : pill("有效", "ok"));
const invPill = (s) => (s ? pill(...(INV[s] || [s, ""])) : pill("舊制"));
const EVENT = { "invite.qualify": "邀請達標檢查", "invite.bound": "綁定邀請", "invite.bind": "綁定邀請", "invite.reward": "發放獎勵", "invite.reward_posted": "獎勵已入帳", "invite.reward_failed": "獎勵發放失敗", "invite.tier_fired": "達成階梯獎勵", "invite.qualification_revoked": "撤回達標資格", "invite.topup": "受邀人充值" };
const FREE = { after_window: "活動期間已結束", before_window: "活動尚未開始", disabled: "已關閉", in_window: "活動期間內" };
const REWARD = { rebate_commission: "好友儲值返傭（持續）", cache_hit_free_3d: "限時快取免費（舊制）", rebate_5: "首充回饋（舊制）" };
const hk = (t) => `${String((Number(t.slice(0, 2)) + 8) % 24).padStart(2, "0")}${t.slice(2)}`;
const scale = (f, m) => ({ input: f.input * m, cache: f.cache * m, output: f.output * m });
const asPrice = (v) => v && { input: v.input_miss, cache: v.input_cache_hit, output: v.output };

export default async function (ctx) {
  const d = await api("/pricing");
  const P = d.pricing, S = d.site, inv = d.invite, prog = inv.program || {};
  const F = d.locked.face;
  const owner = can("owner");
  const save = async (path, method, body, msg) => { const r = await act(path, { method, body }); if (r?.warning) toast(`${msg}，但模型同步失敗：${r.warning}`, "bad"); else toast(msg); ctx.reload(); };
  const free = Boolean(S?.promo?.cacheHitFree);
  const CH = d.costHelper;
  const baseCost = { cashUsd: CH.flash };
  const peak0 = P?.standard?.peak?.group_ratio, off0 = P?.standard?.off_peak?.group_ratio;
  const liveModels = d.models.filter((m) => ["published", "external"].includes(m.status));
  const groupPrice = (m, ratio, win) => (m.sellUsd.flat ? scale(m.sellUsd[win], ratio / ((win === "peak" ? peak0 : off0) || 1)) : scale(m.faceUsd, ratio));
  const unlocked = (peak, off) => (peak != null && peak !== d.locked.peak) || (off != null && off !== d.locked.offPeak);
  const run = (title, text, path, method = "POST", { danger = true, body = {}, done = "已完成" } = {}) => () => confirmRun(title, text, () => act(path, { method, body }), { danger, done, after: ctx.reload });
  const capNote = (total) => (state.session.caps && total > state.session.caps.perAction ? `超過營運人員單次上限 ${deep(state.session.caps.perAction)}，需由擁有者執行。` : "");

  const priceForm = () => formDialog("調整售價倍率", [
    { k: "peak", label: "尖峰倍率", type: "number", min: 0.01, max: 2, value: P.standard.peak.group_ratio, required: true, hint: `既定值 ${d.locked.peak}` },
    { k: "offPeak", label: "離峰倍率", type: "number", min: 0.01, max: 2, value: P.standard.off_peak.group_ratio, required: true, hint: `既定值 ${d.locked.offPeak}` },
    { k: "promo", label: "優惠群組倍率", type: "number", min: 0.01, max: 2, value: P.promo?.group_ratio, required: true, span: 2 },
  ], (v) => save("/pricing", "PUT", { ...v, confirmUnlocked: unlocked(v.peak, v.offPeak) }, "售價已更新並同步"), {
    ok: "套用新售價", danger: true,
    preview: (v) => costGrid({ peak: scale(F, v.peak || 0), offPeak: scale(F, v.offPeak || 0) }, baseCost, { free, extra: [["優惠群組", scale(F, v.promo || 0), { free }]] }),
    review: (v, rows) => {
      if (!rows.length) throw new Error("沒有任何變更");
      const changedRows = [["尖峰", peak0, v.peak], ["離峰", off0, v.offPeak], ["優惠群組", P.promo?.group_ratio, v.promo]].filter(([, a, b]) => a !== b);
      const notes = ["這會立即改變客戶的計費。"];
      if (unlocked(v.peak, v.offPeak)) notes.push(`倍率偏離既定的尖峰 ${d.locked.peak}／離峰 ${d.locked.offPeak}。`);
      if (v.peak !== peak0 && liveModels.some((m) => m.sellUsd.followsPeak)) notes.push("Kimi 的全天售價會跟隨新的尖峰價。");
      if (liveModels.some((m) => m.sellUsd.flat && !m.sellUsd.followsPeak)) notes.push("其他全天同價的模型會維持原有售價。");
      if (v.peak !== peak0 || v.offPeak !== off0) notes.push("如需更新公開價格文案，請在「鎖定的計費基礎」中編輯。");
      return { note: notes.join(""), extra: priceGrid([...changedRows.map(([l, , b]) => [`新${l}售價`, scale(F, b), { free }]), ...changedRows.map(([l, , b]) => [`${l}毛利率`, scale(F, b), { unit: "margin", cost: CH.flash, free }])]) };
    },
  });
  const headlineForm = () => {
    const hl = P.headline || {};
    formDialog("公開價格文案", [
      { k: "zh-Hant", label: "繁體中文", value: hl["zh-Hant"], required: true, span: 2 },
      { k: "zh-Hans", label: "簡體中文", value: hl["zh-Hans"], required: true, span: 2 },
      { k: "en", label: "英文", value: hl.en, required: true, span: 2 },
    ], (v) => save("/pricing", "PUT", { headline: v }, "公開文案已更新"), { review: true });
  };

  const groupForm = (g = {}) => formDialog(g.name ? `調整 ${g.name} 倍率` : "新增群組", [
    !g.name && { k: "name", label: "群組名稱", required: true, hint: "小寫英數、底線或連字號" },
    { k: "ratio", label: "群組倍率", type: "number", min: 0.01, max: 5, value: g.ratio ?? 0.5, required: true, span: g.name ? 2 : 1 },
    !g.name && { k: "attach", label: "同時開放給現有渠道", type: "checkbox", value: true, span: 2 },
  ], (v) => save(`/groups/${encodeURIComponent(g.name || v.name)}`, "PUT", { ratio: v.ratio, attach: v.attach }, "群組倍率已更新"), {
    ok: g.name ? "套用倍率" : "建立群組",
    preview: (v) => priceGrid([["DeepSeek 售價", scale(F, v.ratio || 0), { free }], ...liveModels.flatMap((m) => (m.sellUsd.flat
      ? [[`${m.label} 尖峰`, groupPrice(m, v.ratio || 0, "peak"), { free: m.cacheFreeNow }], [`${m.label} 離峰`, groupPrice(m, v.ratio || 0, "offPeak"), { free: m.cacheFreeNow }]]
      : [[m.label, groupPrice(m, v.ratio || 0, "peak"), { free: m.cacheFreeNow }]]))]),
    review: () => ({ note: `${g.name ? `會影響此群組的 ${g.users} 位客戶。` : "新群組建立後即可指派給客戶。"}${liveModels.some((m) => m.sellUsd.flat) ? "固定倍率群組使用全天同價模型時，離峰售價會高於尖峰。" : ""}` }),
    create: !g.name,
  });

  const annForm = () => {
    const a = S?.announcement || {};
    formDialog("編輯公告", [
      { k: "enabled", label: "顯示公告", type: "checkbox", value: a.enabled ?? true },
      { k: "severity", label: "樣式", type: "select", value: a.severity || "info", options: Object.entries(SEV).map(([k, [l]]) => [k, l]) },
      { k: "text_zh", label: "中文內容", type: "textarea", value: a.text_zh, span: 2 },
      { k: "text_en", label: "英文內容", type: "textarea", value: a.text_en, span: 2 },
      { k: "link", label: "連結", value: a.link, span: 2, placeholder: "https:// 或 /console/" },
    ], (v) => save("/site", "PUT", { announcement: v }, "公告已更新"), {
      wide: true, review: true, ok: "發布公告",
      preview: (v) => (v.enabled ? banner(SEV[v.severity]?.[1] || "info", h("div", {}, v.text_zh || "（中文內容）"), v.text_en ? h("div", { class: "sm-t" }, v.text_en) : null) : h("span", { class: "muted" }, "公告將隱藏")),
    });
  };

  const cmpForm = (c = {}) => {
    const e = c.effects || {};
    const now = Date.now();
    const lock = owner ? false : "只有擁有者可以調整售價或贈送";
    formDialog(c.id ? "編輯活動" : "新增活動", [
      { k: "name", label: "活動名稱", value: c.name, required: true, span: 2, section: "基本資料" },
      { k: "startsAt", label: "開始（UTC+8）", type: "datetime-local", value: toLocalInput(c.startsAt || new Date(now + 3600e3).toISOString()), required: true, section: "基本資料" },
      { k: "endsAt", label: "結束（UTC+8）", type: "datetime-local", value: toLocalInput(c.endsAt || new Date(now + 3 * 864e5).toISOString()), required: true, section: "基本資料" },
      { k: "peakRatio", label: "尖峰倍率", type: "number", min: 0.01, max: 2, value: e.peakRatio, placeholder: "不變", disabled: lock, section: "售價與贈送" },
      { k: "offPeakRatio", label: "離峰倍率", type: "number", min: 0.01, max: 2, value: e.offPeakRatio, placeholder: "不變", disabled: lock, section: "售價與贈送" },
      { k: "promoRatio", label: "優惠群組倍率", type: "number", min: 0.01, max: 2, value: e.promoRatio, placeholder: "不變", disabled: lock, section: "售價與贈送" },
      { k: "welcomeDeep", label: "新客戶贈送（Deep）", type: "number", min: 0.1, max: 100, value: e.welcomeDeep, placeholder: "不變", disabled: lock, section: "售價與贈送" },
      { k: "cacheHitFree", label: "快取命中免費", type: "select", value: e.cacheHitFree == null ? "" : String(e.cacheHitFree), options: [["", "不變"], ["true", "開啟"], ["false", "關閉"]], span: 2, disabled: lock, section: "售價與贈送" },
      { k: "showBadge", label: "在網站顯示活動徽章", type: "checkbox", value: e.showBadge ?? Boolean(e.badge), section: "網站顯示" },
      { k: "badge", label: "徽章文字", value: e.badge, placeholder: "預設使用活動名稱", when: (v) => v.showBadge, section: "網站顯示" },
      { k: "announcementZh", label: "活動公告（中文）", type: "textarea", value: e.announcementZh, span: 2, section: "網站顯示" },
      { k: "announcementEn", label: "活動公告（英文）", type: "textarea", value: e.announcementEn, span: 2, section: "網站顯示" },
      { k: "notes", label: "內部備註", value: c.notes, span: 2, section: "其他" },
    ], (v) => save(c.id ? `/campaigns/${c.id}` : "/campaigns", c.id ? "PUT" : "POST", {
      name: v.name, startsAt: v.startsAt, endsAt: v.endsAt, notes: v.notes,
      effects: { peakRatio: v.peakRatio ?? null, offPeakRatio: v.offPeakRatio ?? null, promoRatio: v.promoRatio ?? null, welcomeDeep: v.welcomeDeep ?? null, cacheHitFree: v.cacheHitFree ? v.cacheHitFree === "true" : null, showBadge: v.showBadge, badge: v.badge || "", announcementZh: v.announcementZh, announcementEn: v.announcementEn },
    }, c.status === "scheduled" ? "已儲存為草稿，請重新排程" : "已儲存為草稿"), { wide: true, ok: "儲存草稿",
    preview: (v) => (v.peakRatio == null && v.offPeakRatio == null && v.promoRatio == null && !v.cacheHitFree ? null : costGrid({ peak: scale(F, v.peakRatio ?? peak0), offPeak: scale(F, v.offPeakRatio ?? off0) }, baseCost, { free: v.cacheHitFree ? v.cacheHitFree === "true" : free, extra: [v.promoRatio != null && ["優惠群組", scale(F, v.promoRatio)]] })), intro: c.status === "scheduled" ? banner("warn", "儲存後活動會改回草稿，需要重新排程才會生效。") : h("p", { class: "muted" }, "活動先儲存為草稿。排程後會在開始時自動套用，結束時恢復原有設定。") });
  };
  const effects = (e) => [e.peakRatio != null && `尖峰 ×${e.peakRatio}`, e.offPeakRatio != null && `離峰 ×${e.offPeakRatio}`, e.promoRatio != null && `優惠群組 ×${e.promoRatio}`, e.welcomeDeep != null && `新客戶贈送 ${e.welcomeDeep} Deep`, e.cacheHitFree != null && `快取免費${e.cacheHitFree ? "開啟" : "關閉"}`, (e.announcementZh || e.announcementEn) && "公告", e.showBadge && "徽章"].filter(Boolean).join(" · ") || "沒有設定效果";
  const cmpSummary = (c, lead, now) => h("div", { class: "stack" }, h("p", {}, lead), kv([["期間", `${now ? "現在" : time(c.startsAt)} 至 ${time(c.endsAt)} UTC+8`], ["效果", effects(c.effects)]]));

  const promoForm = () => formDialog("新增優惠碼", [
    { k: "code", label: "優惠碼", required: true, hint: "會自動轉為大寫" }, { k: "name", label: "名稱" },
    { k: "deep", label: "每次 Deep", type: "number", min: 0.01, required: true, value: 5 }, { k: "maxUses", label: "使用次數上限", type: "number", min: 1, step: 1, required: true, value: 10 },
    d.promoExpiry && { k: "expiresAt", label: "到期（UTC+8）", type: "datetime-local", hint: "留空為永久有效", span: 2 },
    { k: "note", label: "備註", span: 2 },
  ], (v, idempotencyKey) => save("/promos", "POST", { ...v, code: v.code.trim().toUpperCase(), idempotencyKey }, "優惠碼已建立"), {
    ok: "建立優惠碼",
    preview: (v) => `最多發出 ${deep((v.deep || 0) * (v.maxUses || 0))}（約 ${usd(((v.deep || 0) * (v.maxUses || 0)) / 10)}）`,
    review: (v) => {
      const code = v.code.trim().toUpperCase();
      if (code.length < 2 || code.length > 64) throw new Error("優惠碼需為 2 到 64 個字元");
      if (v.expiresAt && Date.parse(v.expiresAt) <= Date.now()) throw new Error("到期時間必須晚於現在");
      return { summary: [["優惠碼", code], ["名稱", v.name || "—"], ["每次 Deep", deep(v.deep)], ["使用次數上限", int(v.maxUses)], ["到期", v.expiresAt ? `${time(v.expiresAt)} UTC+8` : "永久有效"], v.note && ["備註", v.note]], note: `最多發出 ${deep(v.deep * v.maxUses)}。${capNote(v.deep * v.maxUses)}` };
    },
  });

  const redForm = () => formDialog("產生兌換碼", [
    { k: "name", label: "名稱", required: true, value: "cd" }, { k: "deep", label: "每張 Deep", type: "number", min: 0.01, required: true, value: 10 },
    { k: "count", label: "數量", type: "number", step: 1, min: 1, max: 100, value: 1, required: true }, { k: "expiresAt", label: "到期（UTC+8）", type: "datetime-local", hint: "留空為永久有效" },
  ], async (v, idempotencyKey) => {
    const r = await act("/redemptions", { body: { ...v, idempotencyKey } });
    ctx.reload();
    if (r.replayed) { dialog("兌換碼已產生", h("p", {}, "這批兌換碼先前已產生，請在兌換碼列表查看。")); return; }
    const text = r.codes.join("\n");
    dialog("已產生兌換碼", h("pre", { class: "logbox" }, text), { footer: [btn("下載", () => saveText(`redeem-${v.name}.txt`, text)), btn("複製全部", () => copy(text), { tone: "primary" })] });
  }, {
    ok: "產生兌換碼",
    preview: (v) => `共發出 ${deep((v.deep || 0) * (v.count || 0))}（約 ${usd(((v.deep || 0) * (v.count || 0)) / 10)}）`,
    review: (v) => ({ summary: [["名稱", v.name], ["每張 Deep", deep(v.deep)], ["數量", int(v.count)], ["到期", v.expiresAt ? `${time(v.expiresAt)} UTC+8` : "永久有效"]], note: `共發出 ${deep(v.deep * v.count)}。${capNote(v.deep * v.count)}` }),
  });

  const signupForm = (s = {}) => formDialog(s.code ? "編輯註冊邀請碼" : "新增註冊邀請碼", [
    { k: "code", label: "邀請碼", value: s.code, required: true, disabled: s.code ? "邀請碼不能更改" : false }, { k: "deep", label: "註冊贈送（Deep）", type: "number", min: 0.01, max: 1000, value: s.deep ?? 5, required: true },
    { k: "note", label: "備註", value: s.note, span: 2 },
  ], (v, idempotencyKey) => save("/signup-invites", "POST", { ...v, code: s.code || v.code, idempotencyKey }, "邀請碼已儲存"), { create: !s.code, review: (v) => ({ note: `每位使用此邀請碼註冊的新客戶都會獲得 ${deep(v.deep)}，使用次數不限。` }) });

  const progForm = () => formDialog("邀請獎勵設定", [
    { k: "rewardsEnabled", label: "啟用邀請獎勵", type: "checkbox", value: prog.rewardsEnabled, section: "開關" },
    { k: "inviteLadderUiEnabled", label: "顯示邀請介面", type: "checkbox", value: prog.inviteLadderUiEnabled, section: "開關" },
    { k: "activeType", label: "獎勵模式", type: "select", value: prog.activeType || "rebate_commission", options: Object.entries(REWARD), span: 2, section: "開關" },
    { k: "rebatePercent", label: "返傭比例（%）", type: "number", min: 0, max: 50, step: "0.1", value: prog.rebatePercent ?? 5, section: "儲值返傭" },
    { k: "rebateMinClaimDeep", label: "最低轉入（Deep）", type: "number", min: 0.01, max: 1000, step: "0.01", value: prog.rebateMinClaimDeep ?? 0.01, section: "儲值返傭" },
    { k: "rebateHoldHours", label: "結算冷卻期（小時，0=即時）", type: "number", min: 0, max: 720, step: "1", value: prog.rebateHoldHours ?? 0, section: "儲值返傭" },
    { k: "rebateCapPerInviteeDeep", label: "單一受邀人上限（Deep，0=不限）", type: "number", min: 0, max: 100000, step: "1", value: prog.rebateCapPerInviteeDeep ?? 0, section: "儲值返傭" },
    { k: "rebateDurationDays", label: "返傭有效天數（0=永久）", type: "number", min: 0, max: 3650, step: "1", value: prog.rebateDurationDays ?? 0, section: "儲值返傭" },
    { k: "rebateInviteeBonusDeep", label: "受邀人首充獎勵（Deep，0=不送）", type: "number", min: 0, max: 1000, step: "1", value: prog.rebateInviteeBonusDeep ?? 0, section: "儲值返傭" },
    { k: "rebateIncludePasses", label: "通行證／日卡購買亦計入返傭", type: "checkbox", value: prog.rebateIncludePasses !== false, span: 2, section: "儲值返傭" },
    { k: "grayscalePercent", label: "開放比例（%）", type: "number", min: 0, max: 100, value: prog.grayscalePercent ?? 100, section: "儲值返傭" },
    { k: "organicFirstTopupBonusEnabled", label: "啟用自然流量首充獎勵", type: "checkbox", value: prog.organicFirstTopupBonusEnabled, span: 2, section: "舊制保留參數" },
    { k: "perFriendInviterDeep", label: "邀請人獎勵（Deep）", type: "number", min: 1, value: prog.perFriendInviterDeep, section: "舊制保留參數" },
    { k: "perFriendInviteeDeep", label: "受邀人獎勵（Deep）", type: "number", min: 1, value: prog.perFriendInviteeDeep, section: "舊制保留參數" },
    { k: "firstTopupBonusDeep", label: "首充獎勵（Deep）", type: "number", min: 1, value: prog.firstTopupBonusDeep, section: "舊制保留參數" },
    { k: "dailySuccessCapPerInviter", label: "每日成功上限", type: "number", min: 1, step: 1, value: prog.dailySuccessCapPerInviter, section: "舊制保留參數" },
    ...["3", "5", "10"].map((k) => ({ k: `t${k}`, label: `${k} 位好友獎勵（Deep）`, type: "number", min: 1, value: prog.tiers?.[k], section: "舊制保留參數" })),
    { k: "activeWindowDays", label: "生效天數", type: "number", min: 1, step: 1, value: prog.activeWindowDays, section: "舊制保留參數" },
    { k: "unusedExpiresDays", label: "未使用到期天數", type: "number", min: 1, step: 1, value: prog.unusedExpiresDays, section: "舊制保留參數" },
  ], ({ t3, t5, t10, ...v }) => save("/invite-program", "PUT", { ...v, tiers: { 3: t3, 5: t5, 10: t10 } }, "邀請設定已更新"), { wide: true, review: true, ok: "套用設定" });

  const H = d.holidays;
  const holidayForm = (year) => {
    const y = year || H.gap || Math.max(2026, ...(H.covered_years || [])) + 1;
    const cur = H.extra[y] || {};
    const ed = rowEditor([{ k: "from", l: "開始", type: "date" }, { k: "to", l: "結束", type: "date" }], (cur.holiday_ranges || [["", ""]]).map(([from, to]) => ({ from, to })), { add: "新增假期" });
    formDialog(`${y} 年中國內地假日`, [
      { k: "year", label: "年份", type: "number", min: 2027, max: 2100, step: 1, value: y, required: true, disabled: year ? "編輯現有年份" : false },
      { k: "source", label: "資料來源", value: cur.source || "" },
      { k: "makeup", label: "調休上班日", type: "textarea", value: (cur.makeup_workdays || []).join("\n"), span: 2, hint: "每行一個日期，例如 2027-02-07" },
    ], (v) => save("/holidays", "PUT", { year: year || v.year, source: v.source, ranges: ed.value().map((r) => [r.from, r.to || r.from]), makeup: v.makeup.split(/[\s,，]+/).filter(Boolean) }, "假日已儲存"), {
      wide: true, extra: () => h("div", { class: "field" }, h("span", {}, "假期區間"), ed.el),
      review: (v) => ({ summary: [["年份", String(year || v.year)], ["資料來源", v.source || "—"], ...ed.value().map((r, i) => [`假期 ${i + 1}`, !r.to || r.to === r.from ? r.from : `${r.from} 至 ${r.to}`]), ["調休上班日", v.makeup.split(/[\s,，]+/).filter(Boolean).join("、") || "無"]], note: "假期全天按離峰計價，調休上班日按平日計價。" }),
    });
  };

  const views = {
    price: () => {
      if (!P?.standard?.peak) return banner("bad", "讀不到售價設定");
      const peak = P.standard.peak.group_ratio, off = P.standard.off_peak?.group_ratio;
      const running = d.campaigns.find((c) => ["active", "starting", "ending"].includes(c.status));
      const flatModels = liveModels.filter((m) => m.sellUsd.flat);
      return [
        h("div", { class: "grid g4" },
          kpi("目前時段", P.active_window === "peak" ? "尖峰" : "離峰", `生效倍率 ×${P.standard.group_ratio}`),
          kpi("尖峰倍率", `×${peak}`, peak !== d.locked.peak ? `偏離既定值 ${d.locked.peak}` : "既定值", peak !== d.locked.peak ? "warnc" : ""),
          kpi("離峰倍率", `×${off}`, off !== d.locked.offPeak ? `偏離既定值 ${d.locked.offPeak}` : "既定值", off !== d.locked.offPeak ? "warnc" : ""),
          kpi("同步狀態", P.billing_hook?.last_error ? "失敗" : "正常", P.billing_hook?.last_error || `上次同步 ${ago(P.billing_hook?.last_sync)}`, P.billing_hook?.last_error ? "neg" : "pos")),
        running ? banner("info", `進行中的活動：${running.name}（${effects(running.effects)}），${time(running.endsAt)} UTC+8 結束。 `, h("a", { href: "#/pricing?tab=campaigns" }, "查看活動")) : P.active_campaign ? banner("info", `進行中的活動：${P.active_campaign.name}`) : null,
        h("div", { class: "grid g2" },
          card("DeepSeek V4.1 Flash", h("div", { class: "stack" },
            h("div", { class: "row" }, modelPill("published"), free ? pill("快取免費中", "ok") : null, pill(`成本 ${CH.flash.multiplier}×`)),
            costGrid({ peak: asPrice(P.standard.peak), offPeak: asPrice(P.standard.off_peak) || scale(F, off) }, baseCost, { free, extra: [P.promo && [`優惠群組 ×${P.promo.group_ratio}`, asPrice(P.promo), { free }], CH.eco.upstream !== CH.flash.upstream && ["Eco 現金成本", CH.eco]] }),
            h("details", { class: "more" }, h("summary", {}, `牌價與上游點數（每點 ${usd(CH.unitUsd, 3)}${CH.accounts ? `，依 ${CH.accounts} 個帳號計算` : ""}）`), priceGrid([["官方牌價", asPrice(P.official_peak) || F], ["上游點數", scale(F, CH.flash.multiplier), { unit: "credits" }]]))), { sub: P.model, actions: [btn("立即同步", run("同步價格至 New API", "將目前的定價設定重新寫入 New API。", "/pricing/sync", "POST", { danger: false, done: "已同步至 New API" }), { sm: true, role: "operator", live: true }), btn("調整倍率", priceForm, { sm: true, tone: "primary", role: "owner", live: true })] }),
          d.models.map((m) => card(m.label, h("div", { class: "stack" },
            h("div", { class: "row" }, modelPill(m.status), m.sellUsd.followsPeak ? pill("全天同 DeepSeek 尖峰價", "accent") : m.sellUsd.flat ? pill("全天同價", "accent") : pill("跟隨尖峰與離峰倍率"), m.cacheFreeNow ? pill("快取免費中", "ok") : null, pill(`成本 ${m.cost.plan}×`)),
            costGrid(m.sellUsd, m.cost, { free: m.cacheFreeNow }),
            h("details", { class: "more" }, h("summary", {}, `牌價與上游點數（每點 ${usd(m.cost.unitUsd, 3)}）`), priceGrid([["官方牌價", m.faceUsd], ["上游點數", scale(m.faceUsd, m.cost.plan), { unit: "credits" }]])),
            m.live ? h("span", { class: "faint sm-t" }, `線上倍率：模型 ${m.live.modelRatio ?? "—"} · 輸出 ${m.live.completionRatio ?? "—"} · 快取 ${m.live.cacheRatio ?? "—"}`) : null),
          { sub: m.name, actions: m.sellUsd.followsPeak ? btn("調整尖峰倍率", priceForm, { sm: true, role: "owner", live: true }) : h("a", { class: "btn sm", href: "#/models" }, "前往模型") }))),
        h("div", { class: "grid g2" },
          card("鎖定的計費基礎", kv([
            [key("模型倍率", "model_ratio"), d.locked.modelRatio], [key("輸出倍率", "completion_ratio"), d.locked.completionRatio], [key("快取倍率（一般）", "cache_ratio"), d.locked.cacheRatio],
            ["快取倍率（目前）", d.ratios[0]?.cacheRatio ?? "—"], ["公開文案", P.headline?.["zh-Hant"] || "—"],
          ]), { sub: "DeepSeek 售價只透過群組倍率調整", actions: btn("編輯文案", headlineForm, { sm: true, role: "owner", live: true }) }),
          card("尖峰時段", kv([
            ...(P.schedule?.peak_windows_utc || []).map((w) => [w.days === "Mon-Fri" ? "週一至週五" : w.days, `${hk(w.start)}–${hk(w.end)} UTC+8`]),
            ["全日離峰", "週末及中國內地公眾假期"],
          ]), { actions: h("a", { class: "btn sm", href: "#/pricing?tab=holidays" }, "假日") })),
        card("群組倍率", table([
          { t: "群組", f: (g) => g.name }, { t: "倍率", r: true, f: (g) => g.ratio }, { t: "DeepSeek 輸入", r: true, hide: true, f: (g) => price(F.input * g.ratio) },
          ...flatModels.map((m) => ({ t: `${m.label} 輸入`, r: true, hide: true, f: (g) => (g.managed && g.name !== "promo" ? price(g.name === "default" || g.name === "standard" ? m.sellUsd.peak.input : (m.sellUsd.peak.input * g.ratio) / (P.standard.group_ratio || 1)) : [`尖峰 ${price(groupPrice(m, g.ratio, "peak").input)}`, sub(`離峰 ${price(groupPrice(m, g.ratio, "offPeak").input)}`)]) })),
          { t: "客戶數", r: true, f: (g) => g.users }, { t: "渠道", f: (g) => (g.served ? pill("已開放", "ok") : pill("未開放", "warn")) },
          { t: "", act: true, f: (g) => (g.managed ? pill(g.tier ? "由會員等級管理" : "由售價設定管理") : [!g.served ? btn("開放渠道", run("開放渠道", `讓 ${g.name} 群組可以使用現有渠道？`, `/groups/${encodeURIComponent(g.name)}/attach`, "POST", { danger: false }), { sm: true, role: "owner", live: true }) : null, btn("調整", () => groupForm(g), { sm: true, role: "owner", live: true })]) },
        ], d.groups), { flush: true, actions: btn("新增群組", () => groupForm(), { sm: true, role: "owner", live: true }) }),
        card("充值方案", table([
          { t: "方案", f: (p) => deep(p.deep) }, { t: "面值", r: true, f: (p) => usd(p.deep / 10) },
          { t: "OPCPay", r: true, f: (p) => (p.cny == null ? "—" : `CNY ${Number(p.cny).toFixed(2)}`) }, { t: "Stripe", r: true, f: (p) => (p.stripeHkd == null ? "—" : `HKD ${Number(p.stripeHkd).toFixed(2)}`) },
        ], d.packs, { emptyText: "沒有充值方案", dense: true }), { flush: true, sub: "1 Deep = 0.1 USD。充值方案由付款服務設定，此處僅供檢視。" }),
      ];
    },
    site: () => !S ? banner("bad", "讀不到網站設定") : [
      h("div", { class: "grid g2" },
        card("快取命中優惠", h("div", { class: "stack" },
          h("div", { class: "row between" }, h("div", {}, h("b", {}, "快取命中完全免費"), h("div", { class: "muted sm-t" }, `開啟時快取倍率為 0，關閉時為 ${d.locked.cacheRatio}`)),
            toggle(S.promo?.cacheHitFree, async (v, el) => {
              el.checked = !v;
              if (!(await confirmBox(v ? "開啟快取免費" : "關閉快取免費", v ? "開啟後所有客戶的快取命中都不再計費。" : "關閉後快取命中會恢復收費。", { ok: v ? "開啟" : "關閉", danger: !v }))) return;
              try { await save("/site", "PUT", { cacheHitFree: v }, "快取優惠已更新"); } catch (e) { if (e.code !== "cancelled") toast(e.message, "bad"); }
            }, { disabled: !state.session.writes || !owner, label: "快取命中免費" })),
          kv([["適用模型", ["DeepSeek V4.1 Flash", ...d.models.filter((m) => m.cacheFree && (m.sellUsd.followsPeak || m.status === "published")).map((m) => m.label)].join("、")], ["優惠標籤", S.promo?.label || "—"], ["英文標籤", S.promo?.label_en || "—"], ["目前快取倍率", d.ratios[0]?.cacheRatio ?? "—"], ["上次同步", time(S.billing_hook?.last_sync)]])),
        { actions: btn("編輯標籤", () => formDialog("優惠標籤", [{ k: "promoLabel", label: "中文標籤", value: S.promo?.label, span: 2 }, { k: "promoLabelEn", label: "英文標籤", value: S.promo?.label_en, span: 2 }], (v) => save("/site", "PUT", v, "標籤已更新"), { review: true }), { sm: true, role: "operator", live: true }) }),
        card("新客戶贈送", h("div", {}, h("div", { style: { fontSize: "24px", fontWeight: 650 } }, deep(S.welcome_deep)), h("div", { class: "muted" }, "新客戶註冊時贈送")),
          { actions: btn("修改", () => formDialog("修改新客戶贈送", [{ k: "welcomeDeep", label: "Deep", type: "number", min: 0.1, max: 100, value: S.welcome_deep, required: true, span: 2 }], (v) => save("/site", "PUT", v, "新客戶贈送已更新"), { ok: "套用", review: () => ({ note: "之後註冊的新客戶會獲得新的贈送金額。" }) }), { sm: true, role: "owner", live: true }) })),
      card("網站公告", h("div", { class: "stack" },
        h("div", { class: "row" }, pill(S.announcement?.enabled ? "顯示中" : "已隱藏", S.announcement?.enabled ? "ok" : ""), pill(...(SEV[S.announcement?.severity] || SEV.info))),
        h("p", {}, S.announcement?.text_zh || "—"), h("p", { class: "muted" }, S.announcement?.text_en || "—"),
        S.announcement?.link ? mono(S.announcement.link) : null), { actions: btn("編輯公告", annForm, { sm: true, tone: "primary", role: "operator", live: true }) }),
    ],
    campaigns: () => [
      card("活動", table([
        { t: "活動", f: (c) => [h("b", {}, c.name), sub(effects(c.effects)), c.error ? h("span", { class: "sub neg" }, c.error) : null, c.kept?.length ? sub("保留了活動期間手動修改的設定") : null] },
        { t: "期間（UTC+8）", f: (c) => [time(c.startedAt || c.startsAt), sub(`至 ${time(c.endedAt || c.endsAt)}`)] },
        { t: "狀態", f: (c) => pill(...(CMP[c.status] || [c.status, ""])) },
        { t: "", act: true, f: (c) => {
          const role = ["peakRatio", "offPeakRatio", "promoRatio", "cacheHitFree", "welcomeDeep"].some((k) => c.effects[k] != null) ? "owner" : "operator";
          const b = (l, f, o = {}) => btn(l, f, { sm: true, role, ...o });
          const s = c.status;
          return [
            ["draft", "scheduled", "failed"].includes(s) && b("編輯", () => cmpForm(c)),
            ["draft", "failed"].includes(s) && b("排程", run("排程活動", cmpSummary(c, `排程「${c.name}」？開始時間到時會自動套用。`), `/campaigns/${c.id}/schedule`, "POST", { danger: false, body: { on: true }, done: "活動已排程" }), { tone: "primary" }),
            s === "scheduled" && b("取消排程", () => save(`/campaigns/${c.id}/schedule`, "POST", { on: false }, "已改回草稿")),
            ["draft", "scheduled"].includes(s) && b("立即開始", run("開始活動", cmpSummary(c, `立即套用「${c.name}」？`, true), `/campaigns/${c.id}/start`, "POST", { danger: false, done: "活動已開始" }), { live: true }),
            ["active", "starting", "ending"].includes(s) && b(s === "active" ? "結束並恢復" : "重試結束", run("結束活動", `結束「${c.name}」並恢復原有設定？`, `/campaigns/${c.id}/end`, "POST", { done: "活動已結束" }), { tone: "danger", live: true }),
            !["active", "starting", "ending"].includes(s) && b("刪除", run("刪除活動", `刪除「${c.name}」？`, `/campaigns/${c.id}`, "DELETE", { done: "已刪除" }), { tone: "danger" }),
          ];
        } },
      ], d.campaigns, { emptyText: "尚未建立活動", emptyAction: btn("新增活動", () => cmpForm(), { sm: true, role: "operator" }) }), { flush: true, sub: "同一時間只會有一個進行中的活動", actions: btn("新增活動", () => cmpForm(), { sm: true, tone: "primary", role: "operator" }) }),
      d.freeApi ? card("免費 API 活動", kv([["狀態", pill(d.freeApi.active ? "進行中" : "未進行", d.freeApi.active ? "ok" : "")], ["期間", `${time(d.freeApi.startsAt)} → ${time(d.freeApi.endsAt)}`], ["說明", FREE[d.freeApi.reason] || d.freeApi.reason || "—"]]), { sub: "既有的免費 API 設定，僅供檢視" }) : null,
    ],
    codes: () => [
      card("優惠碼", localList(d.promos, (rows) => table([
        { t: "優惠碼", f: (p) => [h("b", { class: "mono" }, p.code), sub(p.name)] },
        { t: "Deep", r: true, f: (p) => dec(p.deep) }, { t: "使用", r: true, f: (p) => `${p.used_count || 0} / ${p.max_uses}` },
        { t: "狀態", f: promoPill },
        { t: "到期", hide: true, f: (p) => (p.expires_at ? time(p.expires_at) : "永久") },
        { t: "備註", hide: true, f: (p) => h("span", { class: "ellipsis", title: p.note }, p.note || "—") },
        { t: "", act: true, f: (p) => (p.status === "revoked" ? null : [btn("複製", () => copy(p.code), { sm: true, role: "operator" }), btn("撤銷", run("撤銷優惠碼", `撤銷優惠碼 ${p.code}？之後客戶將無法再使用。`, `/promos/${encodeURIComponent(p.code)}/revoke`, "POST", { done: "已撤銷" }), { sm: true, tone: "danger", role: "operator", live: true })]) },
      ], rows, { emptyText: "沒有優惠碼", onRow: (p) => dialog(`優惠碼 ${p.code}`, h("div", { class: "stack" },
        card("資料", kv([["狀態", promoPill(p)], ["名稱", p.name || "—"], ["每次 Deep", deep(p.deep)], ["使用", `${p.used_count || 0} / ${p.max_uses}`], ["建立", time(p.created_at)], ["到期", p.expires_at ? time(p.expires_at) : "永久"], p.revoked_at && ["撤銷", time(p.revoked_at)], p.note && ["備註", p.note]])),
        card("使用客戶", table([{ t: "客戶", f: (u) => customerLink(u.userId, u.username) }, { t: "時間", f: (u) => time(u.at) }], p.users || [], { emptyText: "尚無使用紀錄", dense: true }), { flush: true })), { drawer: true }) }), { match: (p) => `${p.code} ${p.name} ${p.note}`, placeholder: "搜尋優惠碼" }), { flush: true, sub: "多人共用，每個帳號限用一次", actions: btn("新增優惠碼", promoForm, { sm: true, tone: "primary", role: "operator", live: true }) }),
      card("兌換碼", localList(d.redemptions, (rows) => table([
        { t: "兌換碼", f: (r) => [h("span", { class: "mono" }, r.code), sub(r.name)] },
        { t: "Deep", r: true, f: (r) => dec(r.deep) }, { t: "狀態", f: (r) => pill(...RED[r.status]) },
        { t: "使用者", f: (r) => customerLink(r.usedBy, r.usedByName) }, { t: "到期", hide: true, f: (r) => (r.expiresAt ? time(r.expiresAt) : "永久") },
        { t: "", act: true, f: (r) => (r.status === "unused" ? [btn("複製", () => copy(r.code), { sm: true, role: "operator" }), btn("撤銷", run("撤銷兌換碼", `撤銷「${r.name}」的 ${deep(r.deep)} 兌換碼（尾號 ${String(r.code).slice(-6)}）？`, `/redemptions/${r.id}/revoke`, "POST", { done: "已撤銷" }), { sm: true, tone: "danger", role: "operator", live: true })] : null) },
      ], rows, { emptyText: "沒有兌換碼" }), { match: (r) => `${r.code} ${r.name} ${r.usedByName}`, placeholder: "搜尋兌換碼、名稱或使用者" }), { flush: true, sub: "一次性兌換碼", actions: btn("產生兌換碼", redForm, { sm: true, tone: "primary", role: "operator", live: true }) }),
    ],
    invites: () => {
      const comm = inv.commissions || { totals: {}, commissions: [], claims: [] };
      const ct = comm.totals || {};
      return [
        h("div", { class: "grid g4" },
          kpi("待轉入返傭", `${dec(ct.pending_deep ?? 0, 2)} Deep`),
          kpi("累計已轉入", `${dec(ct.claimed_deep ?? 0, 2)} Deep`),
          kpi("已綁定關係", int((inv.relations || []).length + (inv.legacy || []).length)),
          kpi("待沖回 / 異常", `${dec(ct.clawback_needed_deep ?? 0, 2)} Deep`, undefined, (ct.clawback_needed_deep || 0) > 0 ? "warnc" : "")),
        card("邀請獎勵計劃", inv.program ? kv([
          ["狀態", pill(prog.rewardsEnabled ? "開啟" : "關閉", prog.rewardsEnabled ? "ok" : "")],
          ["模式", REWARD[prog.activeType] || prog.activeType || "—"],
          ["返傭比例", `${prog.rebatePercent ?? 5}%（含日卡：${prog.rebateIncludePasses === false ? "否" : "是"}）`],
          ["轉入門檻 / 冷卻", `${prog.rebateMinClaimDeep ?? 0.01} Deep / ${prog.rebateHoldHours ?? 0} 小時`],
          ["單人上限 / 有效天數", `${(prog.rebateCapPerInviteeDeep || 0) > 0 ? deep(prog.rebateCapPerInviteeDeep) : "不限"} / ${(prog.rebateDurationDays || 0) > 0 ? `${prog.rebateDurationDays} 天` : "永久"}`],
          ["受邀人首充獎勵", (prog.rebateInviteeBonusDeep || 0) > 0 ? deep(prog.rebateInviteeBonusDeep) : "無（純返傭）"],
          ["開放比例 / 已產生碼", `${prog.grayscalePercent ?? 100}% / ${int(inv.codes)}`],
        ]) : empty("沒有邀請計劃設定"), { actions: inv.program ? btn("編輯", progForm, { sm: true, role: "owner", live: true }) : null }),
        card("返傭流水", table([
          { t: "時間", f: (r) => time(r.created_at) },
          { t: "邀請人", f: (r) => customerLink(r.inviter_id, `#${r.inviter_id}`) },
          { t: "受邀人", f: (r) => customerLink(r.invitee_id, `#${r.invitee_id}`) },
          { t: "類型", f: (r) => (r.source_kind === "pass" ? "通行證" : "儲值包") },
          { t: "訂單基準", r: true, f: (r) => dec(r.gross_deep, 2) },
          { t: "返傭 Deep", r: true, f: (r) => dec(r.commission_deep, 2) },
          { t: "狀態", f: (r) => invPill(r.status) },
          { t: "", act: true, f: (r) => (["pending", "claimed", "claiming"].includes(r.status) ? btn("沖回", run("沖回返傭", `確定沖回訂單 ${r.source_order_id} 的 ${dec(r.commission_deep, 2)} Deep 返傭？`, `/invite/commissions/${encodeURIComponent(r.id)}/reverse`, "POST", { body: { reason: "admin_reverse" }, done: "已標記沖回" }), { sm: true, tone: "danger", role: "owner", live: true }) : null) },
        ], comm.commissions || [], { emptyText: "尚未產生返傭紀錄", dense: true }), { flush: true }),
        card("註冊邀請碼", table([
          { t: "邀請碼", cls: "mono", f: (s) => s.code }, { t: "贈送", r: true, f: (s) => deep(s.deep) }, { t: "備註", f: (s) => s.note || "—" },
          { t: "", act: true, f: (s) => [btn("編輯", () => signupForm(s), { sm: true, role: "owner", live: true }), btn("刪除", run("刪除邀請碼", `刪除邀請碼 ${s.code}？`, `/signup-invites/${encodeURIComponent(s.code)}`, "DELETE", { done: "已刪除" }), { sm: true, tone: "danger", role: "owner", live: true })] },
        ], d.signupInvites, { emptyText: "沒有註冊邀請碼" }), { flush: true, actions: btn("新增", () => signupForm(), { sm: true, role: "owner", live: true }) }),
        h("div", { class: "grid g2" },
          card("邀請關係", localList([...inv.relations, ...inv.legacy], (rows) => table([{ t: "邀請人", f: (r) => customerLink(r.inviterId, r.inviter) }, { t: "受邀人", f: (r) => customerLink(r.inviteeId, r.invitee) }, { t: "狀態", f: (r) => invPill(r.status) }], rows, { emptyText: "沒有邀請關係", dense: true }), { match: (r) => `${r.inviter} ${r.invitee} ${r.inviterId} ${r.inviteeId}`, placeholder: "搜尋客戶", size: 10 }), { flush: true }),
          card("轉入紀錄", table([{ t: "時間", f: (c) => time(c.created_at) }, { t: "客戶", f: (c) => customerLink(c.inviter_id, `#${c.inviter_id}`) }, { t: "Deep", r: true, f: (c) => dec(c.amount_deep, 2) }, { t: "狀態", f: (c) => invPill(c.status) }], comm.claims || [], { emptyText: "尚未轉入餘額", dense: true }), { flush: true })),
      ];
    },
    holidays: () => {
      const years = [...new Set([...(H.covered_years || []), ...Object.keys(H.extra).map(Number)])].sort();
      return [
        H.gap ? banner("warn", `尚未設定 ${H.gap} 年中國內地假日，假日會影響離峰計價。`) : null,
        !H.editable ? banner("info", "付款服務尚未支援線上編輯假日。") : null,
        H.editable ? h("div", { class: "row between" }, h("span", { class: "muted sm-t" }, "假日全天按離峰計價。"), btn("新增年份", () => holidayForm(), { tone: "primary", role: "owner", live: true })) : null,
        years.length ? h("div", { class: "grid g2" }, years.map((y) => {
          const x = H.extra[y];
          const ranges = x?.holiday_ranges || (H.holiday_ranges || []).filter((r) => r[0].startsWith(`${y}-`));
          const makeup = x?.makeup_workdays || (H.makeup_workdays || []).filter((m) => m.startsWith(`${y}-`));
          return card(`${y} 年`, h("div", { class: "stack" },
            h("div", { class: "chips" }, ranges.map(([a, b]) => pill(a === b ? a.slice(5) : `${a.slice(5)} 至 ${b.slice(5)}`, "accent"))),
            kv([["調休上班日", makeup.map((m) => m.slice(5)).join("、") || "無"], ["資料來源", x?.source || (x ? "—" : H.source || "—")]])),
          { actions: x && H.editable ? [btn("編輯", () => holidayForm(y), { sm: true, role: "owner", live: true }), btn("移除", run("移除假日", `移除 ${y} 年的假日設定？`, "/holidays", "PUT", { body: { year: y, remove: true }, done: "已移除" }), { sm: true, tone: "danger", role: "owner", live: true })] : pill("內建") });
        })) : empty("沒有假日資料"),
      ];
    },
  };
  await tabView(ctx, [["price", "售價"], ["site", "優惠與公告"], ["campaigns", "活動"], ["codes", "優惠碼與兌換碼"], ["invites", "邀請"], ["holidays", "假日"]], (t) => views[t]());
}
