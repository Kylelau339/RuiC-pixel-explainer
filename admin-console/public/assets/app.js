import { api, banner, btn, copy, errorBox, h, icon, mount, qs, skeleton, state, toast } from "./ui.js?v=eco-log-01";
import { ROLE } from "./pages/shared.js?v=eco-log-01";
import { qrSvg } from "./qr.js?v=eco-log-01";

const PAGES = [
  { group: "營運" },
  { id: "overview", label: "總覽", desc: "服務狀態、待處理事項與收支", icon: "M3 13h8V3H3zM13 21h8V11h-8zM13 3h8v6h-8zM3 21h8v-6H3z" },
  { id: "routing", label: "路由與容錯", desc: "可視化拓撲、DeepSeek↔Kimi 防護與閘道設定", icon: "M4 6h4l3 6 3-6h6M4 18h4l3-6 3 6h6", page: "workbench" },
  { id: "upstream", label: "上游", desc: "上游帳號、額度估算、帳號池與渠道", icon: "M12 2l9 5-9 5-9-5zM3 12l9 5 9-5M3 17l9 5 9-5" },
  { id: "finance", label: "成本與營收", desc: "收入、手續費、上游成本與淨利", icon: "M3 3v18h18M7 15l4-4 3 3 5-6" },
  { group: "客戶" },
  { id: "customers", label: "客戶與會員", desc: "客戶帳號、餘額與會員等級", icon: "M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM22 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8" },
  { id: "orders", label: "訂單", desc: "付款、退款與贈送紀錄", icon: "M6 2h12v20l-3-2-3 2-3-2-3 2zM9 7h6M9 11h6M9 15h4" },
  { id: "passes", label: "通行證", desc: "通行證銷售、權益與設定", icon: "M3 6h18v4a2 2 0 000 4v4H3v-4a2 2 0 000-4zM14 6v12", when: (s) => s.passes },
  { id: "tokens", label: "API 金鑰", desc: "客戶的 API 金鑰", icon: "M15.5 7.5a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0zM14 11l7 7-2 2-2-2-2 2-2-2" },
  { id: "tickets", label: "客服工單", desc: "客戶工單對話、AI 草稿審核與 MCP 設定", icon: "M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" },
  { id: "community", label: "社群管理", desc: "客戶討論區審核、檢舉處理與積分風控", icon: "M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8v.5z" },
  { group: "產品" },
  { id: "models", label: "模型", desc: "公開模型、售價、成本與表現", icon: "M12 2l9 5v10l-9 5-9-5V7zM12 22V12M21 7l-9 5-9-5" },
  { id: "pricing", label: "價格與優惠", desc: "售價、活動、公告、邀請與兌換碼", icon: "M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L2 12V2h10l8.6 8.6a2 2 0 010 2.8zM7 7h.01" },
  { id: "changelog", label: "更新日誌", desc: "公開更新動態、宣告式圖表與訂閱通知", icon: "M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8" },
  { id: "growth", page: "growth-settings", label: "增長設定", desc: "每日簽到、Stripe 費率、郵件召回與轉化漏斗", icon: "M13 2L3 14h9l-1 8 10-12h-9l1-8z" },
  { group: "系統" },
  { id: "network", label: "速度與網絡", desc: "可用性、延遲、路由與閘道設定", icon: "M22 12h-4l-3 9L9 3l-3 9H2" },
  { id: "logs", label: "請求日誌", desc: "API 請求與錯誤", icon: "M4 6h16M4 12h16M4 18h10" },
  { id: "notifications", label: "通知", desc: "告警、通知規則與客戶廣播", icon: "M18 8a6 6 0 00-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0" },
  { id: "settings", label: "設定與審計", desc: "個人帳號、營運人員與操作紀錄", icon: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" },
];

const root = document.getElementById("root");
let ui = null;
let current = null;
let seq = 0;

const brand = () => h("div", { class: "brand" }, h("img", { src: "/admin/assets/mark.svg", alt: "" }), h("div", {}, "CacheDeep", h("small", {}, "營運台")));

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  const [id, legacyTab] = path.split("/");
  const params = Object.fromEntries(new URLSearchParams(query));
  if (legacyTab && !params.tab) params.tab = legacyTab;
  return { id: id || "overview", params };
}

