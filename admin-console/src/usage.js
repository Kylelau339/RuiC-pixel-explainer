import fs from "node:fs";
import path from "node:path";
import { ECO_MODEL, KIMI_ECO, KIMI_PUBLIC, LOCKED, PUBLIC_MODEL, isInternalModel, isKimi, routeOf } from "./config.js";
import { dayKey, jsonlReader, num, parseJson } from "./util.js";

export const faceOf = (miss, hit, out, f = LOCKED.face) => (miss * f.input + hit * f.cache + out * f.output) / 1e6;

/** Incremental index of route-mix decisions. */
export function createRouteMix(dir) {
  const files = new Map();
  const days = new Map();
  const hours = new Map();
  const fallbackRows = [];
  let checked = 0;
  function refresh(force = false) {
    if (!force && Date.now() - checked < 5000) return;
    checked = Date.now();
    let names = [];
    try { names = fs.readdirSync(dir).filter((f) => /^routes-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort(); } catch { return; }
    for (const name of names) {
      let read = files.get(name);
      if (!read) {
        const fallback = name.slice(7, 17);
        read = jsonlReader(path.join(dir, name), (r) => add(fallback, r));
        files.set(name, read);
      }
      read();
    }
  }
  function add(fallback, r) {
    if (!r) return;
    const t = Date.parse(r.ts) / 1000;
    const day = Number.isFinite(t) ? dayKey(t) : fallback;
    let agg = days.get(day);
    if (!agg) { agg = { total: 0, pools: {}, upstream: {}, status: {}, reasons: {}, threshold: null }; days.set(day, agg); }
    agg.total += 1;
    const pool = r.pool || "unknown";
    agg.pools[pool] = (agg.pools[pool] || 0) + 1;
    const up = r.upstream_model || "unknown";
    agg.upstream[up] = (agg.upstream[up] || 0) + 1;
    const st = String(r.status ?? "unknown");
    agg.status[st] = (agg.status[st] || 0) + 1;
    const reason = String(r.reason || "unknown").replace(/\d+(\.\d+)?/g, (m, _d, off, full) => (full.slice(Math.max(0, off - 9), off).includes("T_simple") ? m : "N")).slice(0, 80);
    agg.reasons[reason] = (agg.reasons[reason] || 0) + 1;
    if (reason.includes("eco_fallback_1214") || reason.includes("cross_fallback_")) {
      fallbackRows.push({ day, ts: r.ts, pool, reason: String(r.reason || ""), client_model: r.client_model, upstream_model: up, status: r.status });
      if (fallbackRows.length > 200) fallbackRows.shift();
    }
    const th = /T_simple\s+(\d+)/.exec(r.reason || "");
    if (th) agg.threshold = Number(th[1]);
    if (Number.isFinite(t) && pool !== "model" && pool !== "kimi" && (up === "unknown" || isInternalModel(up))) {
      const h = Math.floor(t / 3600) * 3600;
      const a = hours.get(h) || { eco: 0, total: 0 };
      a.total += 1;
      if (routeOf(up) === "eco" || pool === "text_simple") a.eco += 1;
      hours.set(h, a);
    }
  }
  return {
    refresh,
    ecoShare: (hour) => { const a = hours.get(hour); return a?.total ? a.eco / a.total : null; },
    files: () => (refresh(), [...days].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([day, agg]) => ({ day, agg }))),
    recentRows: (maxDays = 7) => {
      refresh();
      const cutoff = dayKey(Math.floor(Date.now() / 1000) - (maxDays - 1) * 86400);
      const filtered = fallbackRows.filter((x) => x.day >= cutoff);
      return [{ day: cutoff, rows: filtered }];
    },
  };
}

/**
 * Compact, incrementally refreshed copy of consume logs. Each row carries the
 * model actually sent upstream.
 */
