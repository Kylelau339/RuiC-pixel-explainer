/**
 * CacheDeep Console — API Keys Workbench (keys-v2-01).
 *
 * Pure DOM builders (zero innerHTML / outerHTML).
 * Plaintext keys revealed via POST /api/token/:id/key are held strictly in memory (never localStorage).
 * Accurate quota math: remain_quota is REMAINING; totalCap = remain + used.
 */

const BASE_URL = "https://api.cachedeep.com/v1";
const PUBLIC_MODELS = ["deepseek-v4.1-flash", "kimi-k3.2-flash"];

const UTC8_DATE_FMT = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const COPY = {
  "zh-Hant": {
    title: "API 金鑰",
    summary: (total, active, usedDeep) => `共 ${total} 枚金鑰 · ${active} 枚使用中 · 累計已用 ${usedDeep}`,
    createBtn: "建立金鑰",
    tabAll: "全部",
    tabActive: "使用中",
    tabDisabled: "已停用",
    tabExpired: "已過期",
    tabExhausted: "已耗盡",
    search: "搜尋金鑰名稱…",
    colName: "名稱與狀態",
    colSecret: "金鑰",
    colQuota: "額度（已用 / 總額）",
    colDates: "到期 / 最近使用",
    colActions: "操作",
    statusActive: "使用中",
    statusDisabled: "已停用",
    statusExpired: "已過期",
    statusExhausted: "已耗盡",
    copy: "複製",
    copied: "已複製",
    reveal: "顯示",
    hide: "隱藏",
    enable: "啟用",
    disable: "停用",
    edit: "編輯",
    more: "更多操作",
    snippet: "接入範例",
    delete: "刪除",
    unlimited: "不限額度",
    usedLabel: (u) => `已用 ${u}`,
    remainLabel: (r) => `剩 ${r}`,
    neverExpire: "永不過期",
    expPrefix: (d) => `到期 ${d}`,
    lastPrefix: (d) => `最近 ${d}`,
    neverUsed: "未使用",
    emptyTitle: "尚未建立 API 金鑰",
    emptyBody: "建立第一枚金鑰後，即可填入 Cursor、Cline、OpenCode 或原生 OpenAI SDK 呼叫 deepseek-v4.1-flash 與 kimi-k3.2-flash。",
    emptySearch: "找不到符合條件的金鑰，請試試其他關鍵字或切換狀態。",
    resetFilter: "清除篩選",
    modalCreate: "建立 API 金鑰",
    modalEdit: "編輯 API 金鑰",
    close: "關閉",
    cancel: "取消",
    save: "儲存修改",
    creating: "建立中…",
    saving: "儲存中…",
    nameLabel: "名稱",
    namePlaceholder: "例如：prod-cursor",
    quotaLabel: "額度上限",
    modeUnlimited: "不限",
    modeCustom: "自訂",
    quotaHint: (usd) => `約 $${usd} USD（1 Deep = $0.10）。設為不限時，用量上限等於帳戶餘額。`,
    advTitle: "進階設定（到期時間、限定模型）",
    expLabel: "到期時間",
    expNever: "永不過期",
    exp7: "7 天後",
    exp30: "30 天後",
    exp90: "90 天後",
    expCustom: "自訂日期",
    modelLabel: "可用模型",
    modelAll: "全部公開模型（DeepSeek & Kimi）",
    modelOnly: (m) => `僅限 ${m}`,
    revealNote: "金鑰已建立！請立即複製保存，關閉後將恢復遮罩顯示。",
    done: "完成",
    openSnippet: "查看接入範例",
    delTitle: (name) => `刪除「${name}」？`,
    delBody: "此操作無法復原。正在使用這枚金鑰的編輯器、服務或腳本將立即失效。",
    delConfirm: "確認刪除",
    deleting: "刪除中…",
    snipTitle: (name) => `接入範例 · ${name}`,
    snipHint: "已自動帶入 Base URL 與金鑰（若尚未檢視明文，複製時會顯示佔位符或點擊下方按鈕取得）。",
    copyCode: "複製程式碼",
    loadKeyBtn: "載入真實金鑰",
    errQuota: "請輸入大於 0 的 Deep 額度上限。",
    errName: "請輸入金鑰名稱。",
    errExp: "請選擇未來的到期日期。",
    errVerify: "請先完成電郵驗證後再建立或修改金鑰。",
    errGeneric: "操作失敗，請稍後再試。",
    flashCopied: "已複製完整 API 金鑰",
    flashEnabled: (n) => `已啟用「${n}」`,
    flashDisabled: (n) => `已停用「${n}」`,
    flashDeleted: (n) => `已刪除「${n}」`,
    flashUpdated: (n) => `已更新「${n}」`,
    flashCreated: (n) => `已建立「${n}」`,
    modelBadge: (m) => `僅 ${m}`,
    kimiNote: "提示：kimi-k3.2-flash 僅支援 /v1/chat/completions（232K 上下文 / 32K 輸出），不支援 json_schema。",
  },
  "zh-Hans": {
    title: "API 密钥",
    summary: (total, active, usedDeep) => `共 ${total} 枚密钥 · ${active} 枚使用中 · 累计已用 ${usedDeep}`,
    createBtn: "创建密钥",
    tabAll: "全部",
    tabActive: "使用中",
    tabDisabled: "已停用",
    tabExpired: "已过期",
    tabExhausted: "已耗尽",
    search: "搜索密钥名称…",
    colName: "名称与状态",
    colSecret: "密钥",
    colQuota: "额度（已用 / 总额）",
    colDates: "到期 / 最近使用",
    colActions: "操作",
    statusActive: "使用中",
    statusDisabled: "已停用",
    statusExpired: "已过期",
    statusExhausted: "已耗尽",
    copy: "复制",
    copied: "已复制",
    reveal: "显示",
    hide: "隐藏",
    enable: "启用",
    disable: "停用",
    edit: "编辑",
    more: "更多操作",
    snippet: "接入范例",
    delete: "删除",
    unlimited: "不限额度",
    usedLabel: (u) => `已用 ${u}`,
    remainLabel: (r) => `剩 ${r}`,
    neverExpire: "永不过期",
    expPrefix: (d) => `到期 ${d}`,
    lastPrefix: (d) => `最近 ${d}`,
    neverUsed: "未使用",
    emptyTitle: "尚未创建 API 密钥",
    emptyBody: "创建第一枚密钥后，即可填入 Cursor、Cline、OpenCode 或原生 OpenAI SDK 调用 deepseek-v4.1-flash 与 kimi-k3.2-flash。",
    emptySearch: "找不到符合条件的密钥，请试试其他关键词或切换状态。",
    resetFilter: "清除筛选",
    modalCreate: "创建 API 密钥",
    modalEdit: "编辑 API 密钥",
    close: "关闭",
    cancel: "取消",
    save: "保存修改",
    creating: "创建中…",
    saving: "保存中…",
    nameLabel: "名称",
    namePlaceholder: "例如：prod-cursor",
    quotaLabel: "额度上限",
    modeUnlimited: "不限",
    modeCustom: "自定义",
    quotaHint: (usd) => `约 $${usd} USD（1 Deep = $0.10）。设为不限时，用量上限等于账户余额。`,
    advTitle: "高级设置（到期时间、限定模型）",
    expLabel: "到期时间",
    expNever: "永不过期",
    exp7: "7 天后",
    exp30: "30 天后",
    exp90: "90 天后",
    expCustom: "自定义日期",
    modelLabel: "可用模型",
    modelAll: "全部公开模型（DeepSeek & Kimi）",
    modelOnly: (m) => `仅限 ${m}`,
    revealNote: "密钥已创建！请立即复制保存，关闭后将恢复遮罩显示。",
    done: "完成",
    openSnippet: "查看接入范例",
    delTitle: (name) => `删除“${name}”？`,
    delBody: "此操作无法撤销。正在使用这枚密钥的编辑器、服务或脚本将立即失效。",
    delConfirm: "确认删除",
    deleting: "删除中…",
    snipTitle: (name) => `接入范例 · ${name}`,
    snipHint: "已自动填入 Base URL 与密钥（若尚未查看明文，可点击下方按钮加载真实密钥）。",
    copyCode: "复制代码",
    loadKeyBtn: "加载真实密钥",
    errQuota: "请输入大于 0 的 Deep 额度上限。",
    errName: "请输入密钥名称。",
    errExp: "请选择未来的到期日期。",
    errVerify: "请先完成邮箱验证后再创建或修改密钥。",
    errGeneric: "操作失败，请稍后再试。",
    flashCopied: "已复制完整 API 密钥",
    flashEnabled: (n) => `已启用“${n}”`,
    flashDisabled: (n) => `已停用“${n}”`,
    flashDeleted: (n) => `已删除“${n}”`,
    flashUpdated: (n) => `已更新“${n}”`,
    flashCreated: (n) => `已创建“${n}”`,
    modelBadge: (m) => `仅 ${m}`,
    kimiNote: "提示：kimi-k3.2-flash 仅支持 /v1/chat/completions（232K 上下文 / 32K 输出），不支持 json_schema。",
  },
  en: {
    title: "API Keys",
    summary: (total, active, usedDeep) => `${total} keys · ${active} active · ${usedDeep} used`,
    createBtn: "Create key",
    tabAll: "All",
    tabActive: "Active",
    tabDisabled: "Disabled",
    tabExpired: "Expired",
    tabExhausted: "Exhausted",
    search: "Search key name…",
    colName: "Name & status",
    colSecret: "Key",
    colQuota: "Quota (used / cap)",
    colDates: "Expires / Last used",
    colActions: "Actions",
    statusActive: "Active",
    statusDisabled: "Disabled",
    statusExpired: "Expired",
    statusExhausted: "Exhausted",
    copy: "Copy",
    copied: "Copied",
    reveal: "Show",
    hide: "Hide",
    enable: "Enable",
    disable: "Disable",
    edit: "Edit",
    more: "More actions",
    snippet: "Quick setup",
    delete: "Delete",
    unlimited: "Unlimited",
    usedLabel: (u) => `Used ${u}`,
    remainLabel: (r) => `${r} left`,
    neverExpire: "Never expires",
    expPrefix: (d) => `Exp ${d}`,
    lastPrefix: (d) => `Used ${d}`,
    neverUsed: "Never used",
    emptyTitle: "No API keys yet",
    emptyBody: "Create your first key to connect Cursor, Cline, OpenCode, or the OpenAI SDK to deepseek-v4.1-flash and kimi-k3.2-flash.",
    emptySearch: "No keys match your filter. Try another search or status tab.",
    resetFilter: "Clear filters",
    modalCreate: "Create API key",
    modalEdit: "Edit API key",
    close: "Close",
    cancel: "Cancel",
    save: "Save changes",
    creating: "Creating…",
    saving: "Saving…",
    nameLabel: "Name",
    namePlaceholder: "e.g. prod-cursor",
    quotaLabel: "Quota cap",
    modeUnlimited: "Unlimited",
    modeCustom: "Custom",
    quotaHint: (usd) => `≈ $${usd} USD (1 Deep = $0.10). Unlimited keys draw directly from account balance.`,
    advTitle: "Advanced (expiration, model limit)",
    expLabel: "Expiration",
    expNever: "Never expires",
    exp7: "In 7 days",
    exp30: "In 30 days",
    exp90: "In 90 days",
    expCustom: "Custom date",
    modelLabel: "Allowed models",
    modelAll: "All public models (DeepSeek & Kimi)",
    modelOnly: (m) => `Only ${m}`,
    revealNote: "Key created. Copy and store it now — it will be masked again once closed.",
    done: "Done",
    openSnippet: "View setup snippet",
    delTitle: (name) => `Delete "${name}"?`,
    delBody: "This cannot be undone. Any editor, service, or script using this key will fail immediately.",
    delConfirm: "Delete key",
    deleting: "Deleting…",
    snipTitle: (name) => `Setup snippet · ${name}`,
    snipHint: "Pre-filled with Base URL and key. Load the real key below if it is still masked.",
    copyCode: "Copy code",
    loadKeyBtn: "Reveal real key",
    errQuota: "Enter a Deep quota greater than 0.",
    errName: "Enter a key name.",
    errExp: "Choose a future expiration date.",
    errVerify: "Please verify your email before creating or editing keys.",
    errGeneric: "Action failed. Please try again.",
    flashCopied: "Full API key copied",
    flashEnabled: (n) => `Enabled "${n}"`,
    flashDisabled: (n) => `Disabled "${n}"`,
    flashDeleted: (n) => `Deleted "${n}"`,
    flashUpdated: (n) => `Updated "${n}"`,
    flashCreated: (n) => `Created "${n}"`,
    modelBadge: (m) => `Only ${m}`,
    kimiNote: "Note: kimi-k3.2-flash supports /v1/chat/completions only (232K ctx / 32K out), no json_schema.",
  },
};

