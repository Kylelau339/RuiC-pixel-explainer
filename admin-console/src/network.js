import path from "node:path";
import { LOCKED } from "./config.js";
import { jsonlReader, dayKey, iso, num, startOfDay, parseJson, rangeWindow, readJsonFile, redact, round, tailLines, ttlCache } from "./util.js";

function percentile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
}

const CLIENT_ERRORS = new Set(["model_not_found", "insufficient_user_quota", "invalid_request", "invalid_request_error", "empty_message_content", "context_length_exceeded", "unsupported_parameter"]);

const HEAL = [
  [/^removed empty directory (.+)$/, (m) => `已移除空的資料庫目錄 ${path.basename(m[1])}`],
  [/^left non-empty directory (.+)$/, (m) => `資料庫路徑被非空目錄佔用：${path.basename(m[1])}`],
  [/^new-api up after wal repair$/, () => "New API 已在修復資料庫後恢復"],
  [/^new-api restart attempted$/, () => "嘗試重新啟動 New API"],
  [/^routing recovered$/, () => "路由閘道已恢復"],
  [/^routing still down$/, () => "路由閘道仍無法連線"],
  [/^caddy start attempted$/, () => "嘗試啟動 Caddy"],
  [/^opcpay start attempted$/, () => "嘗試啟動付款服務"],
  [/^admin recovered$/, () => "營運台已恢復"],
  [/^admin still down$/, () => "營運台仍無法連線"],
  [/^admin down alert sent$/, () => "已寄出營運台中斷通知"],
  [/^(new-api|routing|caddy|opcpay|admin) (start attempted|restart attempted|recovered|still down|down alert sent)$/, (m) => {
    const who = { "new-api": "New API", routing: "路由閘道", caddy: "Caddy", opcpay: "付款服務", admin: "營運台" }[m[1]];
    return { "start attempted": `嘗試啟動 ${who}`, "restart attempted": `嘗試重新啟動 ${who}`, recovered: `${who} 已恢復`, "still down": `${who} 仍無法連線`, "down alert sent": `已寄出 ${who} 中斷通知` }[m[2]];
  }],
];
const healText = (t) => { for (const [re, f] of HEAL) { const m = re.exec(t); if (m) return f(m); } return t; };