export function createUsageIndex(ledger, mix) {
  let rows = [];
  let cursor = 0;
  let inode = null;
  let checked = 0;
  let pricing = () => null;
  let pricingKey = "";
  const pricingAt = (r) => {
    const p = pricing(r.model);
    const e = p?.costHistory?.find((x) => r.t < x.until);
    return e ? { ...p, ...e.values } : p;
  };
  const kimi = KIMI_PUBLIC;
  let cloneKey = "";

  /** The public model a log row belongs to. The log scrubber rewrites -eco abilities to DeepSeek. */
  function publicOf(name, requested, upstream) {
    const own = (m) => (m === KIMI_ECO ? kimi : m);
    if (name && !isInternalModel(name)) return own(name);
    if (requested && !isInternalModel(requested)) return own(requested);
    if (!requested && isKimi(upstream)) return kimi;
    return PUBLIC_MODEL;
  }

  function refresh(force = false) {
    if (!force && Date.now() - checked < 5000) return rows;
    checked = Date.now();
    const id = ledger.identity();
    if (id !== inode) { rows = []; cursor = 0; inode = id; }
    mix.refresh();
    const clones = ledger.cloneMap(force);
    const key = [...clones].join();
    if (key !== cloneKey) {
      cloneKey = key;
      for (const r of rows) r.channel = clones.get(r.rawChannel) || r.rawChannel;
    }
    for (;;) {
      const batch = ledger.all(`SELECT id, user_id, created_at, channel_id, token_name, model_name, quota, prompt_tokens, completion_tokens, use_time, other
        FROM logs WHERE id > ? AND type = 2 ORDER BY id LIMIT 20000`, cursor);
      if (!batch.length) break;
      for (const l of batch) {
        const o = parseJson(l.other, {});
        const prompt = num(l.prompt_tokens);
        const hit = Math.min(prompt, num(o.cache_tokens));
        const out = num(l.completion_tokens);
        const requested = o.admin_info?.cd_requested_model || o.response_model?.requested_model || "";
        const upstream = o.admin_info?.cd_upstream_model || o.upstream_model_name || o.response_model?.upstream_model || "";
        const model = publicOf(l.model_name, requested, upstream);
        const ability = requested || (l.model_name && l.model_name !== PUBLIC_MODEL ? l.model_name : "");
        const route = model !== PUBLIC_MODEL ? "model" : ability ? routeOf(ability) : "";
        const group = num(o.group_ratio, 0);
        rows.push({
          id: l.id, user: l.user_id, t: l.created_at, channel: clones.get(l.channel_id) || l.channel_id || 0, rawChannel: l.channel_id || 0,
          model, upstream, ability, route, prompt, hit, out,
          quota: num(l.quota), seconds: num(l.use_time),
          cacheFree: o.cache_ratio === 0 || o.cache_ratio === "0",
          group,
          modelRatio: num(o.model_ratio, 0),
          zero: num(l.quota) === 0 || (o.group_ratio != null && group === 0),
          trial: String(l.token_name || "").startsWith("ext-trial"),
        });
      }
      cursor = batch[batch.length - 1].id;
    }
    return rows;
  }

  function lowerBound(list, t) {
    let lo = 0, hi = list.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].t < t) lo = m + 1; else hi = m; }
    return lo;
  }

  function range(start, end) {
    const list = refresh();
    // created_at is nearly monotonic with id; widen the search a little.
    const from = Math.max(0, lowerBound(list, start) - 200);
    const out = [];
    for (let i = from; i < list.length; i++) {
      const r = list[i];
      if (r.t >= end + 3600) break;
      if (r.t >= start && r.t < end) out.push(r);
    }
    return out;
  }

  let shares = { at: 0, map: new Map() };
  function ecoShare(hour) {
    if (Date.now() - shares.at > 60000) shares = { at: Date.now(), map: ledger.ecoShareByHour(0, 4e9) };
    return shares.map.get(hour) ?? mix.ecoShare(hour) ?? 0;
  }

  let maps = { at: 0, by: new Map() };
  function mapped(channel, model) {
    if (Date.now() - maps.at > 30000) maps = { at: Date.now(), by: new Map(ledger.channels().map((c) => [c.id, c.mapping])) };
    return maps.by.get(channel)?.[model] || "";
  }

  /** Splits a row into [upstreamModel, share] parts, keyed on the model actually sent upstream. */
  function parts(r) {
    if (r.upstream) return [[r.upstream, 1]];
    if (r.model !== PUBLIC_MODEL) {
      const ability = r.ability || r.model;
      const up = mapped(r.rawChannel, ability) || pricingAt(r)?.upstream || (ability === KIMI_PUBLIC ? KIMI_ECO : ability);
      return [[up, 1]];
    }
    if (r.ability && r.ability !== PUBLIC_MODEL && r.ability !== ECO_MODEL) return [[mapped(r.rawChannel, r.ability) || r.ability, 1]];
    if (r.route === "eco") return [[ECO_MODEL, 1]];
    if (r.route === "flash") return [[PUBLIC_MODEL, 1]];
    const s = ecoShare(Math.floor(r.t / 3600) * 3600);
    if (s <= 0) return [[PUBLIC_MODEL, 1]];
    if (s >= 1) return [[ECO_MODEL, 1]];
    return [[PUBLIC_MODEL, 1 - s], [ECO_MODEL, s]];
  }

  const faceTable = (r) => (r.model === PUBLIC_MODEL ? null : pricingAt(r)?.face) || LOCKED.face;
  const face = (r) => faceOf(r.prompt - r.hit, r.hit, r.out, faceTable(r));
  /** Sell value of a free cache hit, from the model ratio that was actually billed. */
  function forgone(r) {
    if (!r.cacheFree || !r.hit) return 0;
    const f = faceTable(r);
    const ratio = r.modelRatio > 0 ? r.modelRatio : f.input / 2;
    const cacheRatio = pricingAt(r)?.cacheRatio ?? (f.input > 0 ? f.cache / f.input : 0);
    return (r.hit * ratio * 2 * cacheRatio * r.group) / 1e6;
  }

  function buckets(start, end, { userId, channel } = {}) {
    const map = new Map();
    for (const r of range(start, end)) {
      if (userId && r.user !== Number(userId)) continue;
      if (channel && r.channel !== Number(channel)) continue;
      const hour = Math.floor(r.t / 3600) * 3600;
      const f = face(r);
      const ps = parts(r);
      for (const [up, share] of ps) {
        const key = `${hour}|${r.channel}|${r.user}|${r.model}|${up}|${r.route}|${r.zero ? 1 : 0}${r.trial ? 1 : 0}`;
        let b = map.get(key);
        if (!b) {
          b = { hour, channel: r.channel, user: r.user, model: r.model, upstream: up, route: r.route || (routeOf(up) === "eco" ? "eco" : "flash"), zero: r.zero, trial: r.trial,
            requests: 0, prompt: 0, completion: 0, cache: 0, face: 0, sellUsd: 0, forgoneUsd: 0, freeCacheFace: 0, seconds: 0, estimated: 0 };
          map.set(key, b);
        }
        b.requests += share; b.prompt += r.prompt * share; b.completion += r.out * share; b.cache += r.hit * share;
        b.face += f * share; b.sellUsd += (r.quota / LOCKED.quotaPerUsd) * share; b.seconds += r.seconds * share;
        if (r.cacheFree && r.hit) {
          const cf = (r.hit * faceTable(r).cache) / 1e6 * share;
          b.freeCacheFace += cf;
          b.forgoneUsd += forgone(r) * share;
        }
        if (!r.upstream && !r.route && r.model === PUBLIC_MODEL) b.estimated += share;
      }
    }
    return [...map.values()];
  }

  return { refresh, range, buckets, parts, face, faceTable, publicOf, forgone, cloneKey: () => cloneKey, setPricing: (fn, key = "") => { pricing = fn; pricingKey = key; }, pricingKey: () => pricingKey, modelPricing: (m) => pricing(m) };
}