function getDict(getLang) {
  const lang = typeof getLang === "function" ? getLang() : "zh-Hant";
  return COPY[lang] || COPY["zh-Hant"];
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "value") node.value = v;
    else if (k === "disabled") node.disabled = Boolean(v);
    else if (k === "hidden") node.hidden = Boolean(v);
    else if (k === "open") node.open = Boolean(v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
  return node;
}

function svgIcon(paths, size = 14) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

const ICONS = {
  plus: ["M8 3v10", "M3 8h10"],
  search: ["M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z", "M10.5 10.5L14 14"],
  copy: ["M5.5 5.5h7v8h-7z", "M3.5 10.5v-7h7"],
  check: ["M3 8.5l3 3 7-7"],
  eye: ["M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8z", "M8 9.8a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z"],
  eyeOff: ["M2 2l12 12", "M6.5 3.7A6.8 6.8 0 0 1 8 3.5c4 0 6.5 4.5 6.5 4.5a11.3 11.3 0 0 1-2.2 2.7", "M9.5 12.3A6.8 6.8 0 0 1 8 12.5c-4 0-6.5-4.5-6.5-4.5a11.3 11.3 0 0 1 2.2-2.7"],
  dots: ["M3.5 8h.01", "M8 8h.01", "M12.5 8h.01"],
};

