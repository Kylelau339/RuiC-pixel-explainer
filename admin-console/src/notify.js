import { HttpError, bad, redact, str } from "./util.js";

export const RULE_KEYS = ["stale", "low", "od_credential", "channel_down", "service_down", "probe", "errors", "latency", "host", "heal", "payments", "concurrency", "holidays", "campaigns"];
export const DEFAULT_RULES = { email: true, ...Object.fromEntries(RULE_KEYS.map((k) => [k, true])), cooldownHours: 12, errorRate: 0.1, latencySeconds: 90 };

/** The rule that owns an open alert, derived from its key. */
export function ruleOfAlert(key) {
  const [head, rest] = String(key).split(":");
  const fixed = { chan: "channel_down", svc: "service_down", probe: "probe", errors: "errors", latency: "latency", disk: "host", memory: "host", concurrency: "concurrency", paystatus: "payments", paytoken: "payments", refund: "payments" };
  if (fixed[head]) return fixed[head];
  if (rest == null) return null;
  if (["channel_missing", "channel_down", "kimi_down"].includes(head)) return "channel_down";
  if (head === "od_credential") return "od_credential";
  return head === "low_confidence" || head === "od_quota" ? "stale" : "low";
}

export function createNotify({ cfg, store }) {
  const db = store.db;
  const rules = () => ({ ...DEFAULT_RULES, ...store.doc("notifyRules", {}) });

  async function send(to, subject, text, idem) {
    if (!cfg.resendKey) return "no_mail_key";
    if (!cfg.writes) return "held_readonly";
    try {
      const res = await fetch(cfg.resendUrl, {
        method: "POST",
        headers: { Authorization: `Bearer ${cfg.resendKey}`, "Content-Type": "application/json", ...(idem ? { "Idempotency-Key": idem } : {}) },
        body: JSON.stringify({ from: cfg.resendFrom, to: [to], subject, text }),
        signal: AbortSignal.timeout(10000),
      });
      return res.ok ? "sent" : `failed_${res.status}`;
    } catch (e) {
      return `failed_${redact(e.message).slice(0, 40)}`;
    }
  }

  async function push({ key, level = "info", title, body = "", mail = false, force = false, link = "", cooldownHours }) {
    const r = rules();
    if (!force) {
      const last = db.prepare("SELECT id, at, delivery FROM notifications WHERE key = ? ORDER BY at DESC LIMIT 1").get(key);
      if (last && Date.now() - last.at < (cooldownHours || r.cooldownHours) * 36e5) {
        const undelivered = last.delivery.startsWith("failed") || last.delivery === "held_readonly";
        if (!undelivered || !mail || !r.email || !cfg.writes || Date.now() - last.at < 10 * 60e3) return null;
        const delivery = await send(cfg.alertTo, `[CacheDeep] ${title}`, `${body}\n\n${cfg.publicUrl}/${link}`);
        db.prepare("UPDATE notifications SET delivery = ?, at = ? WHERE id = ?").run(delivery, Date.now(), last.id);
        return { id: last.id, delivery };
      }
    }
    const delivery = mail && r.email ? await send(cfg.alertTo, `[CacheDeep] ${title}`, `${body}\n\n${cfg.publicUrl}/${link}`) : "inbox";
    const res = db.prepare("INSERT INTO notifications(at, key, level, title, body, delivery, link) VALUES (?, ?, ?, ?, ?, ?, ?)").run(Date.now(), key, level, title, body, delivery, link);
    return { id: Number(res.lastInsertRowid), delivery };
  }

  /** Tracks open conditions and sends one recovery notice when a condition clears. */
  async function conditions(active) {
    const open = store.doc("alerts", {});
    const next = {};
    for (const a of active) {
      next[a.key] = open[a.key] || { title: a.title, since: Date.now(), link: a.link || "", mail: a.mail !== false };
      await push({ mail: true, ...a });
    }
    const r = rules();
    for (const [key, prev] of Object.entries(open)) {
      const rule = ruleOfAlert(key);
      if (rule && !r[rule]) continue;
      if (!next[key]) await push({ key: `${key}:ok`, level: "success", title: `已恢復：${prev.title}`, link: prev.link, mail: prev.mail !== false, force: true });
    }
    store.putDoc("alerts", next);
  }

  function audience(users, input) {
    const kind = input.audience;
    let list;
    if (kind === "user") list = users.filter((u) => u.id === Number(input.userId));
    else if (kind === "group") list = users.filter((u) => u.group === input.group);
    else if (kind === "all") list = users;
    else throw bad("invalid_audience", "請選擇收件對象");
    const seen = new Set();
    return list.filter((u) => u.status === "active" && u.role < 10 && /@/.test(u.email || "") && !seen.has(u.email.toLowerCase()) && seen.add(u.email.toLowerCase()));
  }

  const stale = store.doc("broadcasts", []);
  if (stale.some((b) => !b.done)) store.putDoc("broadcasts", stale.map((b) => (b.done ? b : { ...b, done: true, interrupted: true })));

  async function broadcast(users, input, by) {
    const subject = str(input.subject, 120);
    const text = str(input.text, 5000);
    if (!subject || !text) throw bad("content_required", "請填寫主旨與內容");
    const to = audience(users, input);
    if (!to.length) throw bad("no_recipients", "沒有符合條件且有電子郵件的客戶");
    if (!cfg.resendKey) throw new HttpError(503, "no_mail_key", "尚未設定寄信金鑰");
    const rec = { id: `mail_${Date.now()}`, at: new Date().toISOString(), by, subject, audience: input.audience, total: to.length, sent: 0, failed: 0, done: false };
    const persist = () => store.updateDoc("broadcasts", [], (xs) => [rec, ...xs.filter((x) => x.id !== rec.id)].slice(0, 50));
    persist();
    (async () => {
      for (const u of to) {
        const r = await send(u.email, subject, text, `${input.idempotencyKey || rec.id}:${u.id}`);
        if (r === "sent") rec.sent++; else rec.failed++;
        persist();
        await new Promise((ok) => setTimeout(ok, 550));
      }
      rec.done = true;
      persist();
    })().catch(() => { Object.assign(rec, { done: true, interrupted: true }); try { persist(); } catch {} });
    return rec;
  }

  return {
    rules,
    saveRules(patch) {
      const next = rules();
      for (const k of ["email", ...RULE_KEYS]) if (k in patch) next[k] = Boolean(patch[k]);
      if (patch.cooldownHours != null) next.cooldownHours = Math.min(168, Math.max(1, Number(patch.cooldownHours) || 12));
      if (patch.errorRate != null) next.errorRate = Math.min(1, Math.max(0.01, Number(patch.errorRate) || 0.1));
      if (patch.latencySeconds != null) next.latencySeconds = Math.min(600, Math.max(10, Number(patch.latencySeconds) || 90));
      store.putDoc("notifyRules", next);
      return next;
    },
    push,
    conditions,
    audience,
    broadcast,
    broadcasts: () => store.doc("broadcasts", []),
    list(limit = 100) {
      return db.prepare("SELECT * FROM notifications ORDER BY id DESC LIMIT ?").all(limit).map((n) => ({ ...n, read: Boolean(n.read) }));
    },
    unread: () => db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE read = 0").get().n,
    markRead: (nid) => (nid ? db.prepare("UPDATE notifications SET read = 1 WHERE id = ?").run(Number(nid)) : db.prepare("UPDATE notifications SET read = 1 WHERE read = 0").run()),
    target: () => ({ to: cfg.alertTo, mailConfigured: Boolean(cfg.resendKey), live: cfg.writes }),
  };
}
