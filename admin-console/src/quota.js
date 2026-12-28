import { LOCKED, PUBLIC_MODEL } from "./config.js";
import { iso, num, parseJson, round, tailLines } from "./util.js";

const at = (obj, t) => {
  const e = obj?.costHistory?.find((x) => t < x.until);
  return e ? { ...obj, ...e.values } : obj;
};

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

  const load = () => {
    if (cache) return cache;
    cache = store.doc(DOC, { cursor: 0, channels: {}, reaperSize: 0, version: 2 });
    if (cache.version !== 2) {
      // Replay logs once so earlier exhaustion events are calibrated per window.
      for (const c of Object.values(cache.channels)) Object.assign(c, { k: 1, samples: c.samples.filter((x) => x.kind === "snapshot"), exhausted: null, events: [], calibratedAt: {}, survived: 0 });
      for (const c of Object.values(cache.channels)) { delete c.calibrated; delete c.earlyRecovery; }
      Object.assign(cache, { cursor: 0, version: 2 });
    }
    return cache;
  };
  const save = () => store.putDoc(DOC, cache);
  const chan = (q, cid) => (q.channels[cid] ||= { k: 1, samples: [], anchor: 0, anchorAt: 0, short: 0, shortAt: 0, exhausted: null, events: [], keyPrint: "", since: 0 });

  function rowCredits(r, pool) {
    const face = ledger.usage.face(r);
    const custom = r.model !== PUBLIC_MODEL ? at(ledger.usage.modelPricing(r.model), r.t) : null;
    pool = at(pool, r.t);
    let c = 0, w = 0;
    for (const [up, share] of ledger.usage.parts(r)) {
      const m = multiplierFor(pool, up);
      c += face * share * (custom && !m.known ? custom.multiplier : m.plan);
      w += face * share * (custom && !m.known ? custom.multiplier : m.wallet);
    }
    return [c, w];
  }

  // Per-channel prefix sums keep window queries cheap.
  let sums = { n: -1, key: "", map: new Map() };
  function series(cid) {
    const rows = ledger.usage.refresh();
    const s0 = state();
    const key = ledger.usage.cloneKey() + ledger.usage.pricingKey() + JSON.stringify([s0.pools.map((p) => [p.multipliers, p.costHistory?.length]), s0.accounts.map((a) => [a.channelId, a.pastChannels, a.poolId])]);
    if (sums.n !== rows.length || sums.key !== key) {
      const map = new Map();
      const s = s0;
      const pools = new Map(s.pools.map((p) => [p.id, p]));
      const byCh = new Map();
      for (const a of s.accounts) for (const x of a.pastChannels || []) byCh.set(x, a);
      for (const a of s.accounts) if (a.channelId) byCh.set(a.channelId, a);
      for (const r of rows) {
        let e = map.get(r.channel);
        if (!e) { e = { t: [], c: [0], w: [0] }; map.set(r.channel, e); }
        const [c, w] = rowCredits(r, pools.get(at(byCh.get(r.channel), r.t)?.poolId) || s.pools[0]);
        e.t.push(r.t);
        e.c.push(e.c[e.c.length - 1] + c);
        e.w.push(e.w[e.w.length - 1] + w);
      }
      sums = { n: rows.length, key, map };
    }
    return sums.map.get(cid) || { t: [], c: [0], w: [0] };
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
    const acc = s.accounts.find((a) => a.channelId === cid) || s.accounts.find((a) => a.pastChannels?.includes(cid));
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
    const since = c.since || 0;
    const snap = (acc.history || []).find((h) => h.windowResetsAt && sec(h.at) >= since);
    const manualAt = sec(acc.resetAnchorAt);
    const options = [
      c.anchor && { at: c.anchor, source: c.anchorSource || "402", seen: c.anchorAt },
      snap && { at: sec(snap.windowResetsAt), source: "snapshot", seen: sec(snap.at) },
      acc.resetAnchor && (manualAt >= since || (!c.anchor && !snap)) && { at: sec(acc.resetAnchor), source: "manual", seen: manualAt },
    ].filter(Boolean).sort((a, b) => b.seen - a.seen);
    return options[0] ? { at: options[0].at, source: options[0].source } : null;
  }

  function baseline(acc, start, at, c) {
    const from = Math.max(start, c.since || 0);
    const h = (acc.history || []).find((x) => sec(x.at) >= from && sec(x.at) <= at);
    const r = (c.recoveries || []).find((x) => x >= from && x <= at);
    if (r && (!h || r > sec(h.at))) return { at: r, pct: 100, snap: null };
    return h ? { at: sec(h.at), pct: h.remainingPct, snap: h } : { at: from, pct: 100, snap: null };
  }

  /** Bonus credits are spent once, after the plan budget of each window runs out. */
  function bonusLeft(acc, cid, c, until, live = null) {
    let left = num(acc.bonusCredits);
    if (!left || !cid) return 0;
    const from = sec(acc.bonusAt) || sec(acc.createdAt);
    const { len } = context(cid);
    const a = live ? live.anchor : anchorOf(acc, c);
    const k = live ? live.k : c.k;
    for (let start = a ? windowStart(a.at, from, len) : from; start < until && left > 0; start += len) {
      const end = Math.min(start + len, until);
      let b = baseline(acc, start, end - 1, c);
      const w = live?.weeks.find((x) => x.at >= Math.max(start, c.since || 0) && x.at < end);
      if (w && w.at >= b.at) b = w;
      const budget = (at(acc, start).weeklyCredits * b.pct) / 100;
      const over = k * used(cid, b.at, end) - budget;
      if (over > 0) left -= over;
    }
    return Math.max(0, left);
  }

  const hasWallet = (acc, cid, c, t, start) => {
    const h = (acc.history || []).find((x) => sec(x.at) <= t);
    if (h && sec(h.at) >= start && num(h.paygUsd) > 0) return true;
    if ((acc.payments || []).some((p) => p.kind === "wallet" && sec(p.at) >= start && sec(p.at) <= t)) return true;
    return num(acc.bonusCredits) > 0 && bonusLeft(acc, cid, c, start) > 0;
  };

  function calibrateExhaustion(c, cid, t, reset, moved) {
    const { acc, len } = context(cid);
    if (!acc || !c.anchor || !reset || moved) return;
    const short = Boolean(reset - t <= H5 && acc.fiveHourCredits);
    const start = short ? reset - H5 : windowStart(c.anchor, t, len);
    const kind = short ? "short" : "week";
    c.calibratedAt ||= {};
    if (hasWallet(acc, cid, c, t, start) || c.calibratedAt[kind] === start) return;
    c.calibratedAt[kind] = start;
    const budget = short ? acc.fiveHourCredits : acc.weeklyCredits;
    const b = short ? { at: Math.max(start, c.since || 0), pct: 100 } : baseline(acc, start, t, c);
    const u = used(cid, b.at, t);
    if (u > 0 && b.pct >= 10) addSample(c, (budget * b.pct) / 100 / u, "exhaustion", t);
  }

  function learnReset(c, cid, reset) {
    const e = c.exhausted;
    if (!e || e.resetAt || !reset || reset <= e.at) return;
    e.resetAt = reset;
    if (c.events[0]?.at === e.at) c.events[0].resetAt = reset;
    calibrateExhaustion(c, cid, e.at, reset, false);
  }

  function exhaust(q, cid, at, reset, source) {
    const c = chan(q, cid);
    if (at < (c.since || 0)) return;
    const { len } = context(cid);
    const before = c.anchor;
    observeAnchor(c, reset, at, len);
    const moved = before && before !== c.anchor;
    if (c.exhausted) {
      learnReset(c, cid, reset);
      c.exhausted.last = at;
      return;
    }
    c.exhausted = { at, last: at, resetAt: reset || 0, source };
    c.events = [{ at, resetAt: reset || 0, source }, ...c.events].slice(0, 20);
    calibrateExhaustion(c, cid, at, reset, moved);
  }

  function recover(q, cid, at) {
    const c = q.channels[cid];
    if (!c?.exhausted || at <= c.exhausted.last) return;
    const e = c.exhausted;
    if (e.resetAt && at < e.resetAt - 60) {
      c.earlyRecovery = { at, resetAt: e.resetAt };
      const { acc } = context(cid);
      if (acc && e.resetAt - e.at <= H5 && acc.fiveHourCredits) c.shortRecoveries = [at, ...(c.shortRecoveries || [])].slice(0, 20);
      else c.recoveries = [at, ...(c.recoveries || [])].slice(0, 20);
    }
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
        const r = sec(ch.resetAt) || resetFrom(ch.reason);
        if (c.exhausted) { if (r && !c.exhausted.resetAt) { observeAnchor(c, r, c.exhausted.at, context(cid).len); learnReset(c, cid, r); } }
        else if (lastUse(cid) <= at && c.events[0]?.at !== at) exhaust(q, cid, at, r, "channel");
      } else if (ch.resetAt) {
        const c = chan(q, cid);
        const r = sec(ch.resetAt);
        if (r > Date.now() / 1000 && c.reaperReset !== r) { c.reaperReset = r; observeAnchor(c, r, c.exhausted?.at || Math.floor(Date.now() / 1000), context(cid).len); learnReset(c, cid, r); }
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
        if (at > (c.reaperAt || 0)) { c.reaperAt = at; observeAnchor(c, r, at, context(cid).len); if (c.exhausted && at >= c.exhausted.at - 600) learnReset(c, cid, r); }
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
      if (hasWallet(acc, acc.channelId, c, now, start)) continue;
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
      if (t1 >= (c.since || 0) && !(c.recoveries || []).some((x) => x > t1 && x <= t2) && windowStart(a.at, t1, len) === windowStart(a.at, t2, len) && prev.remainingPct - cur.remainingPct >= 10) {
        const u = used(acc.channelId, t1, t2);
        if (u > 0) addSample(c, (((prev.remainingPct - cur.remainingPct) / 100) * acc.weeklyCredits) / u, "snapshot", t2);
      }
    }
    if (cur && cur.remainingPct > 0 && c.exhausted) c.exhausted = null;
    save();
  }

  /**
   * Records a live OpenDesign reading for the estimate. Kept apart from the
   * snapshot history and from the inputs of cost accounting.
   */
  function observeLive(acc, reading, atMs = Date.now()) {
    if (!acc.channelId || !reading) return;
    const q = load();
    const c = chan(q, acc.channelId);
    const { len } = context(acc.channelId);
    const t = Math.floor(atMs / 1000);
    if (t < (c.since || 0)) return;
    const week = reading.windows.find((w) => Math.abs(w.durationSeconds - len) <= 3600);
    const short = reading.windows.find((w) => w.durationSeconds === H5);
    const live = (c.live ||= { k: c.k, samples: [] });
    if (week) {
      const reset = sec(week.resetsAt);
      const cur = { at: t, pct: week.remainingPct, reset };
      const ref = live.ref;
      const sameWindow = ref && ref.reset && reset && Math.abs(ref.reset - reset) <= 600;
      if (!sameWindow || cur.pct > ref.pct) live.ref = cur;
      else if (ref.pct - cur.pct >= 10 && cur.pct > 0) {
        const u = used(acc.channelId, ref.at, t);
        const sample = u > 0 ? (((ref.pct - cur.pct) / 100) * acc.weeklyCredits) / u : 0;
        if (sample >= 0.3 && sample <= 3) {
          live.k = clamp(0.7 * live.k + 0.3 * sample, 0.5, 2);
          live.samples = [{ at: t, kind: "live", sample: round(sample, 3), k: round(live.k, 3) }, ...live.samples].slice(0, 20);
        }
        live.ref = cur;
      }
      // One baseline per window for replaying bonus spend. A reading of 0% hides
      // spend before it, so the last positive reading of that window is kept.
      const weeks = live.weeks || (live.week ? [live.week] : []);
      const head = weeks[0];
      const sameWeek = head && (head.reset && reset ? Math.abs(head.reset - reset) <= 600 : t - head.at < len);
      if (!sameWeek) weeks.unshift(cur);
      else if (cur.pct > 0 || head.pct === 0) weeks[0] = cur.pct === 0 ? head : cur;
      live.weeks = weeks.slice(0, 60);
      live.week = cur;
      if (reset) live.anchor = { at: reset, seen: t };
    }
    live.short = short ? { at: t, pct: short.remainingPct, reset: sec(short.resetsAt) } : null;
    if (c.exhausted && t > c.exhausted.last && reading.remainingPct > 0 && reading.windows.every((w) => w.remainingPct > 0)) c.exhausted = null;
    save();
  }

  function forgetLive(acc) {
    if (!acc?.channelId) return;
    const c = load().channels[acc.channelId];
    if (c?.live) { delete c.live; save(); }
  }

  /** Hourly share of usage paid from the API wallet, capped at the balance carried across windows. */
  let overflowCache = { key: "", map: new Map() };
  function overflowIndex() {
    const s = state();
    const rows = ledger.usage.refresh();
    const q = load();
    const key = `${rows.length}|${q.cursor}|${JSON.stringify(s.accounts.map((a) => [a.channelId, a.pastChannels, a.weeklyCredits, a.costHistory?.length, a.history?.[0]?.at, a.bonusCredits, a.resetAnchor, (a.payments || []).length, q.channels[a.channelId]?.recoveries?.length]))}`;
    if (overflowCache.key !== key) {
      const map = new Map();
      for (const acc of s.accounts) {
        const cid = acc.channelId || acc.pastChannels?.at(-1);
        if (!cid) continue;
        const events = [
          ...(acc.history || []).map((h) => ({ t: sec(h.at), set: num(h.paygUsd) })),
          ...(acc.payments || []).filter((p) => p.kind === "wallet").map((p) => ({ t: sec(p.at), add: num(p.usd) })),
        ].sort((x, y) => x.t - y.t);
        if (!events.some((x) => x.set > 0 || x.add > 0)) continue;
        const c = chan(q, cid);
        const { len } = context(cid);
        const a = anchorOf(acc, c);
        if (!a) continue;
        const e = series(cid);
        if (!e.t.length) continue;
        let balance = 0, ei = 0;
        let bonus = num(acc.bonusCredits);
        const bonusFrom = sec(acc.bonusAt) || sec(acc.createdAt);
        const first = Math.max(e.t[0], c.since || 0);
        for (let start = windowStart(a.at, first, len); start <= e.t[e.t.length - 1]; start += len) {
          const end = start + len;
          const weekly = at(acc, start).weeklyCredits;
          let i = idx(e.t, Math.max(start, c.since || 0));
          let b = baseline(acc, start, Math.max(start, c.since || 0), c);
          let spent = 0;
          for (; i < e.t.length && e.t[i] < end; i++) {
            const t = e.t[i];
            while (ei < events.length && events[ei].t <= t) { const ev = events[ei++]; balance = ev.set != null ? ev.set : balance + ev.add; }
            const nb = baseline(acc, start, t, c);
            if (nb.at !== b.at) { b = nb; spent = 0; }
            const budget = (weekly * b.pct) / 100;
            const cr = e.c[i + 1] - e.c[i];
            const before = spent;
            spent += cr * c.k;
            const hour = Math.floor(t / 3600) * 3600;
            const k = `${cid}|${hour}`;
            const m = map.get(k) || { over: 0, total: 0 };
            m.total += cr;
            if (spent > budget && cr > 0) {
              let over = spent - Math.max(before, budget);
              if (bonus > 0 && t >= bonusFrom) { const x = Math.min(bonus, over); bonus -= x; over -= x; }
              const share = over / (cr * c.k);
              const want = (e.w[i + 1] - e.w[i]) * share;
              if (want > 0 && balance > 0) {
                const paid = Math.min(want, balance);
                balance -= paid;
                m.over += cr * share * (paid / want);
              }
            }
            map.set(k, m);
          }
        }
      }
      overflowCache = { key, map };
    }
    const map = overflowCache.map;
    return (cid, hour) => { const m = map.get(`${cid}|${hour}`); return m && m.total > 0 ? Math.min(1, m.over / m.total) : 0; };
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
    const live = c.live || null;
    const k = live?.samples?.length ? live.k : c.k;
    let a = anchorOf(acc, c);
    if (live?.anchor) {
      const snapAt = sec((acc.history || []).find((h) => h.windowResetsAt)?.at);
      const newest = Math.max(c.anchorAt || 0, snapAt, sec(acc.resetAnchorAt));
      if (!a || live.anchor.seen >= newest) a = { at: live.anchor.at, source: "live" };
    }
    const start = a ? windowStart(a.at, now, len) : now - len;
    const from = Math.max(start, c.since || 0);
    let b = baseline(acc, start, now, c);
    const lw = live?.week;
    if (lw && lw.at >= from && lw.at <= now && lw.at >= b.at) b = { at: lw.at, pct: lw.pct, snap: { at: iso(lw.at) }, live: true };
    const u = used(acc.channelId, b.at, now + 1);
    const windowUsed = used(acc.channelId, from, now + 1);
    const weeks = live ? live.weeks || (lw ? [lw] : []) : [];
    const bonus = num(acc.bonusCredits) > 0 ? bonusLeft(acc, acc.channelId, c, start, live ? { anchor: a, k, weeks } : null) : 0;
    let remaining = (budget * b.pct) / 100 - k * u;
    let over = Math.min(0, remaining);
    if (bonus > 0 && b.live && b.pct === 0) {
      const w = weeks.find((x) => x.at >= from && x.at < b.at);
      const earlier = w ? Math.min(0, (budget * w.pct) / 100 - k * used(acc.channelId, w.at, now + 1)) : over;
      over = Math.min(over, earlier);
    }
    const bonusNow = Math.max(0, bonus + over);
    let pctLeft = clamp((remaining / budget) * 100, 0, 100);
    let short = null;
    if (acc.fiveHourCredits) {
      const anchored = c.short && c.short > now;
      let s0 = Math.max(anchored ? c.short - H5 : now - H5, c.since || 0);
      s0 = Math.max(s0, (c.shortRecoveries || [])[0] || 0, (c.recoveries || [])[0] || 0);
      const ls = live?.short;
      const fromLive = ls && ls.at >= s0 && ls.at <= now && (ls.reset ? ls.reset > now : now - ls.at < H5);
      const su = fromLive ? (acc.fiveHourCredits * (100 - ls.pct)) / 100 + used(acc.channelId, ls.at, now + 1) * k : used(acc.channelId, s0, now + 1) * k;
      const left = Math.max(0, acc.fiveHourCredits - su);
      short = { budget: acc.fiveHourCredits, used: round(su), remaining: round(left), pct: round((left / acc.fiveHourCredits) * 100, 1), resetsAt: fromLive && ls.reset ? iso(ls.reset) : anchored ? iso(c.short) : null };
    }
    const exhausted = c.exhausted && (!c.exhausted.resetAt || c.exhausted.resetAt > now) ? c.exhausted : null;
    let st = "ok";
    if (exhausted) { remaining = 0; pctLeft = 0; st = "exhausted"; }
    else if (Math.max(0, remaining) + bonusNow <= 0) { st = now - lastUse(acc.channelId) < 3600 ? "overflow" : "empty"; }
    const shown = short && !exhausted ? Math.min(pctLeft, short.pct) : pctLeft;
    const samples = live?.samples?.length ? [...live.samples, ...c.samples].sort((x, y) => y.at - x.at) : c.samples;
    const recent = samples.filter((x) => now - x.at < 30 * 86400).length;
    const confidence = !a ? "low" : b.snap && now - b.at < 2 * 86400 ? "high" : recent >= 2 ? "high" : recent === 1 || b.snap ? "medium" : "low";
    if (st === "exhausted") alerts.push({ code: "exhausted", level: "critical", text: "上游額度已耗盡" });
    else if (st === "overflow") alerts.push({ code: "overflow", level: "critical", text: "估算額度已用完，可能正在使用錢包" });
    else if (shown <= LOCKED.lowRemainingPct) alerts.push({ code: "low", level: "critical", text: `估算剩餘 ${shown.toFixed(1)}%` });
    if (confidence === "low" && st !== "exhausted") alerts.push({ code: "low_confidence", level: "warning", text: a ? "估算信心偏低，建議記錄快照" : "尚未得知重置時間" });
    if (c.earlyRecovery && now - c.earlyRecovery.at < len) alerts.push({ code: "early_recovery", level: "warning", text: "重置前已恢復，可能使用了重置卡或儲值" });
    if (acc.expiresAt && Date.parse(acc.expiresAt) < nowMs) alerts.push({ code: "expired", level: "warning", text: "方案已過到期日" });
    if (!channel) alerts.push({ code: "channel_missing", level: "critical", text: "找不到對應渠道" });
    else if (channel.state !== "active") alerts.push({ code: "channel_down", level: channel.state === "auto_disabled" ? "critical" : "warning", text: channel.state === "auto_disabled" ? "渠道被自動停用" : "渠道已手動停用" });
    const burnFrom = Math.max(now - 86400, c.since || 0);
    const perDay = now - burnFrom >= 3600 ? (used(acc.channelId, burnFrom, now + 1) * k * 86400) / (now - burnFrom) : 0;
    const left = Math.max(0, remaining) + bonusNow;
    const runsOut = perDay > 0 && left > 0 ? now + (left / perDay) * 86400 : null;
    return {
      state: st,
      exhaustedAt: exhausted ? iso(exhausted.last || exhausted.at) : null,
      budget,
      burnPerDay: round(perDay),
      runsOutAt: runsOut && runsOut - now < 60 * 86400 ? iso(Math.round(runsOut)) : null,
      usedCredits: round(windowUsed * k),
      remainingCredits: round(Math.max(0, remaining)),
      remainingPct: round(shown, 1),
      weeklyPct: round(pctLeft, 1),
      limiting: short && !exhausted && short.pct < pctLeft ? "short" : "week",
      bonusCredits: round(bonusNow),
      short,
      windowStart: iso(start),
      resetsAt: exhausted?.resetAt ? iso(exhausted.resetAt) : a ? iso(start + len) : null,
      anchorSource: a?.source || null,
      baseline: b.snap ? { at: b.snap.at, pct: b.pct, ...(b.live ? { source: "live" } : {}) } : null,
      k: round(k, 3),
      samples: samples.slice(0, 5).map((x) => ({ ...x, at: iso(x.at) })),
      confidence,
      events: c.events.slice(0, 5).map((e) => ({ at: iso(e.at), resetAt: e.resetAt ? iso(e.resetAt) : null, source: e.source })),
      alerts,
    };
  }

  return { scan, estimate, reset, calibrateSnapshot, observeLive, forgetLive, overflowIndex };
}
