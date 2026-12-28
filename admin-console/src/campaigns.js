import { amount } from "./actions.js";
import { HttpError, bad, id, iso, str } from "./util.js";

/**
 * Scheduled promotions. Starting one applies its effects to the live pricing and
 * site config; ending it restores what was there before.
 */
export function createCampaigns({ cfg, store, ledger, actions, notify }) {
  const list = () => store.doc("campaigns", []);
  const save = (xs) => store.putDoc("campaigns", xs);

  function normalize(input, prev = {}) {
    const name = str(input.name ?? prev.name, 80);
    if (!name) throw bad("name_required", "請填寫活動名稱");
    const startsAt = iso(input.startsAt ?? prev.startsAt);
    const endsAt = iso(input.endsAt ?? prev.endsAt);
    if (!startsAt || !endsAt || endsAt <= startsAt) throw bad("invalid_window", "請設定有效的開始與結束時間");
    const e = input.effects ?? prev.effects ?? {};
    const effects = {
      peakRatio: e.peakRatio != null && e.peakRatio !== "" ? amount(e.peakRatio, { min: 0.01, max: 2, label: "尖峰倍率" }) : null,
      offPeakRatio: e.offPeakRatio != null && e.offPeakRatio !== "" ? amount(e.offPeakRatio, { min: 0.01, max: 2, label: "離峰倍率" }) : null,
      promoRatio: e.promoRatio != null && e.promoRatio !== "" ? amount(e.promoRatio, { min: 0.01, max: 2, label: "優惠倍率" }) : null,
      cacheHitFree: e.cacheHitFree == null || e.cacheHitFree === "" ? null : Boolean(e.cacheHitFree),
      welcomeDeep: e.welcomeDeep != null && e.welcomeDeep !== "" ? amount(e.welcomeDeep, { min: 0.1, max: 100, label: "Welcome Deep" }) : null,
      badge: str(e.badge, 40),
      showBadge: e.showBadge == null ? Boolean(str(e.badge, 40)) : Boolean(e.showBadge),
      announcementZh: str(e.announcementZh, 600),
      announcementEn: str(e.announcementEn, 600),
    };
    return { name, startsAt, endsAt, effects, notes: str(input.notes ?? prev.notes, 1000) };
  }

  const find = (xs, cid) => {
    const c = xs.find((x) => x.id === cid);
    if (!c) throw new HttpError(404, "not_found", "找不到活動");
    return c;
  };
  const now = () => new Date().toISOString();
  const tell = (n) => (notify.rules().campaigns ? notify.push(n) : null);

  function current() {
    const pricing = ledger.conf("pricing.json", {}) || {};
    const site = ledger.conf("site.json", {}) || {};
    return {
      peakRatio: pricing.standard?.peak?.group_ratio,
      offPeakRatio: pricing.standard?.off_peak?.group_ratio,
      promoRatio: pricing.promo?.group_ratio,
      campaign: pricing.active_campaign ? { name: pricing.active_campaign.name, badge: pricing.active_campaign.badge_label } : null,
      cacheHitFree: Boolean(site.promo?.cacheHitFree),
      welcomeDeep: site.welcome_deep,
      announcement: site.announcement || null,
    };
  }

  function create(input, by) {
    const c = { id: id("cmp"), ...normalize(input), status: "draft", createdBy: by, createdAt: now(), before: null, error: null };
    save([c, ...list()]);
    return c;
  }

  function update(cid, input) {
    const xs = list();
    const c = find(xs, cid);
    if (!["draft", "scheduled", "failed"].includes(c.status)) throw bad("not_editable", "只有草稿或排程中的活動可以修改");
    Object.assign(c, normalize(input, c));
    // An edited campaign must be reviewed and scheduled again.
    c.status = "draft"; c.error = null;
    save(xs);
    return c;
  }

  function schedule(cid, on = true) {
    const xs = list();
    const c = find(xs, cid);
    if (on) {
      if (!["draft", "failed"].includes(c.status)) throw bad("invalid_state", "只有草稿可以排程");
      if (Date.parse(c.endsAt) <= Date.now()) throw bad("invalid_window", "結束時間已過");
      c.status = "scheduled";
      c.error = null;
    } else {
      if (c.status !== "scheduled") throw bad("invalid_state", "活動不在排程狀態");
      c.status = "draft";
    }
    save(xs);
    return c;
  }

  function remove(cid) {
    const xs = list();
    const c = find(xs, cid);
    if (["active", "starting", "ending"].includes(c.status)) throw bad("active_campaign", "請先結束進行中的活動");
    save(xs.filter((x) => x.id !== cid));
    return { id: cid };
  }

  const badgeOf = (c) => ({ name: c.name, badge: c.effects.badge || c.name });
  const annOf = (e) => ({ enabled: true, text_zh: e.announcementZh, text_en: e.announcementEn, link: "", severity: "success" });
  const hasAnn = (e) => Boolean(e.announcementZh || e.announcementEn);
  const annKey = (a) => JSON.stringify([Boolean(a?.enabled), a?.text_zh || "", a?.text_en || "", a?.link || "", a?.severity || "info"]);
  const sameAnn = (a, b) => annKey(a) === annKey(b);
  const showsBadge = (e) => e.showBadge ?? true;

  /** Restores only the values that still hold what this campaign set. */
  async function restore(c) {
    const e = c.effects, b = c.before || {}, cur = current();
    const p = {}, s = {}, kept = [];
    const ratio = (key, field) => {
      if (e[key] == null || b[key] == null) return;
      if (cur[key] === e[key]) p[field] = b[key];
      else if (cur[key] !== b[key]) kept.push(key);
    };
    ratio("peakRatio", "peak"); ratio("offPeakRatio", "offPeak"); ratio("promoRatio", "promo");
    if (showsBadge(e) && cur.campaign?.name === c.name) p.campaign = b.campaign || null;
    if (e.cacheHitFree != null) {
      if (cur.cacheHitFree === e.cacheHitFree) { if (b.cacheHitFree !== cur.cacheHitFree) s.cacheHitFree = b.cacheHitFree; }
      else if (cur.cacheHitFree !== b.cacheHitFree) kept.push("cacheHitFree");
    }
    if (e.welcomeDeep != null && b.welcomeDeep != null) {
      if (cur.welcomeDeep === e.welcomeDeep) s.welcomeDeep = b.welcomeDeep;
      else if (cur.welcomeDeep !== b.welcomeDeep) kept.push("welcomeDeep");
    }
    if (hasAnn(e)) {
      const prev = b.announcement || { enabled: false, text_zh: "", text_en: "" };
      const link = String(prev.link || "").trim();
      const restored = { ...prev, link: /^(https:\/\/[^/\\]|\/(?![/\\]))/.test(link) && !/[\s\\]/.test(link) ? link : "" };
      if (sameAnn(cur.announcement, annOf(e))) s.announcement = restored;
      else if (!sameAnn(cur.announcement, restored)) kept.push("announcement");
    }
    // The sidecar saves its files before syncing New API, so a retry must resend values that already look restored.
    const pricingFailed = Boolean(ledger.conf("pricing.json", {})?.billing_hook?.last_error);
    const siteFailed = Boolean(ledger.conf("site.json", {})?.billing_hook?.last_error);
    const usesPricing = e.peakRatio != null || e.offPeakRatio != null || e.promoRatio != null;
    if (e.cacheHitFree != null && s.cacheHitFree == null && (siteFailed || c.pending?.site)) s.cacheHitFree = cur.cacheHitFree;
    if (Object.keys(p).length || (usesPricing && (pricingFailed || c.pending?.pricing))) {
      c.pending = { ...c.pending, pricing: true };
      await actions.setPricing(p);
      c.pending.pricing = false;
    }
    if (Object.keys(s).length) {
      c.pending = { ...c.pending, site: true };
      await actions.setSite(s);
      c.pending.site = false;
    }
    delete c.pending;
    return kept;
  }

  async function start(cid) {
    const xs = list();
    const c = find(xs, cid);
    if (!["draft", "scheduled"].includes(c.status)) throw bad("invalid_state", "活動不在可開始的狀態");
    if (Date.parse(c.endsAt) <= Date.now()) throw bad("invalid_window", "結束時間已過");
    if (xs.some((x) => ["active", "starting", "ending"].includes(x.status))) throw bad("campaign_conflict", "同一時間只能有一個進行中的活動");
    c.before = current();
    c.status = "starting";
    c.startedAt = now();
    save(xs);
    const e = c.effects;
    try {
      const p = {};
      if (showsBadge(e)) p.campaign = badgeOf(c);
      if (e.peakRatio != null) p.peak = e.peakRatio;
      if (e.offPeakRatio != null) p.offPeak = e.offPeakRatio;
      if (e.promoRatio != null) p.promo = e.promoRatio;
      if (Object.keys(p).length) await actions.setPricing(p);
      const s = {};
      if (e.cacheHitFree != null) s.cacheHitFree = e.cacheHitFree;
      if (e.welcomeDeep != null) s.welcomeDeep = e.welcomeDeep;
      if (hasAnn(e)) s.announcement = annOf(e);
      if (Object.keys(s).length) await actions.setSite(s);
    } catch (err) {
      c.error = err.message;
      try { await restore(c); c.status = "failed"; } catch (rerr) { c.status = "ending"; c.attempts = 1; c.retryAt = Date.now() + 60e3; c.error = `${err.message}；回復失敗：${rerr.message}`; }
      save(xs);
      await tell({ key: `cmp:${c.id}:fail`, level: "critical", title: `活動開始失敗：${c.name}`, body: c.error, mail: true, force: true, link: "#/pricing?tab=campaigns" });
      throw err;
    }
    c.status = "active";
    c.error = null;
    save(xs);
    await tell({ key: `cmp:${c.id}:start`, title: `活動已開始：${c.name}`, force: true, link: "#/pricing?tab=campaigns" });
    return c;
  }

  async function end(cid) {
    const xs = list();
    const c = find(xs, cid);
    if (["draft", "scheduled", "failed"].includes(c.status)) {
      c.status = "cancelled";
      save(xs);
      return c;
    }
    if (!["active", "starting", "ending"].includes(c.status)) throw bad("invalid_state", "活動已結束");
    try {
      c.kept = await restore(c);
    } catch (err) {
      c.status = "ending";
      c.error = err.message;
      c.attempts = (c.attempts || 0) + 1;
      c.retryAt = Date.now() + Math.min(30 * 60e3, 60e3 * 2 ** (c.attempts - 1));
      save(xs);
      if (c.attempts === 1 || c.attempts % 5 === 0) await tell({ key: `cmp:${c.id}:endfail`, level: "critical", title: `活動結束失敗：${c.name}`, body: err.message, mail: true, force: true, link: "#/pricing?tab=campaigns" });
      throw err;
    }
    Object.assign(c, { status: "ended", endedAt: now(), error: null, attempts: 0, retryAt: null });
    save(xs);
    await tell({ key: `cmp:${c.id}:end`, title: `活動已結束：${c.name}`, body: c.kept.length ? `保留了活動期間手動修改的設定：${c.kept.join("、")}` : "", force: true, link: "#/pricing?tab=campaigns" });
    return c;
  }

  async function tick(at = Date.now()) {
    if (!cfg.writes) return;
    for (const c of list()) {
      const due = (c.status === "active" && Date.parse(c.endsAt) <= at) || c.status === "starting" || (c.status === "ending" && (c.retryAt || 0) <= at);
      if (!due) continue;
      try {
        await end(c.id);
        store.audit({ action: "campaign.auto_end", target: c.id });
      } catch (err) {
        store.audit({ action: "campaign.auto_end", target: c.id, ok: false, detail: { error: err.message } });
      }
    }
    for (const c of list()) {
      if (c.status !== "scheduled" || Date.parse(c.startsAt) > at) continue;
      if (Date.parse(c.endsAt) <= at) {
        const xs = list();
        find(xs, c.id).status = "expired";
        save(xs);
        continue;
      }
      if (list().some((x) => ["active", "starting", "ending"].includes(x.status))) continue;
      try {
        await start(c.id);
        store.audit({ action: "campaign.auto_start", target: c.id });
      } catch (err) {
        store.audit({ action: "campaign.auto_start", target: c.id, ok: false, detail: { error: err.message } });
      }
    }
  }

  let chain = Promise.resolve();
  const serial = (fn) => (...args) => {
    const run = chain.then(() => fn(...args));
    chain = run.catch(() => {});
    return run;
  };
  return { list, get: (cid) => find(list(), cid), create: serial(create), update: serial(update), schedule: serial(schedule), remove: serial(remove), start: serial(start), end: serial(end), tick: serial(tick) };
}