async function logout() {
  try { await api("/logout", { method: "POST", body: {} }); } catch { /* ignore */ }
  loginView();
}

function loginView(message, ready = true) {
  state.session = null; ui = null; current = null; seq++;
  document.querySelectorAll("dialog").forEach((d) => d.remove());
  document.title = "登入 · CacheDeep 營運台";
  const err = h("div", { class: "err", role: "alert" }, message || "");
  const user = h("input", { name: "username", autocomplete: "username", required: true });
  const pass = h("input", { name: "password", type: "password", autocomplete: "current-password", required: true });
  const code = h("input", { name: "totp", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 6, placeholder: "6 位數字" });
  const codeField = h("label", { class: "field", hidden: true }, h("span", {}, "兩步驗證碼"), code);
  const submit = h("button", { type: "submit", class: "btn primary block" }, "登入營運台");
  const accountForm = h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = "";
      submit.disabled = true;
      try {
        await api("/login", { method: "POST", body: { username: user.value.trim(), password: pass.value, totp: code.value.trim() } });
        await boot();
      } catch (ex) {
        if (ex.code === "totp_required") { codeField.hidden = false; code.required = true; code.focus(); }
        err.textContent = ex.message;
      } finally { submit.disabled = false; }
    },
  }, h("label", { class: "field" }, h("span", {}, "營運帳號"), user), h("label", { class: "field" }, h("span", {}, "密碼"), pass), codeField, submit);

  const email = h("input", { name: "email", type: "email", autocomplete: "email", required: true });
  const emailCode = h("input", { name: "email-code", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 6, placeholder: "6 位數字" });
  const newPass = h("input", { name: "new-password", type: "password", autocomplete: "new-password" });
  const newPass2 = h("input", { name: "confirm-password", type: "password", autocomplete: "new-password" });
  const emailTotp = h("input", { name: "email-totp", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 6, placeholder: "6 位數字" });
  const enrollCode = h("input", { name: "enroll-totp", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 6, placeholder: "6 位數字" });
  let emailStep = "email";
  let savedPassword = "";
  let passwordSaved = false;
  let saveAttempted = false;
  let totpRequired = true;
  let totpEnroll = false;
  let enrollSetup = null;
  let ownerName = "kyle";
  const emailSubmit = h("button", { type: "submit", class: "btn primary block" }, "寄送驗證碼");
  const emailHint = h("p", { class: "muted" }, "輸入獲授權的電郵，我們會寄送一次性驗證碼。信件不會包含密碼。");
  const emailFields = h("div", { class: "gap-m" });
  const renderEmailFields = () => {
    email.required = emailStep === "email";
    emailCode.required = emailStep === "code";
    newPass.required = emailStep === "password" && !passwordSaved;
    newPass2.required = emailStep === "password" && !passwordSaved;
    emailTotp.required = emailStep === "totp";
    enrollCode.required = emailStep === "enroll";
    if (emailStep === "email") {
      emailSubmit.textContent = "寄送驗證碼";
      emailHint.textContent = "輸入獲授權的電郵，我們會寄送一次性驗證碼。信件不會包含密碼。";
      mount(emailFields, h("label", { class: "field" }, h("span", {}, "電郵"), email));
    } else if (emailStep === "code") {
      emailSubmit.textContent = "驗證電郵";
      emailHint.textContent = "請輸入信箱中的 6 位驗證碼。";
      mount(emailFields, h("label", { class: "field" }, h("span", {}, "電郵驗證碼"), emailCode));
    } else if (emailStep === "password") {
      emailSubmit.textContent = passwordSaved ? "登入營運台" : "儲存新密碼";
      emailHint.textContent = passwordSaved
        ? "密碼已更新。請再按一次以登入營運台。"
        : `請為帳號 ${ownerName} 設定新密碼，至少 12 個字元。`;
      mount(emailFields, passwordSaved ? null : [
        h("label", { class: "field" }, h("span", {}, "新密碼"), newPass),
        h("label", { class: "field" }, h("span", {}, "確認新密碼"), newPass2),
      ]);
    } else if (emailStep === "enroll") {
      emailSubmit.textContent = "啟用兩步驗證";
      emailHint.textContent = "請用驗證器掃描 QR 碼，或手動輸入金鑰，再填入顯示的 6 位驗證碼。之後登入仍需要此驗證碼。";
      mount(emailFields,
        h("p", { class: "muted" }, "此帳號還沒有你可使用的驗證器。設定完成前無法進入營運台。"),
        enrollSetup ? qrSvg(enrollSetup.uri) : null,
        enrollSetup ? h("div", { class: "secret mono" }, enrollSetup.secret) : null,
        enrollSetup ? h("div", { class: "row" }, btn("複製金鑰", () => copy(enrollSetup.secret), { sm: true }), h("a", { class: "btn sm", href: enrollSetup.uri }, "在驗證器開啟")) : null,
        h("label", { class: "field" }, h("span", {}, "驗證碼"), enrollCode));
    } else {
      emailSubmit.textContent = "登入營運台";
      emailHint.textContent = "密碼已更新。請輸入驗證器上的兩步驗證碼。之後登入仍需要此驗證碼。";
      mount(emailFields, h("label", { class: "field" }, h("span", {}, "兩步驗證碼"), emailTotp));
    }
  };
  const emailForm = h("form", {
    hidden: true,
    onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = "";
      emailSubmit.disabled = true;
      try {
        if (emailStep === "email") {
          await api("/login/email/start", { method: "POST", body: { email: email.value.trim() } });
          emailStep = "code";
          renderEmailFields();
          emailCode.focus();
        } else if (emailStep === "code") {
          const r = await api("/login/email/verify", { method: "POST", body: { email: email.value.trim(), code: emailCode.value.trim() } });
          ownerName = r.username || ownerName;
          totpRequired = Boolean(r.totpRequired);
          totpEnroll = Boolean(r.totpEnroll);
          emailStep = "password";
          renderEmailFields();
          newPass.focus();
        } else if (emailStep === "password") {
          if (!passwordSaved) {
            if (newPass.value !== newPass2.value) throw Object.assign(new Error("兩次輸入的新密碼不一致"), { code: "mismatch" });
            savedPassword = newPass.value;
            const retryAfterSave = saveAttempted;
            saveAttempted = true;
            try {
              const r = await api("/login/email/password", { method: "POST", body: { password: savedPassword } });
              ownerName = r.username || ownerName;
              totpRequired = Boolean(r.totpRequired);
              totpEnroll = Boolean(r.totpEnroll);
              passwordSaved = true;
            } catch (ex) {
              // A lost success response clears the setup cookie. Do not probe /login:
              // a password that was never saved would count as a failed owner login.
              if (!(retryAfterSave && ex.code === "email_setup_required")) throw ex;
              try {
                enrollSetup = await api("/login/email/totp/begin", { method: "POST", body: {} });
                totpEnroll = true;
                totpRequired = false;
              } catch (beginEx) {
                if (beginEx.code !== "totp_already_bound" && beginEx.code !== "email_setup_required") throw ex;
              }
              passwordSaved = true;
            }
            newPass.value = "";
            newPass2.value = "";
          }
          if (totpEnroll) {
            enrollSetup = await api("/login/email/totp/begin", { method: "POST", body: {} });
            emailStep = "enroll";
            renderEmailFields();
            enrollCode.focus();
          } else if (totpRequired) {
            emailStep = "totp";
            renderEmailFields();
            emailTotp.focus();
          } else {
            try {
              await api("/login", { method: "POST", body: { username: ownerName, password: savedPassword } });
            } catch (ex) {
              renderEmailFields();
              throw ex;
            }
            savedPassword = "";
            await boot();
          }
        } else if (emailStep === "enroll") {
          await api("/login/email/totp/enable", { method: "POST", body: { code: enrollCode.value.trim() } });
          savedPassword = "";
          enrollSetup = null;
          await boot();
        } else {
          await api("/login", { method: "POST", body: { username: ownerName, password: savedPassword, totp: emailTotp.value.trim() } });
          savedPassword = "";
          await boot();
        }
      } catch (ex) {
        if (emailStep === "password" && savedPassword && ex.code === "totp_required") {
          emailStep = "totp";
          renderEmailFields();
          emailTotp.focus();
        }
        err.textContent = ex.message;
      } finally { emailSubmit.disabled = false; }
    },
  }, emailHint, emailFields, emailSubmit);
  renderEmailFields();

  const accountTab = h("button", { type: "button", class: "btn sm" }, "帳號登入");
  const emailTab = h("button", { type: "button", class: "btn sm" }, "電郵登入");
  const showAccount = () => {
    accountForm.hidden = false;
    emailForm.hidden = true;
    accountTab.classList.add("primary");
    emailTab.classList.remove("primary");
    err.textContent = message || "";
    user.focus();
  };
  const showEmail = () => {
    accountForm.hidden = true;
    emailForm.hidden = false;
    emailTab.classList.add("primary");
    accountTab.classList.remove("primary");
    err.textContent = "";
    (emailStep === "email" ? email : emailStep === "code" ? emailCode : emailStep === "password" ? newPass : emailTotp).focus();
  };
  accountTab.addEventListener("click", showAccount);
  emailTab.addEventListener("click", showEmail);
  accountTab.classList.add("primary");

  const body = ready ? h("div", {}, h("div", { class: "login-switch" }, accountTab, emailTab), accountForm, emailForm, err)
    : h("div", { class: "mt" }, banner("warn", h("b", {}, "尚未建立營運帳號。"), " 請在伺服器執行 ", h("code", { class: "mono" }, "node bin/operator.js create <帳號>"), "。"));
  mount(root, h("div", { class: "login" },
    h("div", { class: "login-art" }, brand(),
      h("div", {}, h("h1", {}, "CacheDeep 營運台"), h("p", {}, "上游、收支、客戶、訂單、模型與服務狀態。")),
      h("div", { class: "login-foot" }, "僅限獲授權的營運人員。所有操作均會記錄。")),
    h("div", { class: "login-form" }, h("div", { class: "login-card" },
      h("div", { class: "login-mobile" }, brand()),
      h("h2", {}, "營運台登入"), h("p", { class: "muted" }, "使用獨立的營運帳號，或以獲授權電郵收取驗證碼。客戶帳號無法登入此處。"),
      body))));
  if (ready) user.focus();
}

