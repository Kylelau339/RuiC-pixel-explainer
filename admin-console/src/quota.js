import { LOCKED, PUBLIC_MODEL } from "./config.js";
import { iso, num, parseJson, round, tailLines } from "./util.js";

const DOC = "quota";
const H5 = 5 * 3600;
const sec = (v) => (v ? Math.floor(Date.parse(v) / 1000) : 0);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function resetFrom(text) {
  const m = /(?:resets at|"reset_at"\s*:\s*"|reset_at=)\s*(\d{4}-\d{2}-\d{2}T[0-9:.]+(?:Z|[+-]\d{2}:?\d{2})?)/.exec(String(text || ""));
  if (!m) return 0;
  const t = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(m[1]) ? m[1] : `${m[1]}Z`);
  return Number.isFinite(t) ? Math.floor(t / 1000) : 0;
}

const isExhaustion = (status, code) => code === "insufficient_balance" || Number(status) === 402;

export function windowStart(anchor, now, len) {
  return anchor + Math.floor((now - anchor) / len) * len;
}

function phaseGap(a, b, len) {
  const d = (((a - b) % len) + len) % len;
  return Math.min(d, len - d);
}

export function createQuota({ cfg, ledger, store, state, multiplierFor }) {
  let lastScan = 0;
  let cache = null;

  const load = () => (cache ||= store.doc(DOC, { cursor: 0, channels: {}, reaperSize: 0 }));
  const save = () => store.putDoc(DOC, cache);
  const chan = (q, cid) => (q.channels[cid] ||= { k: 1, samples: [], anchor: 0, anchorAt: 0, short: 0, shortAt: 0, exhausted: null, events: [], keyPrint: "", since: 0 });

  function rowCredits(r, pool) {
    const face = ledger.usage.face(r);
    const custom = r.model !== PUBLIC_MODEL ? ledger.usage.modelPricing(r.model) : null;
    let c = 0;
    for (const [up, share] of ledger.usage.parts(r)) {
      const m = multiplierFor(pool, up);
      c += face * share * (custom && !m.known ? custom.multiplier : m.plan);
    }
    return c;
  }

  // Per-channel prefix sums keep window queries cheap.
  let sums = { n: -1, key: "", map: new Map() };
  function series(cid) {
    const rows = ledger.usage.refresh();
    const key = ledger.usage.cloneKey() + JSON.stringify(state().pools.map((p) => p.multipliers));
    if (sums.n !== rows.length || sums.key !== key) {
      const map = new Map();
      const s = state();
      const pools = new Map(s.pools.map((p) => [p.id, p]));
      const byCh = new Map(s.accounts.map((a) => [a.channelId, pools.get(a.poolId)]));
      for (const r of rows) {
        let e = map.get(r.channel);
        if (!e) { e = { t: [], c: [0] }; map.set(r.channel, e); }
        e.t.push(r.t);
        e.c.push(e.c[e.c.length - 1] + rowCredits(r, byCh.get(r.channel) || s.pools[0]));
      }
      sums = { n: rows.length, key, map };
    }
    return sums.map.get(cid) || { t: [], c: [0] };
  }
  const idx = (arr, t) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < t) lo = m + 1; else hi = m; } return lo; };
  function used(cid, from, to) {
    const e = series(cid);
    return e.c[idx(e.t, to)] - e.c[idx(e.t, from)];
  }
  const lastUse = (cid) => { const e = series(cid); return e.t[e.t.length - 1] || 0; };

  function addSample(c, sample, kind, at) {
    if (!(sample >= 0.3 && sample <= 3)) return false;
    c.k = clamp(0.7 * c.k + 0.3 * sample, 0.5, 2);
    c.samples = [{ at, kind, sample: round(sample, 3), k: round(c.k, 3) }, ...c.samples].slice(0, 20);
    return true;
  }

  function context(cid) {
    const s = state();
    const acc = s.accounts.find((a) => a.channelId === cid);
    const pool = s.pools.find((p) => p.id === acc?.poolId) || s.pools[0];
    return { acc, pool, len: (pool?.windowDays || 7) * 86400 };
  }

  function observeAnchor(c, reset, at, len) {
    if (!reset) return;
    if (reset - at > H5) {
      if (!c.anchor || phaseGap(c.anchor, reset, len) > 600) { c.anchor = reset; c.anchorAt = at; c.anchorSource = "402"; }
    } else {
      c.short = reset; c.shortAt = at;
      if (!c.anchor) { c.anchor = reset - H5; c.anchorAt = at; c.anchorSource = "5h"; }
    }
  }

  function anchorOf(acc, c) {
    const snap = (acc.history || []).find((h) => h.windowResetsAt && sec(h.at) >= (c.since || 0));
    if (c.anchor && (!snap || c.anchorAt >= sec(snap.at))) return { at: c.anchor, source: c.anchorSource || "402" };
    if (snap) return { at: sec(snap.windowResetsAt), source: "snapshot" };
    if (acc.resetAnchor) return { at: sec(acc.resetAnchor), source: "manual" };
    return null;
  }

  function baseline(acc, start, at, c) {
    const h = (acc.history || []).find((x) => sec(x.at) >= Math.max(start, c.since || 0) && sec(x.at) <= at);
    return h ? { at: sec(h.at), pct: h.remainingPct, snap: h } : { at: start, pct: 100, snap: null };
  }

  const hasWallet = (acc, at, start = at - 7 * 86400) => {
    const h = (acc.history || []).find((x) => sec(x.at) <= at);
    return (h && sec(h.at) >= start && num(h.paygUsd) > 0) || num(acc.bonusCredits) > 0;
  };

  function exhaust(q, cid, at, reset, source) {
    const c = chan(q, cid);
    if (at < (c.since || 0)) return;
    const { acc, len } = context(cid);
    const before = c.anchor;
    observeAnchor(c, reset, at, len);
    const moved = before && before !== c.anchor;
    if (c.exhausted) {
      if (reset && !c.exhausted.resetAt) c.exhausted.resetAt = reset;
      c.exhausted.last = at;
      return;
    }
    c.exhausted = { at, last: at, resetAt: reset || 0, source };
    c.events = [{ at, resetAt: reset || 0, source }, ...c.events].slice(0, 20);
    if (!acc || !c.anchor || !reset || moved) return;
    const short = reset - at <= H5 && acc.fiveHourCredits;
    const start = short ? reset - H5 : windowStart(c.anchor, at, len);
    if (hasWallet(acc, at, start) || c.calibrated === start) return;
    c.calibrated = start;
    const budget = short ? acc.fiveHourCredits : acc.weeklyCredits;
    const b = short ? { at: start, pct: 100 } : baseline(acc, start, at, c);
    const u = used(cid, b.at, at);
    if (u > 0 && b.pct >= 10) addSample(c, (budget * b.pct) / 100 / u, "exhaustion", at);
  }

  function recover(q, cid, at) {
    const c = q.channels[cid];
    if (!c?.exhausted || at <= c.exhausted.last) return;
    const e = c.exhausted;
    if (e.resetAt && at < e.resetAt - 60) c.earlyRecovery = { at, resetAt: e.resetAt };
    c.exhausted = null;
  }

  function scan(force = false) {
    const q = load();
    if (!force && Date.now() - lastScan < 30000) return q;
    lastScan = Date.now();
    const clones = ledger.cloneMap(true);
    const src = (cid) => clones.get(Number(cid)) || cid;
    for (const cid of clones.keys()) delete q.channels[cid];
    const prints = ledger.channelKeyPrints();
    for (const [cid, p] of prints) {
      if (clones.has(cid)) continue;
      const c = chan(q, cid);
      if (c.keyPrint && c.keyPrint !== p) resetChannel(q, cid);
      chan(q, cid).keyPrint = p;
    }
    const max = ledger.one("SELECT MAX(id) AS m FROM logs").m || 0;
    if (max < q.cursor) q.cursor = 0;
    while (q.cursor < max) {
      const to = Math.min(max, q.cursor + 20000);
      const rows = ledger.all(`SELECT id, created_at, type, channel_id, content, other FROM logs WHERE id > ? AND id <= ? AND
        (type = 5 OR (type = 2 AND (other LIKE '%insufficient_balance%' OR other LIKE '%"status":402%'))) ORDER BY id`, q.cursor, to);
      const successes = ledger.all("SELECT channel_id, MAX(created_at) AS t FROM logs WHERE id > ? AND id <= ? AND type = 2 GROUP BY channel_id", q.cursor, to);
      const hit = (cid, at, reset, source) => {
        const prev = q.channels[cid]?.exhausted;
        if (prev && at > prev.last) {
          const e = series(cid);
          const next = e.t[idx(e.t, prev.last + 1)];
          if (next != null && next < at) recover(q, cid, next);
        }
        exhaust(q, cid, at, reset, source);
      };
      for (const r of rows) {
        const o = parseJson(r.other, {});
        const seen = new Set();
        if (r.type === 5 && isExhaustion(o.status_code, o.error_code)) {
          hit(src(r.channel_id), r.created_at, resetFrom(r.content), "log");
          seen.add(src(r.channel_id));
        }
        for (const p of o.admin_info?.request_policy || []) {
          const cid = src(p.channel_id);
          if (!cid || seen.has(cid) || !isExhaustion(p.status, p.error_code)) continue;
          seen.add(cid);
          hit(cid, r.created_at, 0, "retry");
        }
      }
      for (const s of successes) recover(q, src(s.channel_id), s.t);
      q.cursor = to;
    }
    for (const ch of ledger.channels()) {
      const cid = src(ch.id);
      if (ch.state !== "active" && /402|insufficient_balance/.test(ch.reason)) {
        const at = sec(ch.statusAt) || Math.floor(Date.now() / 1000);
        const c = chan(q, cid);
        if (!c.exhausted && lastUse(cid) <= at && c.events[0]?.at !== at) exhaust(q, cid, at, sec(ch.resetAt) || resetFrom(ch.reason), "channel");
      } else if (ch.resetAt) {
        const c = chan(q, cid);
        const r = sec(ch.resetAt);
        if (r > Date.now() / 1000 && c.reaperReset !== r) { c.reaperReset = r; observeAnchor(c, r, Math.floor(Date.now() / 1000), context(cid).len); }
      }
    }
    const tail = tailLines(cfg.reaperLog, 256 * 1024);
    if (tail && tail.size !== q.reaperSize) {
      q.reaperSize = tail.size;
      for (const line of tail.lines) {
        const m = /^(\S+T\S+Z)?\s*ch(\d+) probe_http=402/.exec(line);
        if (!m) continue;
        const r = resetFrom(line);
        const at = m[1] ? sec(m[1]) : 0;
        if (!r || !at) continue;
        const cid = src(Number(m[2]));
        const c = chan(q, cid);
        if (at > (c.reaperAt || 0)) { c.reaperAt = at; observeAnchor(c, r, at, context(cid).len); }
      }
    }
    const now = Math.floor(Date.now() / 1000);
    for (const acc of state().accounts) {
      if (!acc.channelId || acc.archived) continue;
      const c = chan(q, acc.channelId);
      const { len } = context(acc.channelId);
      const a = anchorOf(acc, c);
      if (!a || c.exhausted) continue;
      const start = windowStart(a.at, now, len);
      if (hasWallet(acc, now, start)) continue;
      const b = baseline(acc, start, now, c);
      const u = used(acc.channelId, b.at, now + 1);
      const budget = (acc.weeklyCredits * b.pct) / 100;
      if (budget > 0 && c.k * u > budget && now - lastUse(acc.channelId) < 3600 && c.survived !== start) {
        c.survived = start;
        addSample(c, budget / u, "survival", now);
      }
    }
    save();
    return q;
  }

  function resetChannel(q, cid) {
    q.channels[cid] = { k: 1, samples: [], anchor: 0, anchorAt: 0, short: 0, shortAt: 0, exhausted: null, events: [], keyPrint: "", since: Math.floor(Date.now() / 1000) };
  }

  function reset(cid) {
    const q = load();
    resetChannel(q, ledger.sourceOf(Number(cid)));
    save();
  }

  function calibrateSnapshot(acc) {
    if (!acc.channelId) return;
    const q = load();
    const c = chan(q, acc.channelId);
    const { len } = context(acc.channelId);
    const [cur, prev] = acc.history || [];
    const a = anchorOf(acc, c);
    if (cur && prev && a) {
      const t1 = sec(prev.at), t2 = sec(cur.at);
      if (windowStart(a.at, t1, len) === windowStart(a.at, t2, len) && prev.remainingPct - cur.remainingPct >= 10) {
        const u = used(acc.channelId, t1, t2);
        if (u > 0) addSample(c, (((prev.remainingPct - cur.remainingPct) / 100) * acc.weeklyCredits) / u, "snapshot", t2);
      }
    }
    if (cur && cur.remainingPct > 0 && c.exhausted) c.exhausted = null;
    save();
  }

  /** Hourly share of usage that ran past the plan budget while a wallet was recorded. */
  let overflowCache = { key: "", map: new Map() };
  function overflowIndex() {
    const s = state();
    const rows = ledger.usage.refresh();
    const key = `${rows.length}|${JSON.stringify(s.accounts.map((a) => [a.channelId, a.weeklyCredits, a.history?.length, a.bonusCredits]))}`;
    if (overflowCache.key !== key) {
      const map = new Map();
      const q = load();
      for (const acc of s.accounts) {
        if (!acc.channelId || !(acc.history || []).some((h) => h.paygUsd > 0)) continue;
        const c = chan(q, acc.channelId);
        const { len } = context(acc.channelId);
        const a = anchorOf(acc, c);
        if (!a) continue;
        const e = series(acc.channelId);
        if (!e.t.length) continue;
        for (let start = windowStart(a.at, e.t[0], len); start <= e.t[e.t.length - 1]; start += len) {
          const end = start + len;
          const snaps = (acc.history || []).filter((h) => sec(h.at) >= start && sec(h.at) < end).reverse();
          if (!snaps.some((h) => h.paygUsd > 0)) continue;
          const b = snaps[0];
          const budget = (acc.weeklyCredits * b.remainingPct) / 100 / c.k + num(acc.bonusCredits);
          const i0 = idx(e.t, sec(b.at));
          const base = e.c[i0];
          for (let i = i0; i < e.t.length && e.t[i] < end; i++) {
            const before = e.c[i] - base, after = e.c[i + 1] - base;
            const hour = Math.floor(e.t[i] / 3600) * 3600;
            const k = `${acc.channelId}|${hour}`;
            const m = map.get(k) || { over: 0, total: 0 };
            m.total += after - before;
            if (after > budget) m.over += after - Math.max(before, budget);
            map.set(k, m);
          }
        }
      }
      overflowCache = { key, map };
    }
    const map = overflowCache.map;
    return (cid, hour) => { const m = map.get(`${cid}|${hour}`); return m && m.total > 0 ? m.over / m.total : 0; };
  }

  function estimate(acc, pool, channel, nowMs = Date.now()) {
    const now = Math.floor(nowMs / 1000);
    const alerts = [];
    const len = (pool?.windowDays || 7) * 86400;
    const budget = acc.weeklyCredits;
    if (!acc.channelId) {
      return { state: "unlinked", budget, remainingPct: null, remainingCredits: null, confidence: "low", alerts: [{ code: "unlinked", level: "warning", text: "尚未綁定渠道" }] };
    }
    const c = chan(load(), acc.channelId);
    const a = anchorOf(acc, c);
    const start = a ? windowStart(a.at, now, len) : now - len;
    const b = a ? baseline(acc, start, now, c) : { at: start, pct: 100, snap: null };
    const u = used(acc.channelId, b.at, now + 1);
    const windowUsed = used(acc.channelId, start, now + 1);
    let remaining = (budget * b.pct) / 100 - c.k * u;
    let pctLeft = clamp((remaining / budget) * 100, 0, 100);
    let short = null;
    if (acc.fiveHourCredits) {
      const anchored = c.short && c.short > now;
      const s0 = anchored ? c.short - H5 : now - H5;
      const su = used(acc.channelId, s0, now + 1) * c.k;
      const left = Math.max(0, acc.fiveHourCredits - su);
      short = { budget: acc.fiveHourCredits, used: round(su), remaining: round(left), pct: round((left / acc.fiveHourCredits) * 100, 1), resetsAt: anchored ? iso(c.short) : null };
    }
    const exhausted = c.exhausted && (!c.exhausted.resetAt || c.exhausted.resetAt > now) ? c.exhausted : null;
    let st = "ok";
    if (exhausted) { remaining = 0; pctLeft = 0; st = "exhausted"; }
    else if (remaining <= 0) { st = now - lastUse(acc.channelId) < 3600 ? "overflow" : "empty"; }
    const shown = short && !exhausted ? Math.min(pctLeft, short.pct) : pctLeft;
    const recent = c.samples.filter((x) => now - x.at < 30 * 86400).length;
    const confidence = !a ? "low" : b.snap && now - b.at < 2 * 86400 ? "high" : recent >= 2 ? "high" : recent === 1 || b.snap ? "medium" : "low";
    if (st === "exhausted") alerts.push({ code: "exhausted", level: "critical", text: "上游額度已耗盡" });
    else if (st === "overflow") alerts.push({ code: "overflow", level: "critical", text: "估算額度已用完，可能正在使用錢包" });
    else if (shown <= LOCKED.lowRemainingPct) alerts.push({ code: "low", level: "critical", text: `估算剩餘 ${shown.toFixed(1)}%` });
    if (confidence === "low" && st !== "exhausted") alerts.push({ code: "low_confidence", level: "warning", text: a ? "估算信心偏低，建議記錄快照" : "尚未得知重置時間" });
    if (c.earlyRecovery && now - c.earlyRecovery.at < len) alerts.push({ code: "early_recovery", level: "warning", text: "重置前已恢復，可能使用了重置卡或儲值" });
    if (acc.expiresAt && Date.parse(acc.expiresAt) < nowMs) alerts.push({ code: "expired", level: "warning", text: "方案已過到期日" });
    if (!channel) alerts.push({ code: "channel_missing", level: "critical", text: "找不到對應渠道" });
    else if (channel.state !== "active") alerts.push({ code: "channel_down", level: channel.state === "auto_disabled" ? "critical" : "warning", text: channel.state === "auto_disabled" ? "渠道被自動停用" : "渠道已手動停用" });
    return {
      state: st,
      budget,
      usedCredits: round(windowUsed * c.k),
      remainingCredits: round(Math.max(0, remaining)),
      remainingPct: round(shown, 1),
      weeklyPct: round(pctLeft, 1),
      short,
      windowStart: iso(start),
      resetsAt: exhausted?.resetAt ? iso(exhausted.resetAt) : a ? iso(start + len) : null,
      anchorSource: a?.source || null,
      baseline: b.snap ? { at: b.snap.at, pct: b.pct } : null,
      k: round(c.k, 3),
      samples: c.samples.slice(0, 5).map((x) => ({ ...x, at: iso(x.at) })),
      confidence,
      events: c.events.slice(0, 5).map((e) => ({ at: iso(e.at), resetAt: e.resetAt ? iso(e.resetAt) : null, source: e.source })),
      alerts,
    };
  }

  return { scan, estimate, reset, calibrateSnapshot, overflowIndex };
}
