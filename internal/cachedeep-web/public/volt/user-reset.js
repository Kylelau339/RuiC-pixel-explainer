import { resetPassword } from "./console-api.js?v=prelaunch-01";

const COPY = {
  en: {
    title: "Reset your password",
    ask: (e) => `Create a new password for ${e}?`,
    go: "Reset password",
    wait: "Resetting…",
    done: "Your new password is below. Copy it and sign in.",
    fail: "This reset link is invalid or has expired. Request a new one from the sign-in page.",
    net: "Could not reach the server. Try again.",
    back: "Go to sign in",
  },
  "zh-Hant": {
    title: "重設密碼",
    ask: (e) => `要為 ${e} 產生新密碼嗎？`,
    go: "重設密碼",
    wait: "正在重設…",
    done: "新密碼如下，請複製後登入。",
    fail: "此重設連結無效或已過期，請回到登入頁重新申請。",
    net: "無法連線到伺服器，請再試一次。",
    back: "前往登入",
  },
  "zh-Hans": {
    title: "重置密码",
    ask: (e) => `要为 ${e} 生成新密码吗？`,
    go: "重置密码",
    wait: "正在重置…",
    done: "新密码如下，请复制后登录。",
    fail: "此重置链接无效或已过期，请回到登录页重新申请。",
    net: "无法连接到服务器，请再试一次。",
    back: "前往登录",
  },
};

function lang() {
  let stored = "";
  try { stored = localStorage.getItem("cachedeep-lang") || ""; } catch { /* ignore */ }
  if (COPY[stored]) return stored;
  const nav = navigator.language || "";
  if (nav.startsWith("zh")) return /tw|hk|mo|hant/i.test(nav) ? "zh-Hant" : "zh-Hans";
  return nav.startsWith("en") ? "en" : "zh-Hant";
}

const l = lang();
const c = COPY[l];
const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
const email = q.get("email") || "";
const token = q.get("token") || "";
history.replaceState(null, "", location.pathname);

document.documentElement.lang = l;
document.title = `${c.title} · CacheDeep`;
$("title").textContent = c.title;
$("go").textContent = c.go;
$("back").textContent = c.back;

function finish(text) {
  $("msg").textContent = text;
  $("go").hidden = true;
  $("back").hidden = false;
}

if (!email || !token) {
  finish(c.fail);
} else {
  $("msg").textContent = c.ask(email);
  $("go").hidden = false;
  $("go").addEventListener("click", async () => {
    $("go").disabled = true;
    $("msg").textContent = c.wait;
    try {
      const r = await resetPassword({ email, token });
      const pw = r?.data;
      if (typeof pw === "string" && pw) {
        $("pw").textContent = pw;
        $("pw").hidden = false;
        finish(c.done);
      } else {
        finish(c.fail);
      }
    } catch (err) {
      if (err?.status && err.status < 500 && err.status !== 429) {
        finish(c.fail);
      } else {
        $("msg").textContent = c.net;
        $("go").disabled = false;
      }
    }
  });
}