/**
 * Accurate quota computation from New API token fields.
 * `remainUsd` is REMAINING quota, so original cap = remain + used.
 */
export function computeKeyQuota(key) {
  const unlimited = Boolean(key?.unlimited);
  const usedUsd = Math.max(0, Number(key?.usedUsd ?? 0));
  if (unlimited) {
    return { unlimited: true, usedUsd, remainUsd: 0, totalCapUsd: 0, pct: 0 };
  }
  const remainUsd = Math.max(0, Number(key?.remainUsd ?? key?.quotaUsd ?? 0));
  const rawTotal = Number(key?.totalCapUsd);
  const totalCapUsd = Number.isFinite(rawTotal) && rawTotal >= usedUsd ? rawTotal : remainUsd + usedUsd;
  const pct = totalCapUsd > 0 ? Math.min(100, Math.round((usedUsd / totalCapUsd) * 100)) : usedUsd > 0 ? 100 : 0;
  return { unlimited: false, usedUsd, remainUsd, totalCapUsd, pct };
}

export function formatUtc8Short(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return "";
  return `${UTC8_DATE_FMT.format(new Date(n)).slice(0, 16)} UTC+8`;
}

function maskKeyShort(raw) {
  const s = String(raw || "");
  if (!s) return "sk-••••••••";
  if (s.includes("*") || s.length > 18) {
    return `${s.slice(0, 7)}…${s.slice(-4)}`;
  }
  return s;
}

function fmtDeepNum(usd) {
  const deep = Math.max(0, Number(usd || 0)) / 0.1;
  const d = deep > 0 && deep < 0.01 ? 4 : 2;
  return deep.toFixed(d);
}

function fmtDeep(usd) {
  return `${fmtDeepNum(usd)}\u00A0Deep`;
}

function buildSnippet(mode, model, keyVal) {
  const k = keyVal || "sk-YOUR_KEY";
  if (mode === "cursor") {
    return `Base URL : ${BASE_URL}\nAPI Key  : ${k}\nModel ID : ${model}`;
  }
  if (mode === "opencode") {
    return `export OPENAI_BASE_URL="${BASE_URL}"\nexport OPENAI_API_KEY="${k}"\nexport OPENAI_MODEL="${model}"`;
  }
  return `curl ${BASE_URL}/chat/completions \\\n  -H "Authorization: Bearer ${k}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${model}","messages":[{"role":"user","content":"ping"}]}'`;
}

function keysSig(keys, lang, filter, search, visibleIds) {
  return [
    lang,
    filter,
    search,
    ...(keys || []).map((k) => {
      const q = computeKeyQuota(k);
      return [
        k.id,
        k.name,
        k.status,
        k.token,
        q.unlimited ? "u" : `${q.usedUsd.toFixed(6)}/${q.totalCapUsd.toFixed(6)}`,
        k.expiredAt || 0,
        k.accessedAt || 0,
        k.modelLimitsEnabled ? k.modelLimits : "",
        visibleIds.has(String(k.id)) ? "1" : "0",
      ].join(":");
    }),
  ].join("|");
}

/**
 * Mount the flat editorial API Keys workbench inside `#tokens`.
 */