function totpGate() {
  ui = null;
  document.title = "設定兩步驗證 · CacheDeep 營運台";
  const body = h("div", { class: "mt" });
  const err = h("div", { class: "err", role: "alert" });
  const pass = h("input", { type: "password", autocomplete: "current-password", required: true });
  mount(body, h("form", { class: "form", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    try {
      const r = await api("/me/totp/begin", { method: "POST", body: { password: pass.value } });
      const code = h("input", { inputmode: "numeric", autocomplete: "one-time-code", maxlength: 6, required: true });
      mount(body, h("form", { class: "form", onsubmit: async (ev) => {
        ev.preventDefault(); err.textContent = "";
        try { await api("/me/totp/enable", { method: "POST", body: { code: code.value.trim() } }); await boot(); } catch (ex) { err.textContent = ex.message; }
      } },
      h("p", { class: "muted" }, "用驗證器 App 掃描 QR 碼，或手動輸入金鑰，再填入顯示的 6 位數驗證碼。"),
      qrSvg(r.uri),
      h("div", { class: "secret mono" }, r.secret),
      h("div", { class: "row" }, btn("複製金鑰", () => copy(r.secret), { sm: true }), h("a", { class: "btn sm", href: r.uri }, "在驗證器開啟")),
      h("label", { class: "field" }, h("span", {}, "驗證碼"), code), err,
      h("button", { class: "btn primary block", type: "submit" }, "啟用兩步驗證")));
      code.focus();
    } catch (ex) { err.textContent = ex.message; }
  } }, h("label", { class: "field" }, h("span", {}, "確認目前密碼"), pass), err, h("button", { class: "btn primary block", type: "submit" }, "繼續")));
  mount(root, h("div", { class: "login-form full" }, h("div", { class: "login-card" }, h("div", { class: "gate-brand" }, brand()), h("h2", {}, "設定兩步驗證"),
    h("p", { class: "muted" }, "營運人員與擁有者必須先啟用兩步驗證才能使用營運台。"), body, h("div", { class: "mt" }, btn("登出", logout, { tone: "ghost", sm: true })))));
  pass.focus();
}