export function createNetwork({ cfg, ledger, gateway, upstream }) {
  const cache = ttlCache(20000);

  const readProbes = jsonlReader(path.join(cfg.statusDir, "probes.jsonl"));
  function probes() {
    return cache.get("probes", () => {
      const rows = readProbes();
      const cutoff = Date.now() - 31 * 864e5;
      let i = 0;
      while (i < rows.length && !(Date.parse(rows[i]?.at) >= cutoff)) i++;
      if (i) rows.splice(0, i);
      return rows.filter((p) => p?.at);
    });
  }

  const credit = (p) => (p.state === "ok" ? 1 : p.state === "degraded" ? 0.5 : 0);
  const uptimeOf = (list, ms, now = Date.now()) => {
    const xs = list.filter((p) => now - Date.parse(p.at) <= ms);
    return { samples: xs.length, uptime: xs.length ? round(xs.reduce((t, p) => t + credit(p), 0) / xs.length, 4) : null };
  };
  const readKimi = jsonlReader(path.join(cfg.statusDir, "probes-kimi.jsonl"));
  function kimiProbe() {
    return cache.get("kimi-probe", () => {
      const rows = readKimi();
      const cutoff = Date.now() - 31 * 864e5;
      let i = 0;
      while (i < rows.length - 1 && !(Date.parse(rows[i]?.at) >= cutoff)) i++;
      if (i) rows.splice(0, i);
      const list = rows.filter((x) => x?.at);
      const p = list.at(-1);
      if (!p) return null;
      const stale = Date.now() - Date.parse(p.at) > 45 * 60000;
      return { at: p.at, state: stale ? "stale" : p.state, ms: p.ms ?? null, error: p.error ? redact(p.error) : undefined, day: uptimeOf(list, 864e5), week: uptimeOf(list, 7 * 864e5), recent: list.slice(-48).map((x) => ({ at: x.at, ms: x.ms, state: x.state })) };
    });
  }

  function probeIntervalMinutes() {
    const saved = readJsonFile(path.join(cfg.statusDir, "probe-schedule.json"), null);
    const n = Number(saved?.intervalMinutes);
    return n === 60 ? 60 : 10;
  }

  function status() {
    const list = probes();
    const latest = list[list.length - 1] || null;
    const now = Date.now();
    const window = (ms) => uptimeOf(list, ms, now);
    const byDay = new Map();
    for (const p of list) {
      const k = dayKey(Date.parse(p.at) / 1000);
      const d = byDay.get(k) || { day: k, samples: 0, score: 0, degraded: 0, down: 0, ms: 0 };
      d.samples += 1;
      d.score += credit(p);
      if (p.state === "degraded") d.degraded += 1; else if (p.state !== "ok") d.down += 1;
      d.ms += num(p.ms);
      byDay.set(k, d);
    }
    const today = startOfDay(Math.floor(now / 1000));
    const days = Array.from({ length: 30 }, (_, i) => {
      const k = dayKey(today - (29 - i) * 86400);
      const d = byDay.get(k);
      return d ? { day: k, samples: d.samples, uptime: round(d.score / d.samples, 4), degraded: d.degraded, down: d.down, avgMs: Math.round(d.ms / d.samples) } : { day: k, samples: 0, uptime: null, avgMs: null };
    });
    const incidents = [];
    let cur = null;
    for (const p of list) {
      if (p.state !== "ok") {
        if (!cur) { cur = { start: p.at, end: p.at, samples: 0, state: p.state, error: p.error || "", maxMs: 0 }; incidents.push(cur); }
        cur.end = p.at; cur.samples += 1;
        cur.maxMs = Math.max(cur.maxMs, num(p.ms));
        if (p.state === "down") cur.state = "down";
        if (p.error) cur.error = redact(p.error);
      } else cur = null;
    }
    const ageSec = latest ? Math.round((now - Date.parse(latest.at)) / 1000) : null;
    const intervalMinutes = probeIntervalMinutes();
    const staleAfterSec = intervalMinutes * 60 + 120;
    return {
      latest: latest && { ...latest, error: latest.error ? redact(latest.error) : undefined },
      state: !latest ? "unknown" : ageSec > staleAfterSec ? "stale" : latest.state,
      ageSec,
      intervalMinutes,
      realCompletion: latest ? typeof latest.completion_ok === "boolean" : false,
      day: window(864e5),
      week: window(7 * 864e5),
      days,
      recent: list.slice(-90).map((p) => ({ at: p.at, ms: p.ms, state: p.state })),
      incidents: incidents.slice(-12).reverse(),
      alertState: readJsonFile(path.join(cfg.statusDir, "alert-state.json"), null),
      kimi: kimiProbe(),
    };
  }

  function routeMix(days = 7) {
    const files = ledger.mix.files();
    const cutoff = dayKey(startOfDay(Math.floor(Date.now() / 1000)) - (days - 1) * 86400);
    const out = { available: files.length > 0, total: 0, pools: {}, upstream: {}, status: {}, reasons: {}, threshold: null, daily: [] };
    for (const { day, agg: a } of files) {
      if (day < cutoff) continue;
      out.total += a.total;
      for (const k of ["pools", "upstream", "status", "reasons"]) for (const [x, n] of Object.entries(a[k])) out[k][x] = (out[k][x] || 0) + n;
      if (a.threshold != null) out.threshold = a.threshold;
      out.daily.push({ day, total: a.total, eco: a.pools.text_simple || 0, full: a.pools.text_full || 0, vision: a.pools.vision || 0, kimi: a.pools.kimi || 0, model: a.pools.model || 0 });
    }
    out.reasons = Object.entries(out.reasons).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([reason, count]) => ({ reason, count }));
    return out;
  }

  async function detectors() {
    if (!gateway.configured) return null;
    try { return await gateway.sidecar("/api/admin/detectors", { timeout: 5000 }); }
    catch (e) { return { ok: false, error: e.message }; }
  }

  async function services() {
    const [routing, newapi, sidecar, det, edge, site] = await Promise.all([
      gateway.probe(`${cfg.routingBase}/health`),
      gateway.probe(`${cfg.newApiBase}/api/status`),
      gateway.probe(`${cfg.sidecarBase}/health`),
      detectors(),
      cfg.edgeProbeUrl ? gateway.probe(cfg.edgeProbeUrl, 6000) : null,
      cfg.siteProbeUrl ? gateway.probe(cfg.siteProbeUrl, 6000) : null,
    ]);
    const svc = (key, label, r, ok = r.ok) => ({ key, label, ok, status: r.status, ms: r.ms, error: r.error || null });
    const list = [
      svc("routing", "路由閘道", routing),
      svc("newapi", "New API 帳本與閘道", newapi, newapi.ok && newapi.data?.success !== false),
      svc("sidecar", "付款服務", sidecar),
    ];
    // Include Caddy probe sourced live from opcpay-sidecar /api/admin/detectors.
    const caddySvc = det?.services?.caddy || det?.detectors?.caddy || det?.caddy;
    if (caddySvc && typeof caddySvc === "object") {
      list.push({
        key: "caddy",
        label: "Caddy 反向代理",
        ok: Boolean(caddySvc.ok),
        status: caddySvc.status ?? (caddySvc.ok ? 200 : 0),
        ms: caddySvc.ms ?? null,
        error: caddySvc.error || null,
      });
    }
    // An unauthenticated /v1 probe is expected to be refused by the gateway.
    if (edge) list.push(svc("edge", "公開 /v1 入口", edge, cfg.edgeExpected.includes(edge.status)));
    if (site) list.push(svc("site", "客戶控制台", site, site.status > 0 && site.status < 400));
    return { list, routing: routing.data, detectors: det, stripe: sidecar.data?.stripe || null };
  }

  function latency(w) {
    const J = ledger.J;
    const rows = ledger.all(`SELECT created_at, channel_id, model_name, use_time, is_stream, completion_tokens, ${J("frt")} AS frt,
        ${J("stream_status.status")} AS ss, json_array_length(${J("admin_info.use_channel")}) AS tries
      FROM logs WHERE created_at >= ? AND created_at < ? AND type = 2`, w.start, w.end);
    const secs = rows.map((r) => r.use_time || 0).sort((a, b) => a - b);
    const ttft = rows.map((r) => r.frt).filter((v) => v > 0).sort((a, b) => a - b);
    const bands = { green: 0, orange: 0, red: 0 };
    for (const s of secs) bands[s <= 50 ? "green" : s <= 90 ? "orange" : "red"] += 1;
    const bucketSec = w.end - w.start > 2 * 86400 || !w.start ? 86400 : 3600;
    const series = new Map();
    const chans = new Map();
    const mods = new Map();
    const slot = (map, key, id) => { let x = map.get(key); if (!x) { x = { ...id, n: 0, sec: 0, ttft: 0, tn: 0, errors: 0, all: [] }; map.set(key, x); } return x; };
    const modelOf = (name) => ledger.usage.publicOf(name || "", "", "");
    const p95 = (x) => (x.all.length ? percentile(x.all.sort((a, b) => a - b), 0.95) : null);
    let retried = 0, streamErr = 0;
    for (const r of rows) {
      const k = Math.floor((r.created_at + 28800) / bucketSec) * bucketSec - 28800;
      const cid = ledger.sourceOf(r.channel_id);
      const mid = modelOf(r.model_name);
      for (const x of [slot(series, k, { t: k }), slot(chans, cid, { channel: cid }), slot(mods, mid, { model: mid })]) {
        x.n += 1; x.sec += r.use_time || 0; x.all.push(r.use_time || 0);
        if (r.frt > 0) { x.ttft += r.frt; x.tn += 1; }
      }
      if (r.tries > 1) retried += 1;
      if (r.ss === "error") streamErr += 1;
    }
    const errs = ledger.all(`SELECT created_at, channel_id, model_name, content, ${J("status_code")} AS code, ${J("error_code")} AS ec
      FROM logs WHERE created_at >= ? AND created_at < ? AND type = 5`, w.start, w.end);
    const groups = new Map();
    let serverErrors = 0;
    for (const e of errs) {
      const client = CLIENT_ERRORS.has(e.ec);
      if (!client) serverErrors += 1;
      const k = Math.floor((e.created_at + 28800) / bucketSec) * bucketSec - 28800;
      slot(series, k, { t: k }).errors += 1;
      const cid = ledger.sourceOf(e.channel_id);
      slot(chans, cid, { channel: cid }).errors += 1;
      if (e.model_name) { const mid = modelOf(e.model_name); slot(mods, mid, { model: mid }).errors += 1; }
      const g = `${e.code || "-"}|${e.ec || redact(e.content).slice(0, 60)}`;
      const x = groups.get(g) || { client, status: e.code || null, code: e.ec || "", sample: redact(e.content).slice(0, 160), count: 0, last: 0 };
      x.count += 1; x.last = Math.max(x.last, e.created_at);
      groups.set(g, x);
    }
    const names = new Map(ledger.channels().map((c) => [c.id, c.name]));
    const floor = (t) => Math.floor((t + 28800) / bucketSec) * bucketSec - 28800;
    const first = w.start ? floor(w.start) : series.size ? Math.min(...series.keys()) : null;
    if (first != null) for (let k = first; k < w.end; k += bucketSec) slot(series, k, { t: k });
    const summary = (x) => ({ requests: x.n, errors: x.errors, avgSec: x.n ? round(x.sec / x.n, 2) : null, p95Sec: p95(x), ttftMs: x.tn ? Math.round(x.ttft / x.tn) : null });
    return {
      requests: rows.length,
      errors: errs.length,
      errorRate: rows.length + errs.length ? round(errs.length / (rows.length + errs.length), 4) : 0,
      serverErrors,
      serverErrorRate: rows.length + serverErrors ? round(serverErrors / (rows.length + serverErrors), 4) : 0,
      p50: percentile(secs, 0.5),
      p95: percentile(secs, 0.95),
      p99: percentile(secs, 0.99),
      ttftP50: percentile(ttft, 0.5),
      ttftP95: percentile(ttft, 0.95),
      bands,
      retried,
      streamErrors: streamErr,
      bucketSec,
      series: [...series.values()].sort((a, b) => a.t - b.t).map((s) => ({ at: iso(s.t), ...summary(s) })),
      channels: [...chans.values()].sort((a, b) => b.n - a.n).map((c) => ({ channel: c.channel, name: names.get(c.channel) || `渠道 ${c.channel}`, ...summary(c) })),
      models: [...mods.values()].sort((a, b) => b.n - a.n).map((m) => ({ model: m.model, ...summary(m) })),
      errorGroups: [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 12).map((g) => ({ ...g, last: iso(g.last) })),
    };
  }

  function healLog(file, kind) {
    const t = tailLines(file, 64 * 1024);
    if (!t) return { available: false, lines: [], events: [] };
    const events = [];
    let lastAt = null;
    for (const raw of t.lines) {
      const line = redact(raw).slice(0, 240);
      const m = /^(\d{4}-\d\d-\d\dT[\d:.]+Z?)\s+(.*)$/.exec(line);
      const at = m ? iso(m[1]) : null;
      const text = m ? m[2] : line;
      if (at) lastAt = at;
      if (kind === "reaper") {
        const ch = /^ch(\d+)\s+(.*)$/.exec(text);
        if (ch && /RE-ENABLED/.test(ch[2])) events.push({ at, level: "success", channel: Number(ch[1]), text: `渠道 ${ch[1]} 已自動恢復` });
        else if (ch && /probe_http=(\d+)/.test(ch[2])) {
          const code = Number(/probe_http=(\d+)/.exec(ch[2])[1]);
          if (code !== 200) events.push({ at, level: "warning", channel: Number(ch[1]), text: `渠道 ${ch[1]} 探測失敗（${code}）` });
        } else if (/restarting new-api/.test(text)) events.push({ at: at || lastAt, level: "warning", text: "重新啟動 New API 以更新路由" });
      } else {
        events.push({ at, level: /still down|left non-empty/.test(text) ? "critical" : /recovered|up after/.test(text) ? "success" : "warning", text: healText(text) });
      }
    }
    return { available: true, modifiedAt: t.modifiedAt, events: events.slice(-30).reverse(), lines: t.lines.slice(-40).reverse().map((l) => redact(l).slice(0, 240)) };
  }

  function concurrency(inflight) {
    const pool = upstream?.state().pools[0];
    const cap = pool?.concurrency || LOCKED.odConcurrency;
    const gwMax = num(inflight?.max);
    const limit = gwMax > 0 ? Math.min(cap, gwMax) : cap;
    const mismatch = gwMax > 0 && gwMax !== cap;
    const raw = inflight?.active ?? inflight?.total;
    if (raw == null || !Number.isFinite(Number(raw))) return { active: null, limit, poolCap: cap, gatewayMax: gwMax || null, mismatch, level: "unknown" };
    const active = Number(raw), waiting = num(inflight.waiting);
    const ratio = limit ? active / limit : 0;
    const level = active >= limit || (waiting > 0 && ratio >= 0.75) ? "at_cap" : waiting > 0 || ratio >= 0.75 ? "near" : "ok";
    return { active, waiting, limit, poolCap: cap, mismatch, ratio: round(ratio, 3), level, gatewayMax: gwMax || null, pass: inflight.pass ?? null, payg: inflight.payg ?? null };
  }

  async function payments() {
    if (!gateway.configured) return null;
    try { return await gateway.sidecar("/api/pay/admin/status", { timeout: 5000 }); } catch (e) { return { ok: false, error: e.message }; }
  }

  async function report(range) {
    const w = rangeWindow(range || "24h");
    const [svc, pay] = await Promise.all([services(), payments()]);
    const lat = cache.get(`lat:${w.range}`, () => latency(w));
    const o = ledger.options();
    const r = svc.routing || {};
    const inflight = r.inflight || null;
    return {
      range: w.range,
      status: status(),
      services: svc.list,
      detectors: svc.detectors || null,
      payments: pay,
      host: ledger.instance(),
      latency: lat,
      gateway: svc.routing ? {
        inflight,
        concurrency: concurrency(inflight),
        retries: r.upstream_retries,
        retryOn: r.failover_retry_on || [],
        sseKeepaliveMs: r.sse_keepalive_ms,
        clientKeepaliveMs: r.client_keepalive_ms,
        streamBootstrapRetries: r.stream_bootstrap_retries,
        softMapEdge: r.soft_map_cf_edge,
        maxTokensCap: r.max_tokens_cap,
        crossFallback: r.cross_fallback || null,
      } : null,
      policy: {
        retryTimes: num(o.RetryTimes, 0),
        retryCodes: o.AutomaticRetryStatusCodes || "",
        autoDisable: o.AutomaticDisableChannelEnabled === "true",
        autoDisableCodes: o.AutomaticDisableStatusCodes || "",
        autoDisableKeywords: o.AutomaticDisableKeywords || "",
        disableThreshold: num(o.ChannelDisableThreshold, 5),
        autoEnable: o.AutomaticEnableChannelEnabled === "true",
        registerEnabled: o.RegisterEnabled !== "false",
        groups: Object.keys(ledger.optionMap("GroupRatio")),
        rateLimit: {
          enabled: o.ModelRequestRateLimitEnabled === "true",
          total: num(o.ModelRequestRateLimitCount),
          success: num(o.ModelRequestRateLimitSuccessCount),
          minutes: num(o.ModelRequestRateLimitDurationMinutes, 1),
          groups: parseJson(o.ModelRequestRateLimitGroup, {}),
        },
      },
      selfHeal: healLog(cfg.selfHealLog, "heal"),
      reaper: healLog(cfg.reaperLog, "reaper"),
      channelSnapshot: readJsonFile(path.join(cfg.configDir, "upstream-channels-status.json"), null),
    };
  }

  return { status, kimiProbe, routeMix, services, report, latency, concurrency, payments, healLog, invalidate: () => cache.clear() };
}
