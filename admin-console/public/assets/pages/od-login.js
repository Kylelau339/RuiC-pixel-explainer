import { act, api, banner, btn, copy, dialog, errorText, h, mount, pill } from "../ui.js";
import { WORKSPACE_ROLE, WORKSPACE_TYPE, countdownText, pctText } from "../quota-display.js";

const ACTIVE = new Set(["starting", "waiting", "listing", "choose", "saving"]);
const LOGIN_GAP_MS = 20_000;
let lastLoginAt = 0;

export const accountTitle = (a) => (a.channelId ? `${a.label} · 渠道 ${a.channelId}` : a.label);

/** Connects an upstream account to OpenDesign with a device login run by the server. */
export function odLoginDialog(a, od, done, opts = {}) {
  const base = `/accounts/${a.id}/od-quota`;
  const body = h("div", { class: "stack" });
  let cur = null, poll = null, clock = null, shown = "", closed = false, busy = false, reported = false, opened = false;

  const stop = () => { clearTimeout(poll); clearInterval(clock); poll = clock = null; };
  const path = () => `${base}/login/${cur.loginId}`;
  const report = (dismissed = closed) => {
    if (reported) return;
    reported = true;
    done(`已連接，即時剩餘 ${pctText(cur.quota?.remainingPct)}`, { dismissed });
  };
  /** Ends a login whose dialog is gone, or reports one that finished meanwhile. */
  function abandon() {
    if (!cur?.loginId) return;
    if (cur.state === "done") report(true);
    else if (ACTIVE.has(cur.state)) {
      const at = path();
      const settle = async (v) => {
        for (let i = 0; v.state === "saving" && i < 40; i++) {
          await new Promise((r) => setTimeout(r, 1000));
          v = await api(at, { background: true });
        }
        if (v.state === "done") { cur = v; report(true); }
      };
      api(at, { method: "DELETE", body: {} }).then(settle).catch(() => {});
    }
  }

  async function waitLoginGap(until = lastLoginAt ? lastLoginAt + LOGIN_GAP_MS : 0) {
    const wait = Math.max(0, until - Date.now());
    if (!wait) return;
    mount(body, h("p", { class: "muted" }, `請稍候 ${Math.ceil(wait / 1000)} 秒再開始下一個登入…`));
    await new Promise((r) => setTimeout(r, wait + 200));
  }

  const cancelled = () => Object.assign(new Error("已取消"), { code: "cancelled" });
  function release() {
    if (!reported) opts.onCancel?.();
  }

  async function startLogin() {
    for (let i = 0; i < 3; i++) {
      await waitLoginGap();
      if (gone()) throw cancelled();
      try {
        const v = await act(`${base}/login`);
        lastLoginAt = Date.now();
        return v;
      } catch (e) {
        if (e.code !== "od_login_cooldown") throw e;
        const retryAt = e.data?.retryAt ? Date.parse(e.data.retryAt) : Date.now() + LOGIN_GAP_MS;
        lastLoginAt = retryAt - LOGIN_GAP_MS;
        await waitLoginGap(retryAt);
      }
    }
    throw Object.assign(new Error("請稍候片刻再開始新的登入"), { code: "od_login_cooldown" });
  }

  async function start() {
    stop();
    cur = await startLogin();
    gone();
    if (closed) return abandon();
    shown = "";
    render();
    schedule();
  }

  /** Route changes drop dialogs without a close event. */
  function gone() {
    if (!closed && !d.el.isConnected) shut();
    return closed;
  }

  function schedule() {
    clearTimeout(poll);
    if (gone()) return;
    if (closed || !cur || !ACTIVE.has(cur.state)) return;
    poll = setTimeout(async () => {
      if (gone()) return;
      if (busy) return schedule();
      try {
        const v = await api(path(), { background: true });
        if (!closed && !d.el.isConnected) { cur = v; gone(); return; }
        if (closed) { if (!busy && v.state === "done") { cur = v; report(true); } return; }
        cur = v; render();
      } catch (e) {
        if (e.status === 404) { cur = { state: "expired", error: { text: e.message } }; render(); return; }
      }
      schedule();
    }, cur.state === "choose" ? 5000 : 2000);
  }

  async function finish(workspaceId) {
    busy = true;
    try {
      cur = await act(`${path()}/finish`, { body: { workspaceId } });
      shown = "";
      render();
    } catch (e) {
      if (e.code === "cancelled") return;
      cur = await api(path()).catch(() => cur);
      shown = "";
      render(errorText(e));
    } finally {
      busy = false;
      if (gone()) { abandon(); release(); }
      else schedule();
    }
  }

  const timer = () => {
    const t = h("b", { class: "num", "aria-live": "off" }, countdownText(cur.expiresAt));
    clearInterval(clock);
    clock = setInterval(() => { t.textContent = countdownText(cur.expiresAt); }, 1000);
    return t;
  };

  function intro() {
    const saved = od.profiles || [];
    let pick;
    mount(body,
      opts.sequence ? h("p", { class: "muted sm-t" }, `依序連接，還剩 ${opts.remaining} 個帳號。請用這個渠道所屬的 OpenDesign 帳號核准。`) : null,
      h("p", {}, `將「${accountTitle(a)}」連接到 OpenDesign 後，營運台每 ${od.intervalMinutes} 分鐘讀取一次實際剩餘額度。`),
      h("ol", { class: "od-steps" },
        h("li", {}, "驗證營運身分後，取得 OpenDesign 登入連結與驗證碼。"),
        h("li", {}, "在 OpenDesign 頁面以這個上游帳號登入並核准。"),
        h("li", {}, "選擇工作區，憑證會加密保存在伺服器。")),
      a.liveQuota?.connected ? banner("info", "完成後會取代目前的 OpenDesign 登入。") : null,
      h("div", { class: "row" }, btn("開始登入", start, { tone: "primary", busyLabel: "準備中" })),
      saved.length ? h("details", {}, h("summary", { class: "sm-t muted" }, "使用伺服器上已保存的憑證"),
        h("div", { class: "row", style: { marginTop: "8px" } },
          pick = h("select", { "aria-label": "已保存的憑證" }, saved.map((p) => h("option", { value: p.name }, [p.name, p.account, p.workspace].filter(Boolean).join(" · ")))),
          btn("連接", async () => {
            const r = await act(base, { body: { odProfile: pick.value } });
            d.close();
            done(r.state === "live" ? `已連接，即時剩餘 ${pctText(r.remainingPct)}` : r.state === "error" ? `已連接，但讀取失敗：${r.error?.text || "請稍後再試"}` : "已連接，稍後會自動讀取", { dismissed: false });
          }, { sm: true }))) : null);
  }

  function render(problem) {
    if (closed) return;
    const key = JSON.stringify([cur.state, cur.error?.code, cur.listError, cur.workspaces?.length]);
    if (key === shown && !problem) return;
    shown = key;
    clearInterval(clock);
    const s = cur.state;
    if (s === "done") {
      stop();
      report(false);
      d.close();
      return;
    }
    if (s === "starting") return mount(body, h("p", { class: "muted" }, "正在向 OpenDesign 取得登入連結…"));
    if (s === "waiting") {
      if (!opened && cur.url) {
        opened = true;
        window.open(cur.url, "od-login", "noopener,noreferrer");
      }
      return mount(body,
        opts.sequence ? h("p", { class: "muted sm-t" }, `依序連接，還剩 ${opts.remaining} 個帳號。請登入「${accountTitle(a)}」所屬的 OpenDesign 帳號。`) : null,
        h("p", {}, "請開啟下方連結，以這個上游帳號的 OpenDesign 身分登入並核准。核准後此視窗會自動繼續。"),
        h("div", { class: "od-code" },
          h("span", { class: "faint sm-t" }, "驗證碼"),
          h("div", { class: "row" }, h("b", { class: "mono od-code-v" }, cur.code), btn("複製", () => copy(cur.code), { sm: true })),
          h("span", { class: "sm-t muted" }, "剩餘時間 ", timer())),
        h("div", { class: "row" },
          h("a", { class: "btn primary", href: cur.url, target: "_blank", rel: "noopener noreferrer" }, "開啟 OpenDesign 登入頁"),
          btn("複製連結", () => copy(cur.url))),
        h("p", { class: "mono faint od-url" }, cur.url),
        h("p", { class: "muted sm-t", role: "status" }, "正在等待核准…"));
    }
    if (s === "listing" || s === "saving") return mount(body, h("p", { class: "muted", role: "status" }, s === "listing" ? "已核准，正在讀取工作區…" : "正在確認額度並保存…"));
    if (s === "choose") {
      const list = cur.workspaces;
      const err = problem || cur.error?.text;
      const head = [banner("ok", cur.account ? `已登入 OpenDesign：${cur.account}` : "已登入 OpenDesign"), err ? banner("bad", err) : null];
      if (cur.listError) {
        const input = h("input", { "aria-label": "工作區編號", placeholder: "工作區編號", autocomplete: "off" });
        return mount(body, ...head,
          banner("warn", `暫時無法列出工作區（${cur.listError}）。`),
          h("div", { class: "row" }, btn("重新讀取工作區", async () => { busy = true; try { cur = await act(`${path()}/workspaces`); shown = ""; render(); } finally { busy = false; if (gone()) { abandon(); release(); } } }, { tone: "primary" })),
          h("label", { class: "field" }, h("span", {}, "或手動輸入工作區編號"), input),
          h("div", { class: "row" }, btn("使用此工作區", () => finish(input.value.trim()), { busyLabel: "確認中" })));
      }
      const first = list.find((w) => !w.sharedWith.length) || list[0];
      const radios = list.map((w) => h("input", { type: "radio", name: "od-ws", value: w.id, checked: w.id === first.id }));
      return mount(body, ...head,
        h("p", {}, list.length > 1 ? "此帳號有多個工作區，請選擇要讀取額度的一個。" : "請確認要讀取額度的工作區。"),
        h("div", { class: "od-ws", role: "radiogroup", "aria-label": "工作區" }, list.map((w, i) => h("label", { class: "od-ws-i" }, radios[i],
          h("span", { class: "stack", style: { gap: "2px" } },
            h("span", { class: "row" }, h("b", {}, w.name), pill(WORKSPACE_TYPE[w.type] || w.type), w.role ? pill(WORKSPACE_ROLE[w.role]) : null),
            w.sharedWith.length ? h("span", { class: "sm-t warnc" }, `已連接到「${w.sharedWith.join("、")}」`) : null)))),
        h("div", { class: "row" }, btn("連接此工作區", () => finish(radios.find((r) => r.checked).value), { tone: "primary", busyLabel: "確認中" }),
          h("span", { class: "faint sm-t" }, "請在 ", timer(), " 內完成")));
    }
    stop();
    mount(body, banner(s === "cancelled" ? "info" : "bad", cur.error?.text || "登入未完成"),
      h("div", { class: "row" }, btn("重新開始", start, { tone: "primary", busyLabel: "準備中" })));
  }

  const d = dialog(`連接 OpenDesign · ${accountTitle(a)}`, body);
  function shut() {
    if (closed) return;
    closed = true;
    stop();
    if (busy) return;
    abandon();
    release();
  }
  d.el.addEventListener("close", shut);
  if (opts.autoStart) start().catch((e) => {
    if (closed) return;
    if (e.code === "cancelled") { d.close(); return; }
    mount(body, banner("bad", errorText(e)), h("div", { class: "row" }, btn("重新開始", start, { tone: "primary", busyLabel: "準備中" })));
  });
  else intro();
  return d;
}