export function mountKeysWorkbench(container, deps = {}) {
  if (!container) return { update: () => {}, destroy: () => {} };

  const getLang = deps.getLang || (() => "zh-Hant");
  const getKeys = deps.getKeys || (() => []);
  const refresh = deps.refresh || (async () => {});
  const requireVerified = deps.requireVerified || (() => true);
  const flash = deps.flash || (() => {});
  const apiCreate = deps.createTokenWithKey;
  const apiUpdate = deps.updateToken;
  const apiDelete = deps.deleteToken;
  const apiStatus = deps.setTokenStatus;
  const apiReveal = deps.revealTokenKey;
  const usdToQuota = deps.usdToQuota || ((u) => Math.round(u * 500000));
  const deepToUsd = deps.deepToUsd || ((d) => d * 0.1);
  const usdToDeep = deps.usdToDeep || ((u) => u / 0.1);

  /** Plaintext revealed keys stay strictly in RAM — never written to localStorage. */
  const revealedKeys = new Map();
  const visibleIds = new Set();
  let filter = "all";
  let search = "";
  let openMenuId = null;
  let lastSig = "";
  let busyId = null;
  let copiedId = null;
  let copyTimer = null;
  let hasPaintedRows = false;
  let menuCloseTimer = null;

  const root = el("div", { class: "cd-keys-v2" });
  const dialog = el("dialog", { class: "cd-k-dialog" });
  container.replaceChildren(root, dialog);

  const d = () => getDict(getLang);

  const closeMenus = (immediate = false) => {
    openMenuId = null;
    clearTimeout(menuCloseTimer);
    const menus = [...root.querySelectorAll(".cd-k-menu:not([hidden])")];
    if (!menus.length) return;
    if (immediate) {
      menus.forEach((m) => { m.classList.remove("is-closing"); m.hidden = true; });
      return;
    }
    menus.forEach((m) => m.classList.add("is-closing"));
    root.querySelectorAll('[aria-expanded="true"]').forEach((b) => b.setAttribute("aria-expanded", "false"));
    menuCloseTimer = setTimeout(() => {
      menus.forEach((m) => { m.classList.remove("is-closing"); m.hidden = true; });
    }, 150);
  };

  const onDocClick = (ev) => {
    if (!ev.target.closest(".cd-k-menuwrap")) closeMenus();
  };
  const onDocKey = (ev) => {
    if (ev.key === "Escape" && openMenuId) closeMenus();
  };
  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onDocKey);

  const ensureFullKey = async (key) => {
    const id = String(key.id);
    if (revealedKeys.has(id)) return revealedKeys.get(id);
    if (key.token && !key.token.includes("*")) {
      revealedKeys.set(id, key.token);
      return key.token;
    }
    if (!apiReveal) return key.token || "";
    const full = await apiReveal(id);
    if (full) revealedKeys.set(id, full);
    return full || "";
  };

  const openSnippetModal = (key) => {
    const labels = d();
    let mode = "cursor";
    let model = key.modelLimitsEnabled && PUBLIC_MODELS.includes(key.modelLimits) ? key.modelLimits : PUBLIC_MODELS[0];
    let keyVal = revealedKeys.get(String(key.id)) || (key.token && !key.token.includes("*") ? key.token : "");

    const pre = el("pre", { class: "cd-k-pre" });
    const kimiNote = el("p", { class: "cd-k-hint", text: labels.kimiNote, hidden: true });
    const copyBtn = el("button", { type: "button", class: "cd-k-btn cd-k-btn--primary cd-k-btn--sm", text: labels.copyCode });
    const loadBtn = el("button", { type: "button", class: "cd-k-btn cd-k-btn--sm", text: labels.loadKeyBtn, hidden: Boolean(keyVal) });

    const repaint = () => {
      pre.textContent = buildSnippet(mode, model, keyVal || maskKeyShort(key.token));
      kimiNote.hidden = model !== "kimi-k3.2-flash";
      loadBtn.hidden = Boolean(keyVal);
      dialog.querySelectorAll("[data-snip-mode]").forEach((b) => b.classList.toggle("is-on", b.dataset.snipMode === mode));
      dialog.querySelectorAll("[data-snip-model]").forEach((b) => b.classList.toggle("is-on", b.dataset.snipModel === model));
    };

    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard?.writeText(buildSnippet(mode, model, keyVal || "sk-YOUR_KEY"));
        copyBtn.textContent = `${labels.copied} ✓`;
        setTimeout(() => { copyBtn.textContent = labels.copyCode; }, 1400);
      } catch { /* ignore */ }
    });

    loadBtn.addEventListener("click", async () => {
      loadBtn.disabled = true;
      try {
        keyVal = await ensureFullKey(key);
        repaint();
      } catch (err) {
        flash(err?.message || labels.errGeneric);
      } finally {
        loadBtn.disabled = false;
      }
    });

    dialog.replaceChildren(
      el("div", { class: "cd-k-dialog__head" },
        el("h3", { text: labels.snipTitle(key.name) }),
        el("button", { type: "button", class: "cd-k-btn cd-k-btn--sm cd-k-btn--ghost", text: labels.close, onclick: () => dialog.close() })
      ),
      el("div", { class: "cd-k-form" },
        el("p", { class: "cd-k-hint", text: labels.snipHint }),
        el("div", { class: "cd-k-snip-bar" },
          el("div", { class: "cd-k-seg" },
            ["cursor", "opencode", "curl"].map((m) =>
              el("button", {
                type: "button",
                "data-snip-mode": m,
                text: m === "cursor" ? "Cursor / Cline" : m === "opencode" ? "OpenCode / ENV" : "cURL",
                onclick: () => { mode = m; repaint(); },
              })
            )
          ),
          el("div", { class: "cd-k-seg" },
            PUBLIC_MODELS.map((m) =>
              el("button", {
                type: "button",
                "data-snip-model": m,
                text: m === "deepseek-v4.1-flash" ? "DeepSeek" : "Kimi",
                onclick: () => { model = m; repaint(); },
              })
            )
          )
        ),
        pre,
        kimiNote,
        el("div", { class: "cd-k-dialog__foot" }, loadBtn, copyBtn)
      )
    );
    repaint();
    if (!dialog.open) dialog.showModal();
  };

  const openRevealModal = (name, fullKey, id) => {
    const labels = d();
    const copyBtn = el("button", {
      type: "button",
      class: "cd-k-btn cd-k-btn--primary cd-k-btn--sm",
      text: labels.copy,
      onclick: async () => {
        try {
          await navigator.clipboard?.writeText(fullKey);
          copyBtn.textContent = `${labels.copied} ✓`;
          setTimeout(() => { copyBtn.textContent = labels.copy; }, 1500);
        } catch { /* ignore */ }
      },
    });
    dialog.replaceChildren(
      el("div", { class: "cd-k-dialog__head" },
        el("h3", { text: labels.flashCreated(name) }),
        el("button", { type: "button", class: "cd-k-btn cd-k-btn--sm cd-k-btn--ghost", text: labels.close, onclick: () => dialog.close() })
      ),
      el("div", { class: "cd-k-reveal" },
        el("p", { class: "cd-k-reveal__note", text: labels.revealNote }),
        el("div", { class: "cd-k-reveal__keybox" }, el("code", { text: fullKey }), copyBtn),
        el("div", { class: "cd-k-dialog__foot" },
          el("button", {
            type: "button",
            class: "cd-k-btn cd-k-btn--sm",
            text: labels.openSnippet,
            onclick: () => openSnippetModal({ id, name, token: fullKey }),
          }),
          el("button", { type: "button", class: "cd-k-btn cd-k-btn--primary cd-k-btn--sm", text: labels.done, onclick: () => dialog.close() })
        )
      )
    );
    if (!dialog.open) dialog.showModal();
  };

  const openDeleteModal = (key) => {
    const labels = d();
    const errEl = el("p", { class: "cd-k-err", hidden: true });
    const confirmBtn = el("button", {
      type: "button",
      class: "cd-k-btn cd-k-btn--danger",
      text: labels.delConfirm,
      onclick: async () => {
        confirmBtn.disabled = true;
        confirmBtn.textContent = labels.deleting;
        errEl.hidden = true;
        try {
          await apiDelete(key.id);
          revealedKeys.delete(String(key.id));
          visibleIds.delete(String(key.id));
          dialog.close();
          await refresh();
          flash(labels.flashDeleted(key.name));
          paint(true);
        } catch (err) {
          errEl.textContent = err?.message || labels.errGeneric;
          errEl.hidden = false;
          confirmBtn.disabled = false;
          confirmBtn.textContent = labels.delConfirm;
        }
      },
    });
    dialog.replaceChildren(
      el("div", { class: "cd-k-dialog__head" },
        el("h3", { text: labels.delTitle(key.name) }),
        el("button", { type: "button", class: "cd-k-btn cd-k-btn--sm cd-k-btn--ghost", text: labels.close, onclick: () => dialog.close() })
      ),
      el("div", { class: "cd-k-form" },
        el("p", { class: "cd-k-hint", style: "font-size:14.5px;color:var(--ink-2)", text: labels.delBody }),
        errEl,
        el("div", { class: "cd-k-dialog__foot" },
          el("button", { type: "button", class: "cd-k-btn", text: labels.cancel, onclick: () => dialog.close() }),
          confirmBtn
        )
      )
    );
    if (!dialog.open) dialog.showModal();
  };

  const openKeyModal = (editing = null) => {
    const labels = d();
    const isEdit = Boolean(editing);
    if (!requireVerified()) {
      flash(labels.errVerify);
      return;
    }

    let unlimited = isEdit ? Boolean(editing.unlimited) : false;
    const initRemainDeep = isEdit && !editing.unlimited ? Number(usdToDeep(editing.remainUsd ?? editing.quotaUsd ?? 0)) : 500;
    const nameIn = el("input", {
      class: "cd-k-input",
      type: "text",
      required: true,
      maxlength: "64",
      autocomplete: "off",
      placeholder: labels.namePlaceholder,
      value: isEdit ? editing.name || "" : "",
    });
    const quotaIn = el("input", {
      class: "cd-k-input",
      type: "number",
      min: "0.01",
      step: "any",
      inputmode: "decimal",
      value: unlimited ? "" : String(Number(initRemainDeep.toFixed(2))),
      disabled: unlimited,
    });
    const quotaHint = el("p", { class: "cd-k-hint" });
    const amountWrap = el("div", { class: "cd-k-amount", hidden: unlimited }, quotaIn, el("span", { text: "Deep" }));

    const syncQuotaHint = () => {
      if (unlimited) {
        quotaHint.textContent = labels.quotaHint("∞");
        return;
      }
      const deep = Number(quotaIn.value);
      quotaHint.textContent = Number.isFinite(deep) && deep > 0 ? labels.quotaHint((deep * 0.1).toFixed(2)) : "";
    };
    quotaIn.addEventListener("input", syncQuotaHint);

    const btnUnl = el("button", { type: "button", class: unlimited ? "is-on" : "", text: labels.modeUnlimited });
    const btnCus = el("button", { type: "button", class: !unlimited ? "is-on" : "", text: labels.modeCustom });
    const setMode = (nextUnl) => {
      unlimited = nextUnl;
      btnUnl.classList.toggle("is-on", unlimited);
      btnCus.classList.toggle("is-on", !unlimited);
      amountWrap.hidden = unlimited;
      quotaIn.disabled = unlimited;
      if (!unlimited && !(Number(quotaIn.value) > 0)) quotaIn.value = "500";
      syncQuotaHint();
    };
    btnUnl.addEventListener("click", () => setMode(true));
    btnCus.addEventListener("click", () => setMode(false));

    // Advanced: Expiration & Model Limits
    const existingExp = isEdit && editing.expiredAt ? new Date(editing.expiredAt).toISOString().slice(0, 10) : "";
    const expSel = el("select", { class: "cd-k-select" },
      el("option", { value: "never", text: labels.expNever }),
      el("option", { value: "7", text: labels.exp7 }),
      el("option", { value: "30", text: labels.exp30 }),
      el("option", { value: "90", text: labels.exp90 }),
      el("option", { value: "custom", text: labels.expCustom })
    );
    const expDateIn = el("input", { class: "cd-k-input", type: "date", value: existingExp, hidden: !existingExp });
    if (existingExp) expSel.value = "custom";
    expSel.addEventListener("change", () => {
      expDateIn.hidden = expSel.value !== "custom";
    });

    const curModel = isEdit && editing.modelLimitsEnabled ? editing.modelLimits : "";
    const modelSel = el("select", { class: "cd-k-select" },
      el("option", { value: "", text: labels.modelAll }),
      PUBLIC_MODELS.map((m) => el("option", { value: m, text: labels.modelOnly(m) }))
    );
    if (PUBLIC_MODELS.includes(curModel)) modelSel.value = curModel;

    const errEl = el("p", { class: "cd-k-err", hidden: true });
    const submitBtn = el("button", { type: "submit", class: "cd-k-btn cd-k-btn--primary", text: isEdit ? labels.save : labels.createBtn });

    const form = el("form", {
      class: "cd-k-form",
      onsubmit: async (ev) => {
        ev.preventDefault();
        errEl.hidden = true;
        const name = nameIn.value.trim();
        if (!name) {
          errEl.textContent = labels.errName;
          errEl.hidden = false;
          return;
        }
        const deep = Number(quotaIn.value);
        if (!unlimited && !(Number.isFinite(deep) && deep > 0)) {
          errEl.textContent = labels.errQuota;
          errEl.hidden = false;
          return;
        }
        let expiredTime = -1;
        if (expSel.value === "7" || expSel.value === "30" || expSel.value === "90") {
          expiredTime = Math.floor(Date.now() / 1000) + Number(expSel.value) * 86400;
        } else if (expSel.value === "custom") {
          const ts = Date.parse(`${expDateIn.value}T23:59:59+08:00`);
          if (!Number.isFinite(ts) || ts <= Date.now()) {
            errEl.textContent = labels.errExp;
            errEl.hidden = false;
            return;
          }
          expiredTime = Math.floor(ts / 1000);
        }

        const modelLimit = modelSel.value;
        const limitsEnabled = Boolean(modelLimit);
        const quotaUsd = unlimited ? 0 : deepToUsd(deep);

        submitBtn.disabled = true;
        submitBtn.textContent = isEdit ? labels.saving : labels.creating;
        try {
          if (isEdit) {
            const raw = editing.raw || {};
            await apiUpdate({
              id: Number(editing.id),
              name,
              remain_quota: unlimited ? 0 : usdToQuota(quotaUsd),
              unlimited_quota: unlimited,
              expired_time: expiredTime,
              model_limits_enabled: limitsEnabled,
              model_limits: limitsEnabled ? modelLimit : "",
              allow_ips: raw.allow_ips || "",
              group: raw.group || "",
              cross_group_retry: Boolean(raw.cross_group_retry),
            });
            if (editing.status === "expired" || editing.status === "exhausted") {
              await apiStatus(editing.id, 1);
            }
            dialog.close();
            await refresh();
            flash(labels.flashUpdated(name));
            paint(true);
          } else {
            const created = await apiCreate({
              name,
              remain_quota: unlimited ? usdToQuota(20) : usdToQuota(quotaUsd),
              unlimited_quota: unlimited,
              expired_time: expiredTime,
              model_limits_enabled: limitsEnabled,
              model_limits: limitsEnabled ? modelLimit : "",
            });
            if (created?.key && created?.id) {
              revealedKeys.set(String(created.id), created.key);
            }
            await refresh();
            flash(labels.flashCreated(name));
            paint(true);
            if (created?.key) openRevealModal(name, created.key, created.id);
            else dialog.close();
          }
        } catch (err) {
          errEl.textContent = err?.message || labels.errGeneric;
          errEl.hidden = false;
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = isEdit ? labels.save : labels.createBtn;
        }
      },
    },
      el("div", { class: "cd-k-field" }, el("label", { text: labels.nameLabel }), nameIn),
      el("div", { class: "cd-k-field" },
        el("div", { class: "cd-k-field__head" },
          el("span", { class: "cd-k-field__label", text: labels.quotaLabel }),
          el("div", { class: "cd-k-seg" }, btnUnl, btnCus)
        ),
        amountWrap,
        quotaHint
      ),
      el("details", { class: "cd-k-adv", open: Boolean(existingExp || curModel) },
        el("summary", { text: labels.advTitle }),
        el("div", { class: "cd-k-adv__body" },
          el("div", { class: "cd-k-field" }, el("label", { text: labels.expLabel }), expSel, expDateIn),
          el("div", { class: "cd-k-field" }, el("label", { text: labels.modelLabel }), modelSel)
        )
      ),
      errEl,
      el("div", { class: "cd-k-dialog__foot" },
        el("button", { type: "button", class: "cd-k-btn", text: labels.cancel, onclick: () => dialog.close() }),
        submitBtn
      )
    );

    syncQuotaHint();
    dialog.replaceChildren(
      el("div", { class: "cd-k-dialog__head" },
        el("h3", { text: isEdit ? labels.modalEdit : labels.modalCreate }),
        el("button", { type: "button", class: "cd-k-btn cd-k-btn--sm cd-k-btn--ghost", text: labels.close, onclick: () => dialog.close() })
      ),
      form
    );
    if (!dialog.open) dialog.showModal();
    nameIn.focus();
  };

  const paint = (force = false) => {
    const labels = d();
    const allKeys = (getKeys() || []).filter((k) => k.status !== "deleted");
    const sig = keysSig(allKeys, getLang(), filter, search, visibleIds);
    if (!force && sig === lastSig && !busyId && !copiedId) return;
    lastSig = sig;

    const counts = {
      all: allKeys.length,
      active: allKeys.filter((k) => k.status === "active").length,
      disabled: allKeys.filter((k) => k.status === "disabled").length,
      expired: allKeys.filter((k) => k.status === "expired").length,
      exhausted: allKeys.filter((k) => k.status === "exhausted").length,
    };
    const totalUsedUsd = allKeys.reduce((acc, k) => acc + Math.max(0, Number(k.usedUsd || 0)), 0);

    const needle = search.trim().toLowerCase();
    const filtered = allKeys.filter((k) => {
      if (filter !== "all" && k.status !== filter) return false;
      if (needle && !String(k.name || "").toLowerCase().includes(needle)) return false;
      return true;
    });

    const tabDefs = [
      ["all", labels.tabAll, counts.all],
      ["active", labels.tabActive, counts.active],
      ["disabled", labels.tabDisabled, counts.disabled],
    ];
    if (counts.expired > 0) tabDefs.push(["expired", labels.tabExpired, counts.expired]);
    if (counts.exhausted > 0) tabDefs.push(["exhausted", labels.tabExhausted, counts.exhausted]);

    const head = el("div", { class: "cd-k-head" },
      el("div", { class: "cd-k-head__left" },
        el("h2", { text: labels.title }),
        el("p", { class: "cd-k-sub", text: labels.summary(counts.all, counts.active, fmtDeep(totalUsedUsd)) })
      ),
      el("button", {
        type: "button",
        class: "cd-k-btn cd-k-btn--primary",
        onclick: () => openKeyModal(null),
      }, svgIcon(ICONS.plus, 15), labels.createBtn)
    );

    const searchIn = el("input", {
      class: "cd-k-search",
      type: "search",
      value: search,
      placeholder: labels.search,
      "aria-label": labels.search,
      oninput: (ev) => {
        search = ev.target.value;
        paint(true);
        const inp = root.querySelector(".cd-k-search");
        if (inp) {
          inp.focus();
          try { inp.setSelectionRange(search.length, search.length); } catch { /* ignore */ }
        }
      },
    });

    const bar = allKeys.length
      ? el("div", { class: "cd-k-bar" },
          el("div", { class: "cd-k-tabs", role: "tablist" },
            tabDefs.map(([id, lbl, cnt]) =>
              el("button", {
                type: "button",
                role: "tab",
                class: `cd-k-tab${filter === id ? " is-on" : ""}`,
                "aria-selected": String(filter === id),
                onclick: () => { filter = id; closeMenus(); paint(true); },
              }, lbl, el("span", { class: "cd-k-tab__n", text: String(cnt) }))
            )
          ),
          el("div", { class: "cd-k-searchwrap" },
            el("span", { class: "cd-k-searchicon" }, svgIcon(ICONS.search, 14)),
            searchIn
          )
        )
      : null;

    let body;
    if (!allKeys.length) {
      body = el("div", { class: "cd-k-empty" },
        el("h3", { text: labels.emptyTitle }),
        el("p", { text: labels.emptyBody }),
        el("button", { type: "button", class: "cd-k-btn cd-k-btn--primary", onclick: () => openKeyModal(null) }, svgIcon(ICONS.plus, 15), labels.createBtn)
      );
    } else if (!filtered.length) {
      body = el("div", { class: "cd-k-empty" },
        el("p", { text: labels.emptySearch }),
        el("button", {
          type: "button",
          class: "cd-k-btn cd-k-btn--sm",
          text: labels.resetFilter,
          onclick: () => { filter = "all"; search = ""; paint(true); },
        })
      );
    } else {
      const thead = el("thead", {},
        el("tr", {},
          el("th", { text: labels.colName }),
          el("th", { text: labels.colSecret }),
          el("th", { text: labels.colQuota }),
          el("th", { text: labels.colDates }),
          el("th", { text: labels.colActions })
        )
      );
      const tbody = el("tbody");

      for (const k of filtered) {
        const id = String(k.id);
        const isActive = k.status === "active";
        const statusText = {
          active: labels.statusActive,
          disabled: labels.statusDisabled,
          expired: labels.statusExpired,
          exhausted: labels.statusExhausted,
        }[k.status] || labels.statusDisabled;

        const isRevealed = visibleIds.has(id) && Boolean(revealedKeys.get(id));
        const shownKey = isRevealed ? revealedKeys.get(id) : maskKeyShort(k.token);
        const isCopied = copiedId === id;

        const copyIcoCopy = svgIcon(ICONS.copy, 13);
        copyIcoCopy.classList.add("cd-k-ico-copy");
        const copyIcoCheck = svgIcon(ICONS.check, 13);
        copyIcoCheck.classList.add("cd-k-ico-check");
        const copyStack = el("span", { class: "cd-k-iconstack", "aria-hidden": "true" }, copyIcoCopy, copyIcoCheck);

        const copyBtn = el("button", {
          type: "button",
          class: `cd-k-iconbtn${isCopied ? " is-ok" : ""}`,
          title: labels.copy,
          "aria-label": `${labels.copy} ${k.name}`,
          onclick: async () => {
            try {
              const full = await ensureFullKey(k);
              if (!full) {
                flash(labels.errGeneric);
                return;
              }
              await navigator.clipboard?.writeText(full);
              copiedId = id;
              clearTimeout(copyTimer);
              flash(labels.flashCopied);
              paint(true);
              copyTimer = setTimeout(() => {
                copiedId = null;
                paint(true);
              }, 1600);
            } catch (err) {
              flash(err?.message || labels.errGeneric);
            }
          },
        }, copyStack, isCopied ? labels.copied : labels.copy);

        const eyeBtn = el("button", {
          type: "button",
          class: "cd-k-iconbtn",
          title: isRevealed ? labels.hide : labels.reveal,
          "aria-label": `${isRevealed ? labels.hide : labels.reveal} ${k.name}`,
          onclick: async () => {
            if (isRevealed) {
              visibleIds.delete(id);
              paint(true);
              return;
            }
            try {
              const full = await ensureFullKey(k);
              if (full) {
                visibleIds.add(id);
                paint(true);
              }
            } catch (err) {
              flash(err?.message || labels.errGeneric);
            }
          },
        }, svgIcon(isRevealed ? ICONS.eyeOff : ICONS.eye, 14));

        const q = computeKeyQuota(k);
        const quotaCell = q.unlimited
          ? el("div", { class: "cd-k-quota" },
              el("div", { class: "cd-k-quota__top" }, labels.unlimited),
              el("span", { style: "font-size:12.5px;color:var(--ink-3)", text: labels.usedLabel(fmtDeep(q.usedUsd)) })
            )
          : el("div", { class: "cd-k-quota" },
              el("div", { class: "cd-k-quota__top" }, fmtDeepNum(q.usedUsd), el("span", { text: ` / ${fmtDeep(q.totalCapUsd)}` })),
              el("div", { class: `cd-k-meter${q.pct >= 90 ? " is-high" : q.pct >= 70 ? " is-warn" : ""}`, title: `${q.pct}% · ${labels.remainLabel(fmtDeep(q.remainUsd))}` },
                el("i", { style: `width:${Math.max(q.usedUsd > 0 ? 3 : 0, q.pct)}%` })
              )
            );

        const expText = k.expiredAt ? labels.expPrefix(formatUtc8Short(k.expiredAt)) : labels.neverExpire;
        const accText = k.accessedAt ? labels.lastPrefix(formatUtc8Short(k.accessedAt)) : labels.neverUsed;

        const toggleBtn = el("button", {
          type: "button",
          class: "cd-k-btn cd-k-btn--sm",
          disabled: busyId === id,
          text: isActive ? labels.disable : labels.enable,
          onclick: async () => {
            busyId = id;
            paint(true);
            try {
              const nextStatus = isActive ? 2 : 1;
              await apiStatus(id, nextStatus);
              await refresh();
              flash(nextStatus === 1 ? labels.flashEnabled(k.name) : labels.flashDisabled(k.name));
            } catch (err) {
              flash(err?.message || labels.errGeneric);
            } finally {
              busyId = null;
              paint(true);
            }
          },
        });

        const menu = el("div", { class: "cd-k-menu", hidden: openMenuId !== id, role: "menu" },
          el("button", {
            type: "button",
            role: "menuitem",
            text: labels.snippet,
            onclick: () => { closeMenus(); openSnippetModal(k); },
          }),
          el("button", {
            type: "button",
            role: "menuitem",
            class: "is-danger",
            text: labels.delete,
            onclick: () => { closeMenus(); openDeleteModal(k); },
          })
        );

        const menuWrap = el("div", { class: "cd-k-menuwrap" },
          el("button", {
            type: "button",
            class: "cd-k-btn cd-k-btn--sm cd-k-btn--ghost",
            "aria-label": labels.more,
            "aria-expanded": String(openMenuId === id),
            onclick: (ev) => {
              ev.stopPropagation();
              const next = openMenuId === id ? null : id;
              closeMenus(true);
              openMenuId = next;
              menu.hidden = next !== id;
              ev.currentTarget.setAttribute("aria-expanded", String(next === id));
            },
          }, svgIcon(ICONS.dots, 15)),
          menu
        );

        tbody.appendChild(
          el("tr", { class: !isActive ? "is-inactive" : "" },
            el("td", {},
              el("div", { class: "cd-k-identity" },
                el("strong", { class: "cd-k-name", text: k.name }),
                el("div", { class: "cd-k-statusline" },
                  el("span", { class: `cd-k-status cd-k-status--${k.status}` }, el("i", { class: "cd-k-dot", "aria-hidden": "true" }), statusText),
                  k.modelLimitsEnabled ? el("span", { class: "cd-k-modeltag", text: labels.modelBadge(k.modelLimits) }) : null
                )
              )
            ),
            el("td", {},
              el("div", { class: "cd-k-secret" },
                el("code", { class: "cd-k-code", title: shownKey, text: shownKey }),
                copyBtn,
                eyeBtn
              )
            ),
            el("td", {}, quotaCell),
            el("td", {},
              el("div", { class: "cd-k-dates" },
                el("div", { text: expText }),
                el("span", { text: accText })
              )
            ),
            el("td", {},
              el("div", { class: "cd-k-actions" },
                toggleBtn,
                el("button", {
                  type: "button",
                  class: "cd-k-btn cd-k-btn--sm cd-k-btn--ghost",
                  text: labels.edit,
                  onclick: () => openKeyModal(k),
                }),
                menuWrap
              )
            )
          )
        );
      }

      const isFirstRows = !hasPaintedRows;
      hasPaintedRows = true;
      const tbl = el("table", { class: `cd-k-table${isFirstRows ? " is-first-paint" : ""}` }, thead, tbody);
      if (isFirstRows) {
        setTimeout(() => tbl.classList.remove("is-first-paint"), 480);
      }
      body = el("div", { class: "cd-k-tablewrap" }, tbl);
    }

    root.replaceChildren(...[head, bar, body].filter(Boolean));
  };

  paint(true);

  return {
    update(force = false) {
      if (dialog.open || openMenuId) return;
      paint(force);
    },
    destroy() {
      clearTimeout(copyTimer);
      clearTimeout(menuCloseTimer);
      revealedKeys.clear();
      visibleIds.clear();
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onDocKey);
      try { dialog.close(); } catch { /* ignore */ }
      container.replaceChildren();
    },
  };
}
