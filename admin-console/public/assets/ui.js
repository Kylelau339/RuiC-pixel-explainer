export const state = { session: null, onAuthLost: () => {}, background: false };

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") Object.assign(el.style, v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = Boolean(v);
    else if (k === "disabled") el.disabled = Boolean(v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function mount(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

const STATUS_TEXT = { 401: "請重新登入", 403: "權限不足", 404: "找不到資料", 413: "內容過大", 429: "請求過於頻繁，請稍後再試", 500: "伺服器發生錯誤", 502: "內部服務暫時無法使用", 503: "服務暫時無法使用", 504: "伺服器回應逾時" };

export async function api(path, { method = "GET", body, signal, background = state.background, timeout } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET" && state.session) headers["X-CSRF-Token"] = state.session.csrf;
  if (background && method === "GET") headers["X-CD-Background"] = "1";
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort("timeout"), timeout || (method === "GET" ? 30000 : 120000));
  signal?.addEventListener("abort", () => ctl.abort("cancel"));
  let res;
  try {
    res = await fetch(`/admin/api${path}`, { method, headers, credentials: "same-origin", signal: ctl.signal, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    const err = new Error(ctl.signal.reason === "timeout" ? "連線逾時，請重試" : navigator.onLine === false ? "目前沒有網路連線" : "無法連線到伺服器，請檢查網路後重試");
    err.code = ctl.signal.reason === "cancel" ? "cancelled" : "network";
    throw err;
  } finally { clearTimeout(timer); }
  let data = null;
  try { data = await res.json(); } catch { /* non-json */ }
  if (!res.ok) {
    if (res.status === 401 && path !== "/login" && state.session) state.onAuthLost();
    const err = new Error(data?.message || STATUS_TEXT[res.status] || `請求失敗（${res.status}）`);
    err.code = data?.error;
    err.status = res.status;
    err.data = data || {};
    throw err;
  }
  return data;
}

export const errorText = (e) => (e?.code || e?.status ? e.message : "畫面載入時發生錯誤，請重新整理");
export const idemKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

/** Sends a mutation, asking for the operator's verification when the server requires it. */
const OVERRIDES = { last_channel: "force", pass_hold: "force", unlocked_ratio: "confirmUnlocked", workspace_shared: "force" };
export async function act(path, { method = "POST", body = {} } = {}) {
  try {
    return await api(path, { method, body });
  } catch (e) {
    const flag = OVERRIDES[e.code];
    if (flag && !body[flag]) {
      if (flag === "force" && e.code === "last_channel" && !can("owner")) throw e;
      if (!(await confirmBox("需要再次確認", e.message, { ok: "仍然執行", danger: true }))) throw Object.assign(new Error("已取消"), { code: "cancelled" });
      return act(path, { method, body: { ...body, [flag]: true } });
    }
    if (e.code !== "step_up_required") throw e;
    const totp = e.data.method === "totp";
    return new Promise((resolve, reject) => {
      let result;
      const d = formDialog("驗證身分", [totp
        ? { k: "totp", label: "兩步驗證碼", required: true, span: 2, inputmode: "numeric", autocomplete: "one-time-code", hint: "輸入驗證器上的 6 位數字。同一組驗證碼只能使用一次。" }
        : { k: "confirmPassword", label: "營運密碼", type: "password", required: true, span: 2, autocomplete: "current-password" }],
      async (v) => {
        try { result = await api(path, { method, body: { ...body, ...v } }); } catch (x) {
          if (OVERRIDES[x.code] && !body[OVERRIDES[x.code]]) { result = { retry: x }; return; }
          if (["invalid_totp", "confirm_failed", "step_up_required", "totp_reused", "rate_limited", "too_many_attempts"].includes(x.code) || x.status === 429) throw x;
          result = { failed: x };
        }
      }, { ok: "驗證並執行" });
      d.el.addEventListener("close", async () => {
        if (result === undefined) return reject(Object.assign(new Error("已取消"), { code: "cancelled" }));
        if (result?.failed) return reject(result.failed);
        if (result?.retry) {
          const x = result.retry;
          if (!(await confirmBox("需要再次確認", x.message, { ok: "仍然執行", danger: true }))) return reject(Object.assign(new Error("已取消"), { code: "cancelled" }));
          return act(path, { method, body: { ...body, [OVERRIDES[x.code]]: true } }).then(resolve, reject);
        }
        resolve(result);
      });
    });
  }
}

export const qs = (o) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== "" && v != null && v !== false) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const can = (role) => {
  const rank = { viewer: 1, operator: 2, owner: 3 };
  return (rank[state.session?.operator.role] || 0) >= rank[role];
};
export const live = () => Boolean(state.session?.writes);

/* formatting */
export const usd = (v, d = 2) => (v == null || !Number.isFinite(Number(v)) ? "—" : `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`);
export const int = (v) => (v == null ? "—" : Math.round(v).toLocaleString("en-US"));
export const dec = (v, d = 2) => (v == null ? "—" : Number(v).toLocaleString("en-US", { maximumFractionDigits: d }));
export const deep = (v) => `${dec(v, 2)} Deep`;
export const pct = (v, d = 1) => (v == null ? "—" : `${(v * 100).toFixed(d)}%`);
export const compact = (v) => (v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : int(v));
export const bytes = (v) => (v >= 2 ** 30 ? `${(v / 2 ** 30).toFixed(1)} GB` : `${(v / 2 ** 20).toFixed(0)} MB`);
const fmt = new Intl.DateTimeFormat("zh-HK", { timeZone: "Asia/Hong_Kong", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
export const time = (v) => {
  if (!v) return "—";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "—";
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
};
export const ago = (v) => {
  if (!v) return "從未";
  const s = (Date.now() - new Date(v).getTime()) / 1000;
  if (s < 0) return time(v);
  if (s < 60) return "剛剛";
  if (s < 3600) return `${Math.floor(s / 60)} 分鐘前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小時前`;
  return `${Math.floor(s / 86400)} 天前`;
};
export const duration = (s) => {
  if (s == null) return "—";
  const d = Math.floor(s / 86400), hr = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d} 天 ${hr} 小時` : hr ? `${hr} 小時 ${m} 分` : `${m} 分`;
};
export const toLocalInput = (iso) => (iso ? new Date(new Date(iso).getTime() + 8 * 3600e3).toISOString().slice(0, 16) : "");
export const fromLocalInput = (v) => (v ? new Date(`${v}:00+08:00`).toISOString() : null);
export const money = (v, d) => h("span", { class: `num ${v < 0 ? "neg" : ""}` }, usd(v, d));
export const signed = (v, d) => h("span", { class: `num ${v < 0 ? "neg" : v > 0 ? "pos" : ""}` }, usd(v, d));
export const latencyClass = (s) => (s == null ? "" : s <= 50 ? "ok" : s < 91 ? "warn" : "bad");

const fmtS = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Hong_Kong", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
export const timeSec = (v) => (v ? `${time(v).slice(0, 10)} ${fmtS.format(new Date(v))}` : "—");
export const hm = (v) => time(v).slice(11);
export const until = (v) => {
  if (!v) return "—";
  const s = (new Date(v).getTime() - Date.now()) / 1000;
  return s <= 0 ? "已到期" : `${duration(s)}後`;
};
export const uptimeTone = (v) => (v == null ? "" : v >= 0.99 ? "ok" : v >= 0.95 ? "warn" : "bad");
export const toneClass = (t) => ({ ok: "pos", warn: "warnc", bad: "neg" }[t] || "");
export const delta = (cur, prev, invert) => {
  if (prev == null || cur == null) return null;
  const d = cur - prev;
  if (Math.abs(d) < 0.005) return h("span", { class: "faint" }, "與上期持平");
  const good = invert ? d < 0 : d > 0;
  return h("span", { class: good ? "pos" : "neg" }, `${d > 0 ? "▲" : "▼"} ${usd(Math.abs(d))}`, h("span", { class: "faint" }, " 較上期"));
};

/* components */
export const pill = (text, tone = "", title) => h("span", { class: `pill ${tone}`, title }, text);
export const dot = (tone) => h("span", { class: `dot ${tone || ""}` });
export const banner = (tone, ...c) => h("div", { class: `banner ${tone}`, role: tone === "bad" ? "alert" : null }, h("div", {}, ...c));
export const unfinished = (title, text) => h("span", { class: "pill warn tip", title: text, tabindex: 0, "aria-label": `未完成：${title}。${text}` }, `未完成 · ${title}`);
export const empty = (text = "暫無資料", action) => h("div", { class: "empty" }, h("div", {}, text), action ? h("div", { class: "empty-a" }, action) : null);
export const key = (label, k) => h("span", {}, label, h("span", { class: "tech mono" }, k));
export const skeleton = (n = 2) => Array.from({ length: n }, () => h("div", { class: "skeleton" }));
export const errorBox = (e, retry) => h("div", { class: "errbox", role: "alert" }, h("b", {}, "載入失敗"), h("span", {}, errorText(e)), retry ? btn("重試", retry, { sm: true }) : null);
export const link = (text, onclick) => h("button", { type: "button", class: "link", onclick: (e) => { e.stopPropagation(); onclick(e); } }, text);
export const href = (text, to, cls) => h("a", { href: to, class: cls }, text);
export function download(text, path) {
  const url = () => `/admin/api${typeof path === "function" ? path() : path}`;
  const a = h("a", { class: "btn", href: url(), download: "", onclick: () => { a.href = url(); } }, text);
  return a;
}

export function card(title, body, { sub, actions, flush, cls = "" } = {}) {
  return h("section", { class: `card ${cls}` },
    title ? h("div", { class: "card-h" }, h("div", {}, h("h3", {}, title), sub ? h("div", { class: "sub" }, sub) : null), actions ? h("div", { class: "row" }, actions) : null) : null,
    flush ? body : h("div", { class: "card-b" }, body));
}

export function kpi(label, value, hint, tone = "", { to, onclick, active, tip } = {}) {
  const inner = [h("div", { class: "label" }, label, tip ? h("span", { class: "tip", title: tip, "aria-label": tip }, "ⓘ") : null), h("div", { class: `value ${tone}` }, value), hint ? h("div", { class: "hint" }, hint) : null];
  if (to) return h("a", { class: "card kpi link-card", href: to }, inner);
  if (onclick) return h("button", { type: "button", class: `card kpi link-card ${active ? "on" : ""}`, "aria-pressed": String(Boolean(active)), onclick }, inner);
  return h("div", { class: "card kpi" }, inner);
}

export function kv(pairs) {
  return h("dl", { class: "kv" }, pairs.filter(Boolean).map(([k, v]) => [h("dt", {}, k), h("dd", {}, v ?? "—")]));
}
export const mini = (items) => h("div", { class: "mini", style: { gridTemplateColumns: `repeat(${Math.min(items.length, 4)}, minmax(0, 1fr))` } }, items.map(([l, v]) => h("div", {}, h("span", { class: "ml" }, l), h("b", {}, v))));

export function busy(b, on, label) {
  if (on) {
    b.dataset.label = b.textContent;
    b.classList.add("busy");
    b.disabled = true;
    if (label) b.textContent = label;
  } else {
    b.classList.remove("busy");
    if (label && b.dataset.label != null) b.textContent = b.dataset.label;
    b.disabled = false;
  }
}

export function btn(label, onclick, { tone = "", sm, role, live: isLive, title, disabled, busyLabel, aria } = {}) {
  if (role && !can(role)) return null;
  const locked = isLive && !state.session?.writes;
  const b = h("button", {
    type: "button", class: `btn ${tone} ${sm ? "sm" : ""}`, disabled: disabled || locked, "aria-label": aria,
    title: locked ? "唯讀模式：尚未開放寫入正式環境" : title,
    onclick: async (e) => {
      e.stopPropagation();
      busy(b, true, busyLabel);
      try { await onclick(e); } catch (err) { if (err.code !== "cancelled") toast(errorText(err), "bad"); } finally { busy(b, false, busyLabel); b.disabled = Boolean(disabled || locked); }
    },
  }, label);
  return b;
}

/**
 * cols: [{t, f, r, cls, sort (key or fn), act, hide}]
 * opts.sort: {key, dir, onSort} for server sorting; otherwise columns with a sort fn sort locally.
 */
export function table(cols, rows, { onRow, emptyText, emptyAction, sort, dense } = {}) {
  if (!rows?.length) return empty(emptyText, emptyAction);
  cols = cols.filter(Boolean);
  const wrap = h("div", { class: "table-wrap" });
  let local = { k: null, dir: "desc" };
  const draw = () => {
    let list = rows;
    if (!sort && local.k) {
      const c = cols.find((x) => x.t === local.k);
      const d = local.dir === "asc" ? 1 : -1;
      list = [...rows].sort((a, b) => { const by = c.local || c.sort, x = by(a) ?? "", y = by(b) ?? ""; return (x < y ? -1 : x > y ? 1 : 0) * d; });
    }
    const head = cols.map((c) => {
      const cls = `${c.r || c.act ? "r" : ""} ${c.hide ? "hide-sm" : ""}`;
      if (!c.sort || (sort ? typeof c.sort !== "string" : typeof (c.local || c.sort) !== "function")) return h("th", { class: cls, scope: "col" }, c.t);
      const on = sort ? sort.key === c.sort : local.k === c.t;
      const dir = sort ? sort.dir : local.dir;
      return h("th", { class: cls, scope: "col", "aria-sort": on ? (dir === "asc" ? "ascending" : "descending") : "none" },
        h("button", { type: "button", class: "th-sort", onclick: () => {
          const next = on && dir === "desc" ? "asc" : "desc";
          if (sort) sort.onSort(c.sort, next); else { local = { k: c.t, dir: next }; draw(); }
        } }, c.t, h("span", { class: "arrow", "aria-hidden": "true" }, on ? (dir === "asc" ? "↑" : "↓") : "↕")));
    });
    const body = list.map((row) => h("tr", { class: onRow ? "clickable" : "", onclick: onRow ? (e) => { if (!e.target.closest("button,a,input,select,label")) onRow(row); } : null },
      cols.map((c, i) => {
        let v = c.f(row);
        if (i === 0 && onRow) v = h("button", { type: "button", class: "rowlink", onclick: (e) => { e.stopPropagation(); onRow(row); } }, v);
        return h("td", { class: `${c.r || c.act ? "r" : ""} ${c.act ? "act" : ""} ${c.hide ? "hide-sm" : ""} ${c.cls || ""}`, "data-l": typeof c.t === "string" ? c.t : "" }, h("div", { class: "cell" }, v));
      })));
    mount(wrap, h("table", { class: dense ? "dense" : "" }, h("thead", {}, h("tr", {}, head)), h("tbody", {}, body)));
  };
  draw();
  return wrap;
}

export function pager(total, page, size, go, onSize) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1 && (!onSize || total <= 25)) return null;
  return h("div", { class: "pager" }, h("span", {}, `共 ${int(total)} 筆 · 第 ${page} / ${pages} 頁`),
    h("div", { class: "row" },
      onSize ? select([[25, "每頁 25"], [50, "每頁 50"], [100, "每頁 100"]], size, (v) => onSize(Number(v)), { "aria-label": "每頁筆數" }) : null,
      btn("上一頁", () => go(page - 1), { sm: true, disabled: page <= 1 }), btn("下一頁", () => go(page + 1), { sm: true, disabled: page >= pages })));
}

/** Client-side search and paging for small in-memory lists. */
export function localList(rows, render, { match, placeholder = "搜尋…", size = 20, filters } = {}) {
  let q = "", p = 1;
  const out = h("div");
  const draw = () => {
    const list = q ? rows.filter((r) => match(r).toLowerCase().includes(q.toLowerCase())) : rows;
    const pages = Math.max(1, Math.ceil(list.length / size));
    p = Math.min(p, pages);
    mount(out, render(list.slice((p - 1) * size, p * size)), pager(list.length, p, size, (n) => { p = n; draw(); }));
  };
  draw();
  return h("div", {}, h("div", { class: "filters" }, search("", (v) => { q = v; p = 1; draw(); }, placeholder), filters), out);
}

export function seg(options, value, onChange, label) {
  return h("div", { class: "seg", role: "group", "aria-label": label }, options.map(([v, l]) => h("button", { type: "button", class: v === value ? "on" : "", "aria-pressed": String(v === value), onclick: () => onChange(v) }, l)));
}

export const RANGES = [["today", "今日"], ["24h", "24 小時"], ["7d", "7 天"], ["30d", "30 天"], ["mtd", "本月"], ["all", "全部"]];
export const rangeLabel = (r) => RANGES.find(([k]) => k === r)?.[1] || r;

export function tabs(items, value, onChange) {
  const el = h("div", { class: "tabs", role: "tablist" }, items.filter(Boolean).map(([v, l]) => h("button", { type: "button", role: "tab", "aria-selected": String(v === value), class: v === value ? "on" : "", onclick: () => onChange(v) }, l)));
  requestAnimationFrame(() => { const on = el.querySelector(".on"); if (on && el.scrollWidth > el.clientWidth) el.scrollLeft = on.offsetLeft - 16; });
  return el;
}

/** Tabbed page body: switches immediately and loads the content inside. */
export function tabView(ctx, items, render) {
  const ids = items.filter(Boolean).map(([v]) => v);
  let cur = ids.includes(ctx.params.tab) ? ctx.params.tab : ids[0];
  const bar = h("div");
  const panel = h("div", { class: "stack", role: "tabpanel" });
  let n = 0;
  const load = async (soft) => {
    const my = ++n;
    if (!soft) mount(panel, skeleton(1));
    try {
      const content = await render(cur);
      if (my === n && ctx.alive()) mount(panel, content);
    } catch (e) { if (my === n) mount(panel, errorBox(e, () => load())); }
  };
  const draw = () => mount(bar, tabs(items, cur, (t) => { if (t === cur) return; cur = t; ctx.setParams({ tab: t }, true); draw(); load(); }));
  draw();
  ctx.show(bar, panel);
  return load(ctx.soft);
}

export function select(options, value, onChange, attrs = {}) {
  const s = h("select", { ...attrs, onchange: onChange ? (e) => onChange(e.target.value) : null }, options.map((o) => h("option", { value: o[0], disabled: o[2] }, o[1])));
  s.value = value ?? "";
  return s;
}

export function search(value, onChange, placeholder = "搜尋…") {
  let t;
  return h("input", { type: "search", value: value || "", placeholder, "aria-label": placeholder, oninput: (e) => { clearTimeout(t); t = setTimeout(() => onChange(e.target.value), 300); } });
}

export function toggle(checked, onChange, { disabled, label } = {}) {
  return h("label", { class: `switch ${disabled ? "off" : ""}` }, h("input", { type: "checkbox", role: "switch", checked, disabled, "aria-label": label, onchange: (e) => onChange(e.target.checked, e.target) }), h("i"));
}

export function bar(parts, lg) {
  return h("div", { class: `bar ${lg ? "lg" : ""}` }, parts.map(([w, color]) => h("i", { style: { width: `${Math.max(0, Math.min(100, w * 100))}%`, background: color || "var(--c1)" } })));
}

export function toast(msg, tone = "ok") {
  const host = document.getElementById("toasts");
  const t = h("div", { class: `toast ${tone}`, role: tone === "bad" ? "alert" : "status" }, msg);
  host.append(t);
  if (host.showPopover) {
    try { if (host.matches(":popover-open")) host.hidePopover(); host.showPopover(); } catch { /* ignore */ }
  }
  setTimeout(() => { t.remove(); if (!host.children.length && host.hidePopover) try { host.hidePopover(); } catch { /* ignore */ } }, tone === "bad" ? 7000 : 3500);
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast("已複製"); } catch { toast("無法複製，請手動選取", "bad"); }
}
export function saveText(name, text) {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "text/plain" })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/**
 * Server-backed list with URL-persisted filters, stale-response protection and inline errors.
 */
export function listView(ctx, { path, defaults, filters, render, sortKey, size = 50, onData }) {
  const base = { ...defaults, page: 1, limit: size, ...(sortKey ? { sort: sortKey, dir: "desc" } : {}) };
  const f = { ...base };
  for (const k of Object.keys(base)) if (ctx.params[k] != null) f[k] = typeof base[k] === "number" ? Number(ctx.params[k]) || base[k] : ctx.params[k];
  const bar = h("div", { class: "filters" });
  const out = h("div", { class: "list-out" }, skeleton(1));
  const errSlot = h("div");
  let ctl, data;
  const persist = () => ctx.setParams(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === base[k] ? "" : v])));
  const set = (patch, redraw = true) => {
    Object.assign(f, { page: 1 }, patch);
    persist();
    if (redraw) drawBar(); else clear.hidden = !dirty();
    return load();
  };
  const dirty = () => Object.keys(defaults).some((k) => f[k] !== defaults[k]);
  const clear = btn("清除篩選", () => set({ ...defaults }), { tone: "ghost", sm: true });
  const drawBar = () => { clear.hidden = !dirty(); mount(bar, filters(f, set, data), clear); };
  async function load() {
    ctl?.abort();
    const my = (ctl = new AbortController());
    out.classList.add("loading");
    out.setAttribute("aria-busy", "true");
    mount(errSlot);
    try {
      const d = await api(`${path}${qs(f)}`, { signal: my.signal });
      if (my !== ctl) return;
      const first = !data;
      data = d;
      if (first) drawBar();
      onData?.(d, f, set);
      const sort = sortKey ? { key: f.sort, dir: f.dir, onSort: (k, dir) => set({ sort: k, dir }, false) } : undefined;
      mount(out, render(d, f, sort), pager(d.total, f.page, f.limit, (p) => { set({ page: p }, false); root.scrollIntoView({ block: "start" }); }, (n) => set({ limit: n }, false)));
    } catch (e) {
      if (my !== ctl || e.code === "cancelled") return;
      if (!data) mount(out);
      mount(errSlot, errorBox(e, load));
    } finally {
      if (my === ctl) { out.classList.remove("loading"); out.removeAttribute("aria-busy"); }
    }
  }
  const root = h("div", { class: "card" }, bar, errSlot, out);
  drawBar();
  return { el: root, load, f, set, redraw: drawBar };
}

/* dialogs */
let dlgId = 0;
export function dialog(title, body, { footer, wide, drawer } = {}) {
  const id = `dlg-${++dlgId}`;
  const d = h("dialog", { class: drawer ? "drawer" : wide ? "wide" : "", "aria-labelledby": id });
  const close = () => { if (d.open) d.close(); d.remove(); };
  append(d, [h("div", { class: "dlg-h" }, h("h3", { id }, title), h("button", { type: "button", class: "btn ghost sm", "aria-label": "關閉", onclick: close }, "✕")), h("div", { class: "dlg-b" }, body), footer ? h("div", { class: "dlg-f" }, footer) : null]);
  d.addEventListener("close", () => d.remove());
  if (drawer) d.addEventListener("click", (e) => { if (e.target === d) close(); });
  document.body.append(d);
  d.showModal();
  const first = d.querySelector(".dlg-b input:not([type=hidden]):not([type=file]):not(:disabled), .dlg-b select:not(:disabled), .dlg-b textarea:not(:disabled)") || d.querySelector(".dlg-f .btn");
  first?.focus({ preventScroll: true });
  return { el: d, close, body: d.querySelector(".dlg-b") };
}

export function confirmBox(title, text, { ok = "確認", danger } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { done = true; resolve(v); d.close(); };
    const d = dialog(title, typeof text === "string" ? h("p", {}, text) : text, { footer: [h("button", { type: "button", class: "btn", onclick: () => finish(false) }, "取消"), h("button", { type: "button", class: `btn ${danger ? "danger solid" : "primary"}`, onclick: () => finish(true) }, ok)] });
    d.el.addEventListener("close", () => { if (!done) resolve(false); });
  });
}

/** Confirms, runs, toasts and refreshes. */
export async function confirmRun(title, text, run, { ok, danger, done = "已完成", after } = {}) {
  if (!(await confirmBox(title, text, { ok: ok || title, danger }))) return false;
  try { await run(); } catch (e) { if (e.code === "cancelled") return false; throw e; }
  toast(done);
  await after?.();
  return true;
}

export function diffList(rows) {
  return h("div", { class: "diff" }, rows.map(([l, a, b]) => h("div", {}, h("span", {}, l), h("span", { class: "old" }, a ?? "—"), h("span", { "aria-hidden": "true" }, "→"), h("b", {}, b ?? "—"))));
}

const shown = (f, v) => {
  if (f.type === "select" && v === "") return f.options.find((o) => String(o[0]) === "")?.[1] ?? "（空白）";
  if (v == null || v === "") return "（空白）";
  if (f.type === "checkbox") return v ? "開啟" : "關閉";
  if (f.type === "select") return f.options.find((o) => String(o[0]) === String(v))?.[1] ?? v;
  if (f.type === "multi") return v.length ? v.map((x) => f.options.find((o) => String(o[0]) === String(x))?.[1] ?? x).join("、") : "（無）";
  if (f.type === "datetime-local") return time(v);
  if (f.type === "password") return "••••••";
  return String(v);
};

/**
 * fields: [{k, label, type, value, options, hint, required, min, max, step, placeholder, span, section, when(values), disabled, onChange(v, api)}]
 * review: (values, changes) => ({ note, rows }) or true. Shows an old → new step before submitting.
 */
export function formDialog(title, fields, submit, { ok = "儲存", intro, wide, extra, review, danger, preview, create } = {}) {
  const inputs = {};
  const err = h("div", { class: "err", role: "alert" });
  const sections = new Map();
  for (const f of fields.filter(Boolean)) {
    let input;
    const common = { disabled: Boolean(f.disabled), required: f.required && !f.disabled };
    if (f.type === "select") input = select(f.options, f.value, null, common);
    else if (f.type === "textarea") input = h("textarea", { ...common, value: f.value ?? "", placeholder: f.placeholder, rows: f.rows || 3, class: f.mono ? "mono" : "" });
    else if (f.type === "checkbox") input = h("input", { type: "checkbox", checked: f.value, disabled: Boolean(f.disabled) });
    else if (f.type === "multi") {
      const set = new Set((f.value || []).map(String));
      input = h("div", { class: "row", role: "group", "aria-label": f.label }, f.options.map(([v, l]) => h("label", { class: "check" }, h("input", { type: "checkbox", value: v, checked: set.has(String(v)), disabled: Boolean(f.disabled) }), l)));
    } else input = h("input", { ...common, type: f.type || "text", value: f.value ?? "", placeholder: f.placeholder, min: f.min, max: f.max, step: f.step ?? (f.type === "number" ? "any" : null), inputmode: f.inputmode, autocomplete: f.autocomplete || (f.type === "password" ? "new-password" : "off") });
    input.dataset.k = f.k;
    const style = f.span === 2 ? { gridColumn: "1 / -1" } : null;
    const hint = typeof f.disabled === "string" ? f.disabled : f.hint;
    const lab = h("span", {}, f.label, f.required ? h("i", { class: "req", "aria-hidden": "true" }, " *") : null);
    const node = f.type === "checkbox"
      ? h("div", { class: "field", style }, h("label", { class: "check" }, input, f.label), hint ? h("small", {}, hint) : null)
      : h(f.type === "multi" ? "div" : "label", { class: "field", style }, lab, input, hint ? h("small", {}, hint) : null);
    inputs[f.k] = { f, input, node };
    const sec = f.section || "";
    if (!sections.has(sec)) sections.set(sec, []);
    sections.get(sec).push(node);
  }
  const read = ({ f, input }) => {
    if (f.type === "checkbox") return input.checked;
    if (f.type === "multi") return [...input.querySelectorAll("input:checked")].map((i) => (f.numeric ? Number(i.value) : i.value));
    if (f.type === "number") return input.value === "" ? null : Number(input.value);
    if (f.type === "datetime-local") return fromLocalInput(input.value);
    return input.value;
  };
  const values = () => Object.fromEntries(Object.entries(inputs).filter(([, x]) => !x.f.disabled && !x.node.hidden).map(([k, x]) => [k, read(x)]));
  const all = () => Object.fromEntries(Object.entries(inputs).map(([k, x]) => [k, read(x)]));
  const set = (k, v) => {
    const x = inputs[k];
    if (!x) return;
    if (x.f.type === "checkbox") x.input.checked = Boolean(v);
    else if (x.f.type === "multi") x.input.querySelectorAll("input").forEach((i) => { i.checked = (v || []).map(String).includes(i.value); });
    else x.input.value = v ?? "";
  };
  const setOptions = (k, options, v) => { const x = inputs[k]; x.f.options = options; mount(x.input, options.map((o) => h("option", { value: o[0] }, o[1]))); x.input.value = v ?? options[0]?.[0] ?? ""; };
  const formApi = { set, values: all, setOptions, inputs };
  const initial = all();
  const prev = preview ? h("div", { class: "preview" }) : null;
  const sync = () => {
    const v = all();
    for (const x of Object.values(inputs)) if (x.f.when) { x.node.hidden = !x.f.when(v); if (x.f.required) x.input.required = !x.node.hidden; }
    if (prev) mount(prev, preview(v));
  };
  const grid = [...sections].map(([name, nodes]) => (name ? h("fieldset", { class: "fsec" }, h("legend", {}, name), h("div", { class: "cols" }, nodes)) : h("div", { class: "cols" }, nodes)));
  const editPane = h("div", { class: "form" }, intro, extra ? extra(formApi) : null, grid, prev);
  const reviewPane = h("div", { class: "form", hidden: true });
  const form = h("form", { class: "form", onsubmit: (e) => { e.preventDefault(); go(); }, oninput: (e) => { const x = inputs[e.target.dataset.k]; if (x?.f.onChange) x.f.onChange(read(x), formApi); sync(); } }, editPane, reviewPane, err, h("button", { type: "submit", hidden: true }));
  sync();
  let reviewing = false;
  const okBtn = h("button", { type: "button", class: `btn ${review ? "primary" : danger ? "danger solid" : "primary"}`, onclick: () => form.requestSubmit() }, review ? "下一步" : ok);
  const cancel = h("button", { type: "button", class: "btn", onclick: () => (reviewing ? back() : d.close()) }, "取消");
  const d = dialog(title, form, { wide, footer: [cancel, okBtn] });
  const idem = idemKey();
  function back() {
    reviewing = false; editPane.hidden = false; reviewPane.hidden = true;
    cancel.textContent = "取消"; okBtn.textContent = "下一步"; okBtn.className = "btn primary";
  }
  async function go() {
    err.textContent = "";
    const v = values();
    if (review && !reviewing) {
      const changes = Object.entries(v).filter(([k, x]) => JSON.stringify(x) !== JSON.stringify(initial[k]) && !inputs[k].f.noreview).map(([k, x]) => [inputs[k].f.label, shown(inputs[k].f, initial[k]), shown(inputs[k].f, x)]);
      let r;
      try { r = typeof review === "function" ? await review(v, changes) : {}; } catch (e) { err.textContent = e.message; return; }
      if (r === false) return;
      if (create && !r?.summary && !r?.rows) r = { ...r, summary: Object.entries(v).filter(([k]) => !inputs[k].f.noreview).map(([k, x]) => [inputs[k].f.label, shown(inputs[k].f, x)]) };
      const rows = r?.rows || changes;
      mount(reviewPane, h("b", {}, r?.summary ? "請確認以下內容" : "請確認以下變更"), r?.summary ? kv(r.summary) : rows.length ? diffList(rows) : h("p", { class: "muted" }, "沒有欄位變更"), r?.note ? banner(r.tone || (danger ? "bad" : "warn"), r.note) : null, r?.extra);
      reviewing = true; editPane.hidden = true; reviewPane.hidden = false;
      cancel.textContent = "返回修改"; okBtn.textContent = ok; okBtn.className = `btn ${danger || r?.danger ? "danger solid" : "primary"}`;
      okBtn.focus();
      return;
    }
    busy(okBtn, true, "處理中…");
    try {
      const keep = await submit(v, idem);
      if (keep !== false) d.close();
    } catch (e) {
      if (e.code !== "cancelled") {
        if (reviewing && e.status >= 400 && e.status < 500) { back(); okBtn.dataset.label = "下一步"; }
        err.textContent = e.constructor === Error && !e.code ? e.message : errorText(e);
      }
    } finally {
      busy(okBtn, false, "處理中…");
    }
  }
  return d;
}

/** Only the fields whose value changed. */
export function changed(next, prev) {
  return Object.fromEntries(Object.entries(next).filter(([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify(prev[k] ?? null)));
}

/* charts */
const NS = "http://www.w3.org/2000/svg";
export function s(tag, attrs, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  for (const c of kids) el.append(c);
  return el;
}

function niceTicks(min, max, count = 4) {
  if (min === max) max = min + 1;
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => x >= raw);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v / step) * step);
  return { lo, hi, ticks, step };
}

/**
 * series: [{k, l, c, type: "bar"|"line"}]
 */
export function chart(rows, series, { x = (r) => r.day?.slice(5), height = 220, fmt = (v) => usd(v), axis, domain, label = "圖表" } = {}) {
  const vals = rows.flatMap((r) => series.map((se) => r[se.k])).filter((v) => v != null && Number.isFinite(v));
  if (!rows.length || !vals.length || (!domain && vals.every((v) => v === 0))) return empty("此期間沒有資料");
  const bars = series.filter((se) => se.type !== "line");
  const lines = series.filter((se) => se.type === "line");
  const { lo, hi, ticks, step } = domain ? niceTicks(domain[0], domain[1]) : niceTicks(Math.min(0, ...vals), Math.max(0, ...vals));
  const axisFmt = axis || ((v) => fmt(v, step < 1 ? (step < 0.1 ? 2 : 1) : 0));
  const plot = h("div", { class: "chart-plot", style: { height: `${height}px` } });
  const tip = h("div", { class: "chart-tip", hidden: true });
  let lastW = 0;
  const draw = () => {
    const W = Math.round(plot.clientWidth);
    if (W < 120 || W === lastW) return;
    lastW = W;
    const H = height, B = 24, T = 10;
    const L = Math.max(...ticks.map((t) => String(axisFmt(t)).length)) * 6.6 + 12;
    const R = 8;
    const pw = W - L - R, ph = H - B - T;
    const py = (v) => T + (1 - (v - lo) / (hi - lo)) * ph;
    const gw = pw / rows.length;
    const cx = (i) => L + gw * i + gw / 2;
    const svg = s("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": label });
    for (const t of ticks) svg.append(s("line", { x1: L, x2: W - R, y1: py(t), y2: py(t), class: t === 0 ? "zero" : "gridline" }), s("text", { x: L - 8, y: py(t) + 4, "text-anchor": "end" }, axisFmt(t)));
    const hover = s("rect", { x: 0, y: T, width: gw, height: ph, class: "hover", visibility: "hidden" });
    svg.append(hover);
    if (bars.length) {
      const bw = Math.max(1, Math.min(16, (gw * 0.8) / bars.length));
      rows.forEach((r, i) => bars.forEach((se, j) => {
        const v = r[se.k] || 0;
        if (!v) return;
        const y0 = py(0), y1 = py(v);
        svg.append(s("rect", { x: cx(i) - (bw * bars.length) / 2 + j * bw, y: Math.min(y0, y1), width: Math.max(1, bw - (bw > 3 ? 1 : 0)), height: Math.max(1, Math.abs(y1 - y0)), rx: bw > 4 ? 2 : 0, fill: se.c }));
      }));
    }
    for (const se of lines) {
      let d = "", pen = false;
      rows.forEach((r, i) => {
        const v = r[se.k];
        if (v == null) { pen = false; return; }
        d += `${pen ? "L" : "M"}${cx(i).toFixed(1)},${py(v).toFixed(1)}`;
        if (!pen && rows[i + 1]?.[se.k] == null) svg.append(s("circle", { cx: cx(i), cy: py(v), r: 2.5, fill: se.c }));
        pen = true;
      });
      svg.append(s("path", { d, fill: "none", stroke: se.c, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    }
    const every = Math.max(1, Math.ceil(rows.length / Math.max(2, Math.floor(pw / 64))));
    rows.forEach((r, i) => { if (i % every === 0) svg.append(s("text", { x: Math.min(W - 20, Math.max(L + 14, cx(i))), y: H - 6, "text-anchor": "middle" }, x(r))); });
    const show = (e) => {
      const bx = svg.getBoundingClientRect();
      const i = Math.max(0, Math.min(rows.length - 1, Math.floor((e.clientX - bx.left - L) / gw)));
      const r = rows[i];
      hover.setAttribute("x", L + gw * i); hover.setAttribute("visibility", "visible");
      mount(tip, h("b", {}, r.label || x(r)), series.map((se) => h("div", {}, h("i", { style: { background: se.c } }), se.l, h("span", {}, r[se.k] == null ? "—" : fmt(r[se.k])))));
      tip.hidden = false;
      const tw = tip.offsetWidth;
      tip.style.left = `${Math.max(0, Math.min(W - tw, cx(i) + 12 + tw > W ? cx(i) - tw - 12 : cx(i) + 12))}px`;
    };
    svg.addEventListener("pointermove", show);
    svg.addEventListener("pointerdown", show);
    svg.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") { tip.hidden = true; hover.setAttribute("visibility", "hidden"); } });
    mount(plot, svg, tip);
  };
  new ResizeObserver(draw).observe(plot);
  return h("div", { class: "chart-wrap" }, plot, series.length > 1 ? h("div", { class: "legend" }, series.map((se) => h("span", {}, h("i", { class: se.type === "line" ? "ln" : "", style: { background: se.c } }), se.l))) : null);
}

export function icon(path) {
  const svg = s("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" });
  svg.append(s("path", { d: path }));
  return svg;
}