function setBadgePill(el, n, label) {
  if (!el) return;
  const v = Number(n || 0);
  el.hidden = !v;
  el.textContent = v > 99 ? "99+" : v;
  el.setAttribute("aria-label", `${v} ${label}`);
}
function setBadge(data) {
  if (!ui) return;
  if (typeof data === "number") {
    setBadgePill(ui.badge, data, "則未讀通知");
    return;
  }
  const d = data || {};
  setBadgePill(ui.badge, d.unread, "則未讀通知");
  setBadgePill(ui.ticketsBadge, Number(d.ticketsUnread || 0) + Number(d.ticketsPendingDrafts || 0), "筆待處理工單或草稿");
  setBadgePill(ui.communityBadge, d.communityPending, "筆待審社群項目");
}
async function pollBadge() {
  if (!ui) return;
  try { setBadge(await api("/badge", { background: true })); } catch { /* ignore */ }
}

function buildShell() {
  const op = state.session.operator;
  const badge = h("span", { class: "count", hidden: true });
  const ticketsBadge = h("span", { class: "count", hidden: true });
  const communityBadge = h("span", { class: "count", hidden: true });
  const navBadges = { notifications: badge, tickets: ticketsBadge, community: communityBadge };
  const links = {};
  const nav = h("nav", { class: "nav", "aria-label": "主選單" }, PAGES.filter((p) => !p.when || p.when(state.session)).map((p) => {
    if (p.group) return h("div", { class: "nav-label" }, p.group);
    links[p.id] = h("a", { href: `#/${p.id}`, onclick: () => setMenu(false) }, icon(p.icon), p.label, navBadges[p.id] || null);
    return links[p.id];
  }));
  const themeLabel = () => (document.documentElement.dataset.theme === "dark" ? "淺色主題" : "深色主題");
  const themeBtn = h("button", { type: "button", onclick: () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("cd-ops-theme", next);
    themeBtn.textContent = themeLabel();
  } }, themeLabel());
  const side = h("aside", { class: "side", id: "side" }, brand(), nav,
    h("div", { class: "side-foot" },
      h("div", { class: "who" }, h("div", { class: "avatar", "aria-hidden": "true" }, op.username[0]), h("div", {}, h("b", {}, op.displayName || op.username), h("span", {}, ROLE[op.role]))),
      h("div", { class: "side-actions" }, themeBtn, h("button", { type: "button", onclick: logout }, "登出"))));
  const title = h("h1", { tabindex: -1 });
  const desc = h("p");
  const tools = h("div", { class: "tools" });
  const fresh = h("span", { class: "fresh faint" });
  const stale = h("div");
  const content = h("div", { class: "stack content" });
  const menu = h("button", { type: "button", class: "btn menu-btn", "aria-label": "開啟選單", "aria-controls": "side", "aria-expanded": "false", onclick: () => setMenu(!shell.classList.contains("open")) }, "☰");
  const main = h("main", { class: "main", id: "main" },
    h("header", { class: "topbar" }, h("div", { class: "topbar-l" }, menu, h("div", {}, title, desc)),
      h("div", { class: "tools" }, tools,
        state.session.writes ? null : h("span", { class: "pill warn tip", tabindex: 0, title: "正式環境的修改已停用。營運台自身的紀錄仍可編輯。" }, "唯讀模式"),
        fresh, btn("重新整理", () => current?.reload(), { title: "重新載入此頁資料" }))),
    stale, content);
  const shell = h("div", { class: "shell" }, h("a", { class: "skip", href: "#main", onclick: (e) => { e.preventDefault(); title.focus(); } }, "跳到內容"), side, h("div", { class: "scrim", onclick: () => setMenu(false) }), main);
  function setMenu(open) {
    shell.classList.toggle("open", open);
    menu.setAttribute("aria-expanded", String(open));
    if (open) side.querySelector("a.active, a")?.focus();
  }
  shell.addEventListener("keydown", (e) => { if (e.key === "Escape" && shell.classList.contains("open")) { setMenu(false); menu.focus(); } });
  mount(root, shell);
  ui = { links, title, desc, tools, content, badge, ticketsBadge, communityBadge, fresh, stale };
  setBadge(state.session.unread);
  pollBadge();
}

