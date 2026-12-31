/**
 * User console inbox badge — fetches /api/user/inbox (Admin BFF).
 * Opt-in only: wire with
 *   <script type="module" src="/volt/inbox-badge.js"></script>
 * Never default to localhost/loopback on public hosts — that triggers Chrome
 * 「裝置上的應用程式 / Apps on device」(Local Network Access) prompts.
 */
function isLoopbackOrPrivateHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  if (!h || h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "0.0.0.0") {
    return true;
  }
  if (h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  return false;
}

/** Resolve Admin BFF base. Empty = skip network (mock off). */
function resolveAdminBff() {
  const explicit = typeof window !== "undefined" ? String(window.CD_ADMIN_BFF || "").trim() : "";
  let pageHost = "";
  try {
    pageHost = location.hostname;
  } catch {
    pageHost = "";
  }
  const pageIsLocal = isLoopbackOrPrivateHost(pageHost);

  if (explicit) {
    try {
      const u = new URL(explicit, pageIsLocal ? "http://localhost" : "https://cachedeep.com");
      // Public site must never call loopback/private BFF (Chrome LNA / Apps-on-device).
      if (!pageIsLocal && isLoopbackOrPrivateHost(u.hostname)) return "";
      return explicit.replace(/\/$/, "");
    } catch {
      return "";
    }
  }
  // Local page only: default mock BFF.
  if (pageIsLocal) return "http://localhost:8787";
  return "";
}

const BFF = resolveAdminBff();
const USER_ID = typeof window !== "undefined" ? window.CD_USER_ID || "1" : "1";

function ensureBadge() {
  let el = document.getElementById("cdInboxBadge");
  if (el) return el;
  const nav = document.querySelector(".volt-topbar_nav");
  if (!nav) return null;
  el = document.createElement("a");
  el.id = "cdInboxBadge";
  el.href = "#inbox";
  el.className = "cd-inbox-badge";
  el.hidden = true;
  el.style.cssText =
    "display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border:1.5px solid #000;border-radius:999px;background:#c4f041;font-size:13px;text-decoration:none;color:inherit;font-variation-settings:'wght' 600;";
  el.innerHTML = `通知 <span data-count>0</span>`;
  nav.insertBefore(el, nav.firstChild);
  return el;
}

function ensureInboxPanel(messages) {
  let panel = document.getElementById("cdInboxPanel");
  if (!panel) {
    const shell = document.querySelector(".volt-page_shell");
    if (!shell) return;
    panel = document.createElement("section");
    panel.id = "cdInboxPanel";
    panel.className = "volt-card";
    panel.style.cssText =
      "margin:20px 0;padding:16px 18px;border:1.5px solid color-mix(in srgb,#000 16%,transparent);background:#fff;";
    panel.innerHTML = `<h2 style="margin:0 0 10px;font-size:18px;">收件匣</h2><ul id="cdInboxList" style="margin:0;padding:0;list-style:none;"></ul>`;
    const hero = document.querySelector(".cd-console_hero");
    if (hero?.nextSibling) shell.insertBefore(panel, hero.nextSibling);
    else shell.appendChild(panel);
  }
  const list = panel.querySelector("#cdInboxList");
  list.innerHTML = "";
  if (!messages.length) {
    list.innerHTML = `<li style="color:#6b6b6b;font-size:14px;">目前沒有通知（mock）。</li>`;
    return;
  }
  messages.forEach((m) => {
    const li = document.createElement("li");
    li.style.cssText =
      "padding:10px 0;border-bottom:1px solid color-mix(in srgb,#000 12%,transparent);";
    li.innerHTML = `<strong>${m.title}</strong><div style="font-size:14px;margin-top:4px;">${m.body}</div>`;
    list.appendChild(li);
  });
}

async function boot() {
  if (!BFF) return; // production without public BFF: no loopback fetch
  const badge = ensureBadge();
  if (!badge) return;
  try {
    const res = await fetch(`${BFF}/api/user/inbox?user_id=${encodeURIComponent(USER_ID)}`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    const unread = Number(data.unread || 0);
    badge.hidden = false;
    badge.querySelector("[data-count]").textContent = String(unread);
    ensureInboxPanel(data.data || []);
  } catch {
    badge.hidden = true;
  }
}

boot();