function tickFresh() {
  if (!ui || !current?.at) return;
  const s = Math.round((Date.now() - current.at) / 1000);
  ui.fresh.textContent = s < 10 ? "剛剛更新" : s < 60 ? `${s} 秒前更新` : `${Math.floor(s / 60)} 分鐘前更新`;
}

async function route() {
  if (!ui) return;
  const { id, params } = parseHash();
  const page = PAGES.find((p) => p.id === id && (!p.when || p.when(state.session))) || PAGES.find((p) => p.id === "overview");
  for (const [k, a] of Object.entries(ui.links)) {
    a.classList.toggle("active", k === page.id);
    if (k === page.id) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
  document.querySelectorAll("dialog").forEach((d) => d.remove());
  ui.title.textContent = page.label;
  ui.desc.textContent = page.desc;
  document.title = `${page.label} · CacheDeep 營運台`;
  mount(ui.tools);
  mount(ui.stale);
  ui.fresh.textContent = "";
  window.scrollTo(0, 0);
  const my = ++seq;
  const alive = () => my === seq && Boolean(ui);
  const ctx = {
    params: { ...params },
    soft: false,
    at: 0,
    auto: 0,
    alive,
    show: (...nodes) => { if (alive()) mount(ui.content, nodes); },
    tools: (...nodes) => { if (alive()) mount(ui.tools, nodes); },
    setParams: (patch, reset) => {
      if (!alive()) return;
      const next = reset ? { ...patch } : { ...ctx.params, ...patch };
      ctx.params = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== "" && v != null && v !== false).map(([k, v]) => [k, String(v)]));
      history.replaceState(null, "", `#/${page.id}${qs(ctx.params)}`);
    },
    go: (to, p = {}) => { location.hash = `#/${to}${qs(p)}`; },
    reload: () => render(true),
    badge: pollBadge,
  };
  current = ctx;
  let mod, running = null, again = false;
  async function render(soft, background) {
    if (!alive()) return;
    if (running) { again = true; return running; }
    running = (async () => {
      ctx.soft = soft;
      if (!soft) mount(ui.content, skeleton(2));
      const y = window.scrollY;
      try {
        mod ||= await import(`./pages/${page.page || page.id}.js?v=eco-log-01`);
        state.background = Boolean(background);
        let run;
        try { run = mod.default(ctx); } finally { state.background = false; }
        await run;
        if (!alive()) return;
        mount(ui.stale);
        ctx.at = Date.now();
        tickFresh();
        if (soft) window.scrollTo(0, y);
      } catch (e) {
        if (!alive()) return;
        if (!e.code && !e.status) console.error(e);
        if (soft && ctx.at) mount(ui.stale, h("div", { class: "banner warn stale", role: "status" }, h("div", { class: "grow" }, `更新失敗，畫面顯示的是先前的資料。${e.code || e.status ? e.message : ""}`), btn("重試", () => render(true), { sm: true })));
        else mount(ui.content, errorBox(e, () => render(false)));
      }
    })();
    await running;
    running = null;
    if (again) { again = false; await render(true); }
  }
  ctx.tick = () => { if (ctx.auto && ctx.at && Date.now() - ctx.at >= ctx.auto) render(true, true); };
  await render(false);
}

state.onAuthLost = () => loginView("登入已逾時，請重新登入");
window.addEventListener("hashchange", route);
setInterval(() => {
  tickFresh();
  if (!ui || document.hidden) return;
  if (!document.querySelector("dialog") && !document.activeElement?.matches("input, textarea, select")) current?.tick();
}, 5000);
setInterval(() => { if (ui && !document.hidden) pollBadge(); }, 60000);
window.addEventListener("unhandledrejection", (e) => { if (e.reason?.code !== "cancelled") toast(e.reason?.message || "發生未預期的錯誤", "bad"); });

async function boot() {
  try {
    state.session = await api("/session");
  } catch (e) {
    if (e.status === 401) {
      const b = await api("/bootstrap").catch(() => null);
      return loginView("", b?.ready !== false);
    }
    return mount(root, h("div", { class: "boot" }, errorBox(e, boot)));
  }
  if (state.session.needsTotp) return totpGate();
  buildShell();
  await route();
}
boot();
