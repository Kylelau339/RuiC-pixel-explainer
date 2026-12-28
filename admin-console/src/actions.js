import { isIP } from "node:net";
import { KIMI_ECO, KIMI_PUBLIC, KIMI_TAG, ECO_MODEL, LOCKED, PUBLIC_MODEL, QUOTA_PER_DEEP } from "./config.js";
import { newTokenKey } from "./ledger-writer.js";
import { jsonObject, multiplierFor, upstreamUrl } from "./upstream.js";
import { HttpError, bad, iso, num, parseJson, str } from "./util.js";

export function amount(v, { min = 0.01, max = 100000, label = "數值" } = {}) {
  const n = Number(v);
  if (v === "" || v == null || !Number.isFinite(n) || n < min || n > max) throw bad("invalid_amount", `${label}需介於 ${min} 到 ${max}`);
  return n;
}

const MANAGED_GROUPS = new Set(["default", "standard", "promo", "pentest"]);
const MODEL_ID = /^[\w.:/-]+$/;
const list = (v) => [...new Set((Array.isArray(v) ? v : String(v || "").split(",")).map((x) => str(x, 120)).filter(Boolean))];

export function createActions({ cfg, ledger, gateway, writer, upstream, passes, store, routing, modelPricing }) {
  const done = (r) => { ledger.invalidate(); return r; };

  function channelRow(cid) {
    const c = ledger.channels().find((x) => x.id === Number(cid));
    if (!c) throw new HttpError(404, "not_found", "找不到渠道");
    return c;
  }

  const cloneOf = (c) => (c.cloneId ? ledger.channels().find((x) => x.id === c.cloneId) || null : null);
  const cloneError = (c) => new HttpError(409, "clone_channel", `此渠道是 Kimi 分身，請改為操作來源渠道 #${c.sourceId}`);
  const checkTag = (tag) => { if (String(tag || "").startsWith(KIMI_TAG)) throw bad("invalid_tag", `${KIMI_TAG} 開頭的標籤保留給 Kimi 分身渠道`); };
  const checkModels = (models) => { if (models.some((m) => m === KIMI_PUBLIC || m === KIMI_ECO)) throw bad("invalid_model", `${KIMI_PUBLIC} 只由 Kimi 分身渠道提供`); };
  const setStatus = (cid, enabled) => gateway.newApi(`/api/channel/${cid}/status`, { method: "POST", body: { status: enabled ? 1 : 2 } });

  /** Copies the fields a Kimi clone shares with its source. */
  async function syncClone(c, body) {
    const k = cloneOf(c);
    if (!k) return;
    const cur = (await gateway.newApi(`/api/channel/${k.id}`)).data;
    if (!cur) throw new HttpError(404, "not_found", "找不到 Kimi 分身渠道");
    const next = { id: cur.id, name: cur.name, tag: cur.tag, remark: cur.remark, models: cur.models, model_mapping: cur.model_mapping };
    for (const f of ["group", "priority", "weight", "auto_ban", "base_url", "setting", "settings", "param_override", "header_override", "key"]) {
      if (body[f] !== undefined) next[f] = body[f];
    }
    await gateway.newApi("/api/channel/", { method: "PUT", body: next });
  }

  /** Creates the Kimi clone for a new account once Kimi is enabled on the same upstream. */
  async function addClone(cid, channel) {
    const chans = ledger.channels();
    const models = list(channel.models);
    if (!models.includes(PUBLIC_MODEL) || !chans.some((c) => c.sourceId && c.baseUrl === channel.base_url)) return null;
    const clone = { ...channel, name: `Kimi #${cid}`, tag: `${KIMI_TAG}${cid}`, remark: `kimi-only channel for source ${cid}`, models: KIMI_PUBLIC, model_mapping: JSON.stringify({ [KIMI_PUBLIC]: KIMI_ECO }), test_model: KIMI_PUBLIC, status: 2 };
    const r = await gateway.newApi("/api/channel/", { method: "POST", body: { mode: "single", channel: clone } });
    ledger.invalidate();
    return r.data?.ids?.[0] ?? ledger.channels().find((c) => c.sourceId === cid)?.id ?? null;
  }

  const heldClone = (c) => store.doc("clone_held", {})[c.id] || null;
  const holdClone = (cid, reason) => store.updateDoc("clone_held", {}, (d) => { if (reason) d[cid] = reason; else delete d[cid]; });

  /** Tests a new Kimi clone and keeps it off when it fails or the plan's Kimi support is unconfirmed. */
  async function checkClone(cid, cloneId, tier) {
    if (!cloneId) return null;
    const t = await testChannel(cloneId, KIMI_PUBLIC);
    const reason = !t.ok ? `Kimi 測試失敗：${t.error}` : ["pro", "max"].includes(tier) ? "此方案是否支援 Kimi Eco 尚未確認，確認後可手動啟用" : null;
    holdClone(cid, reason);
    return { ...t, held: reason };
  }

  /** Groups that at least one active channel serves. */
  function servedGroups() {
    const ratios = ledger.optionMap("GroupRatio");
    const active = ledger.channels().filter((c) => c.state === "active");
    const custom = (store?.doc("models", []) || []).filter((m) => m.status === "published");
    const only = new Map(custom.filter((m) => m.groups?.length).map((m) => [m.name, m.groups]));
    const needed = new Set([PUBLIC_MODEL, ECO_MODEL, ...custom.map((m) => m.name)]);
    const models = [...needed].filter((m) => active.some((c) => c.models.includes(m)));
    return Object.keys(ratios).filter((g) => active.some((c) => c.groups.includes(g)) && models.every((m) => (only.has(m) && !only.get(m).includes(g)) || active.some((c) => c.groups.includes(g) && c.models.includes(m))));
  }

  function requireServed(group) {
    if (!Object.hasOwn(ledger.optionMap("GroupRatio"), group)) throw bad("invalid_group", "此群組沒有設定倍率");
    if (!servedGroups().includes(group)) throw bad("group_unserved", `沒有啟用中的渠道服務群組 ${group}`);
  }

  /** Refuses a change that would leave a model and group pair without any active channel. */
  function guardCoverage(changes) {
    const chans = ledger.channels();
    const pairs = (c) => (c.state === "active" ? c.models.flatMap((m) => c.groups.map((g) => `${m} / ${g}`)) : []);
    const before = new Set(chans.flatMap(pairs));
    const after = new Set(chans.flatMap((c) => pairs(changes.has(c.id) ? { ...c, ...changes.get(c.id) } : c)));
    const lost = [...before].filter((p) => !after.has(p));
    if (lost.length) throw new HttpError(409, "last_channel", `此操作會讓以下模型與群組沒有可用渠道：${lost.slice(0, 6).join("、")}${lost.length > 6 ? " 等" : ""}`, { lost });
  }

  function unmapped(pool, models, mapping) {
    if (!pool) return [];
    return [...new Set(models.filter((m) => !ledger.usage.modelPricing(m)).map((m) => mapping[m] || m))].filter((m) => !multiplierFor(pool, m).known);
  }

  async function channelStatus(cid, enabled, { force = false } = {}) {
    const c = channelRow(cid);
    if (c.sourceId && enabled && ledger.channels().find((x) => x.id === c.sourceId)?.state === "disabled") throw new HttpError(409, "source_disabled", `請先啟用來源渠道 #${c.sourceId}`);
    const k = cloneOf(c);
    if (enabled && !c.sourceId) {
      const held = heldClone(c);
      if (k && k.state === "disabled" && held) {
        const t = await testChannel(k.id, KIMI_PUBLIC);
        if (!t.ok || held.startsWith("此方案")) { await setStatus(c.id, true); return done({ id: c.id, enabled, cloneId: k.id, cloneHeld: t.ok ? held : t.error }); }
        holdClone(c.id, null);
      }
    }
    if (!enabled && !force) guardCoverage(new Map([c, k].filter(Boolean).map((x) => [x.id, { state: "disabled" }])));
    if (c.sourceId && enabled) holdClone(c.sourceId, null);
    if (k && !enabled) await setStatus(k.id, false);
    await setStatus(c.id, enabled);
    if (k && enabled && k.state === "disabled") await setStatus(k.id, true);
    return done({ id: c.id, enabled, cloneId: k?.id ?? null });
  }

  async function updateChannel(cid, patch) {
    const live = channelRow(cid);
    if (live.sourceId) throw cloneError(live);
    if (patch.tag != null) checkTag(str(patch.tag, 60));
    const cur = (await gateway.newApi(`/api/channel/${live.id}`)).data;
    if (!cur) throw new HttpError(404, "not_found", "找不到渠道");
    const body = {
      id: cur.id, name: cur.name, models: cur.models, group: cur.group, model_mapping: cur.model_mapping,
      priority: live.routePriority, weight: live.routeWeight, tag: cur.tag, remark: cur.remark, auto_ban: cur.auto_ban,
    };
    if (patch.name != null) body.name = str(patch.name, 80) || cur.name;
    if (patch.priority != null && patch.priority !== "") body.priority = Math.trunc(amount(patch.priority, { min: -1000, max: 1000, label: "優先級" }));
    if (patch.weight != null && patch.weight !== "") body.weight = Math.trunc(amount(patch.weight, { min: 0, max: 10000, label: "權重" }));
    if (patch.tag != null) body.tag = str(patch.tag, 60);
    if (patch.remark != null) body.remark = str(patch.remark, 255);
    if (patch.autoBan != null) body.auto_ban = patch.autoBan ? 1 : 0;
    if (patch.baseUrl != null) body.base_url = upstreamUrl(cfg, patch.baseUrl);
    let groups = live.groups;
    if (patch.groups != null) {
      groups = list(patch.groups);
      if (!groups.includes("default")) throw bad("default_group_required", "渠道必須保留 default 群組");
      body.group = groups.join(",");
    }
    let models = live.models;
    if (patch.models != null) {
      models = list(patch.models);
      if (!models.length || models.some((m) => !MODEL_ID.test(m))) throw bad("invalid_model", "渠道模型清單無效");
      checkModels(models);
      body.models = models.join(",");
    }
    let mapping = Object.fromEntries(Object.entries(live.mapping).filter(([k]) => models.includes(k)));
    if (patch.mapping != null) {
      mapping = {};
      for (const [k, v] of Object.entries(patch.mapping)) {
        const target = str(v, 120);
        if (!target) continue;
        if (!models.includes(k)) throw bad("invalid_mapping", `渠道沒有模型 ${k}`);
        if (!MODEL_ID.test(target)) throw bad("invalid_mapping", "上游模型名稱格式無效");
        mapping[k] = target;
      }
    }
    if (patch.mapping != null || patch.models != null) body.model_mapping = Object.keys(mapping).length ? JSON.stringify(mapping) : "";
    if (patch.testModel != null) {
      const t = str(patch.testModel, 120);
      if (t && !models.includes(t)) throw bad("invalid_model", "測試模型需在模型清單內");
      body.test_model = t;
    } else if (live.testModel && !models.includes(live.testModel)) body.test_model = models[0];
    if (patch.setting != null) body.setting = jsonObject(patch.setting, "setting");
    if (patch.settings != null) body.settings = jsonObject(patch.settings, "settings") || "{}";
    if (patch.paramOverride != null) body.param_override = jsonObject(patch.paramOverride, "參數覆寫");
    if (patch.headerOverride != null) {
      if (String(patch.headerOverride).includes("***")) throw bad("redacted_value", "請重新輸入完整的標頭覆寫");
      body.header_override = jsonObject(patch.headerOverride, "標頭覆寫");
    }
    if (patch.key) body.key = String(patch.key).trim();
    if ((patch.groups != null || patch.models != null) && !patch.force) {
      const changes = new Map([[live.id, { models, groups }]]);
      if (live.cloneId) changes.set(live.cloneId, { groups });
      guardCoverage(changes);
    }
    await gateway.newApi("/api/channel/", { method: "PUT", body });
    await syncClone(live, body);
    if (patch.key) upstream.quota.reset(live.id);
    return done({ id: cur.id, unmapped: unmapped(upstream.resolver()(live.id).pool, models, mapping) });
  }

  /** Edits a channel's model or group lists without disturbing its effective routing priority. */
  async function patchChannelLists(cid, edit) {
    const live = ledger.channels().find((c) => c.id === Number(cid));
    if (live?.sourceId) throw cloneError(live);
    const cur = (await gateway.newApi(`/api/channel/${Number(cid)}`)).data;
    if (!cur) throw new HttpError(404, "not_found", "找不到渠道");
    const models = String(cur.models || "").split(",").filter(Boolean);
    const groups = String(cur.group || "").split(",").filter(Boolean);
    const mapping = { ...parseJson(cur.model_mapping, {}) };
    const next = edit({ models: [...models], groups: [...groups], mapping: { ...mapping } });
    if (!next) return false;
    if (!next.models.length) throw bad("empty_models", "渠道至少需要一個模型");
    const body = {
      id: cur.id, name: cur.name, tag: cur.tag, remark: cur.remark, auto_ban: cur.auto_ban,
      priority: live ? live.routePriority : cur.priority, weight: live ? live.routeWeight : cur.weight,
      models: next.models.join(","), group: next.groups.join(","),
      model_mapping: Object.keys(next.mapping).length ? JSON.stringify(next.mapping) : "{}",
    };
    if (cur.test_model && !next.models.includes(cur.test_model)) body.test_model = next.models[0] || "";
    await gateway.newApi("/api/channel/", { method: "PUT", body });
    if (live) await syncClone(live, body);
    ledger.invalidate();
    return true;
  }

  async function createChannel(input, by = "") {
    const key = String(input.key || "").trim();
    if (!key) throw bad("key_required", "請填寫上游金鑰");
    const name = str(input.name, 80);
    if (!name) throw bad("name_required", "請填寫渠道名稱");
    const pools = upstream.state().pools;
    const pool = pools.find((p) => p.id === input.poolId) || pools[0];
    let p = pool.profile;
    checkTag(str(input.tag, 60));
    if (input.templateId) {
      const tpl = channelRow(input.templateId);
      if (tpl.sourceId) throw cloneError(tpl);
      const t = (await gateway.newApi(`/api/channel/${Number(input.templateId)}`)).data;
      if (!t) throw new HttpError(404, "not_found", "找不到範本渠道");
      p = { type: t.type, baseUrl: t.base_url, models: list(t.models), groups: list(t.group), mapping: parseJson(t.model_mapping, {}), setting: t.setting, settings: t.settings, testModel: t.test_model };
    }
    const baseUrl = upstreamUrl(cfg, input.baseUrl || p.baseUrl);
    const extra = input.models || input.templateId ? [] : (store?.doc("models", []) || []).filter((m) => m.status === "published" && m.poolId === pool.id && !m.channelIds?.length);
    const models = input.models ? list(input.models) : [...new Set([...p.models, ...extra.map((m) => m.name)])];
    if (!models.length || models.some((m) => !MODEL_ID.test(m))) throw bad("invalid_model", "渠道模型清單無效");
    checkModels(models);
    const groups = input.groups ? list(input.groups) : p.groups;
    if (!groups.includes("default")) throw bad("default_group_required", "渠道必須保留 default 群組");
    const mapping = Object.fromEntries(Object.entries(input.mapping || { ...p.mapping, ...Object.fromEntries(extra.filter((m) => m.upstreamModel !== m.name).map((m) => [m.name, m.upstreamModel])) }).filter(([k, v]) => models.includes(k) && v));
    const account = input.account || null;
    if (account && account.tier && !pool.tiers[account.tier]) throw bad("invalid_tier", "此帳號池沒有這個方案");
    if (account?.monthlyUsd != null && !(Number(account.monthlyUsd) >= 0)) throw bad("invalid_fee", "月費無效");
    const channel = {
      type: p.type || 1, name, key, base_url: baseUrl, models: models.join(","), group: groups.join(","),
      model_mapping: Object.keys(mapping).length ? JSON.stringify(mapping) : "",
      setting: p.setting || "", settings: p.settings || "", test_model: models.includes(p.testModel) ? p.testModel : models[0],
      priority: Math.trunc(num(input.priority, 0)), weight: Math.max(0, Math.trunc(num(input.weight, 0))),
      tag: str(input.tag, 60), auto_ban: 1, status: 2,
    };
    const drafts = (store.doc("models", []) || []).filter((m) => !m.preset && models.includes(m.name) && ["draft", "testing", "retired"].includes(m.status));
    if (drafts.length > 1) throw bad("invalid_model", "新渠道一次只能暫存一個草稿模型");
    if (drafts.length) {
      const m = drafts[0];
      if (!mapping[m.name] && m.upstreamModel && m.upstreamModel !== m.name) {
        mapping[m.name] = m.upstreamModel;
        channel.model_mapping = JSON.stringify(mapping);
      }
      await routing.requireSupport();
      await routing.write((d) => { if (!d.hidden_models.includes(m.name)) d.hidden_models.push(m.name); });
    }
    const r = await gateway.newApi("/api/channel/", { method: "POST", body: { mode: "single", channel } });
    ledger.invalidate();
    const cid = r.data?.ids?.[0] ?? ledger.channels().filter((c) => c.name === name).at(-1)?.id;
    if (!cid) throw new HttpError(502, "channel_unknown", "渠道已建立但無法取得編號");
    if (drafts.length) {
      const m = drafts[0];
      store.updateDoc("model_staged", {}, (d) => { d[cid] = m.name; });
      store.updateDoc("models", [], (xs) => {
        const x = xs.find((y) => y.id === m.id);
        if (x && (x.channelIds?.length || !account || x.poolId !== pool.id)) x.channelIds = [...new Set([...(x.channelIds?.length ? x.channelIds : upstream.state().accounts.filter((a) => a.poolId === x.poolId && !a.archived && a.channelId).map((a) => a.channelId)), cid])];
      });
      await gateway.setModelPricing(m.name, modelPricing(m));
    }
    upstream.quota.reset(cid);
    let accountId = null;
    if (account) accountId = upstream.saveAccount({ ...account, poolId: pool.id, channelId: cid, label: account.label || name }, null, by).id;
    const tests = [];
    for (const m of models) tests.push({ model: m, ...(await testChannel(cid, m)) });
    const passed = tests.every((t) => t.ok);
    const staged = drafts.length > 0;
    if (staged && passed && input.enable !== false) {
      // Publishing the draft model turns this channel on.
      store.updateDoc("model_parked", {}, (d) => { d[cid] = drafts[0].name; });
      store.updateDoc("model_staged", {}, (d) => { delete d[cid]; });
    }
    const enabled = passed && input.enable !== false && !staged;
    const cloneId = await addClone(cid, channel);
    const kimi = await checkClone(cid, cloneId, account?.tier || pool.defaultTier);
    if (enabled) {
      await setStatus(cid, true);
      if (cloneId && !kimi.held) await setStatus(cloneId, true);
    }
    return done({ id: cid, cloneId, kimi, accountId, enabled, staged, tests, unmapped: unmapped(pool, models, mapping) });
  }

  async function testChannel(cid, model) {
    const c = ledger.channels().find((x) => x.id === Number(cid));
    const target = model || c?.testModel || c?.models[0] || PUBLIC_MODEL;
    const t = Date.now();
    try {
      const r = await gateway.newApi(`/api/channel/test/${Number(cid)}`, { query: { model: target }, timeout: 60000 });
      return done({ ok: true, model: target, ms: Math.round(num(r.time) * 1000) || Date.now() - t });
    } catch (e) {
      if (e.code === "gateway_scope_missing") throw e;
      return { ok: false, model: target, ms: Date.now() - t, error: e.message };
    }
  }

  async function copyChannel(cid) {
    const c = channelRow(cid);
    if (c.sourceId) throw cloneError(c);
    const r = await gateway.newApi(`/api/channel/copy/${c.id}`, { method: "POST", query: { suffix: "-copy", reset_balance: "true" } });
    const nid = r.data?.id;
    if (nid && c.state === "active") await gateway.newApi(`/api/channel/${nid}/status`, { method: "POST", body: { status: 2 } });
    let cloneId = null;
    if (nid && c.cloneId) {
      const row = ledger.one("SELECT * FROM channels WHERE id = ?", nid);
      const { id: _i, used_quota: _u, balance: _b, test_time: _t, response_time: _r, other_info: _o, created_time: _c, balance_updated_time: _bu, ...copy } = row;
      cloneId = await addClone(nid, copy);
      if (cloneId) await checkClone(nid, cloneId, upstream.resolver()(c.id).acc?.tier);
    }
    return done({ id: nid ?? null, cloneId });
  }

  async function deleteChannels(ids, { force = false } = {}) {
    const picked = [...new Set(ids.map(Number))].map(channelRow);
    if (!picked.length) throw bad("invalid_ids", "請選擇渠道");
    const chans = ledger.channels();
    for (const c of picked) if (c.sourceId && chans.some((x) => x.id === c.sourceId) && !picked.some((x) => x.id === c.sourceId)) throw cloneError(c);
    const rows = [...new Map(picked.flatMap((c) => [c, cloneOf(c)]).filter(Boolean).map((c) => [c.id, c])).values()];
    if (!force) guardCoverage(new Map(rows.map((c) => [c.id, { state: "disabled" }])));
    await gateway.newApi("/api/channel/batch", { method: "POST", body: { ids: rows.map((c) => c.id) } });
    for (const c of rows) {
      upstream.retireChannel(c.id);
      holdClone(c.id, null);
    }
    return done({ ids: rows.map((c) => c.id) });
  }

  async function batchChannelStatus(ids, enabled, { force = false } = {}) {
    const picked = [...new Set(ids.map(Number))].map(channelRow);
    if (!picked.length) throw bad("invalid_ids", "請選擇渠道");
    if (enabled) for (const c of picked) if (c.sourceId && !picked.some((x) => x.id === c.sourceId) && ledger.channels().find((x) => x.id === c.sourceId)?.state === "disabled") throw new HttpError(409, "source_disabled", `請先啟用來源渠道 #${c.sourceId}`);
    const rows = [...new Map(picked.flatMap((c) => {
      const k = cloneOf(c);
      return [c, k && (!enabled || (k.state === "disabled" && !heldClone(c))) ? k : null];
    }).filter(Boolean).map((c) => [c.id, c])).values()];
    if (!enabled && !force) guardCoverage(new Map(rows.map((c) => [c.id, { state: "disabled" }])));
    await gateway.newApi("/api/channel/status/batch", { method: "POST", body: { ids: rows.map((c) => c.id), status: enabled ? 1 : 2 } });
    return done({ ids: rows.map((c) => c.id), enabled });
  }

  async function fixChannels() {
    // Rebuilding abilities copies channels.priority, so align it with the effective routing priority first.
    for (const c of ledger.channels()) if (!c.sourceId && (c.priority !== c.routePriority || c.weight !== c.routeWeight)) await updateChannel(c.id, {});
    const r = await gateway.newApi("/api/channel/fix", { method: "POST", body: {}, timeout: 60000 });
    return done({ fixed: r.data?.success ?? 0, failed: r.data?.fails ?? 0 });
  }

  function checkHold(uid, force) {
    if (!force && passes?.openHold?.(uid)) throw new HttpError(409, "pass_hold", "此客戶目前有進行中的通行證額度暫扣，調整餘額可能造成帳務不一致");
  }

  function noteCredit(uid, deep, note, by) {
    if (!(deep > 0)) return;
    store.updateDoc("manual_credits", [], (xs) => [...xs, { userId: uid, deep, note: str(note, 200), by: by || "", at: new Date().toISOString() }].slice(-5000));
  }

  async function adjustBalance(uid, deep, note, { force = false, by } = {}) {
    const u = ledger.user(uid);
    if (!u) throw new HttpError(404, "not_found", "找不到客戶");
    const d = Number(deep);
    if (!Number.isFinite(d) || d === 0 || Math.abs(d) > 100000) throw bad("invalid_amount", "Deep 數量無效");
    if (!str(note)) throw bad("note_required", "請填寫調整原因");
    checkHold(u.id, force);
    const value = Math.round(Math.abs(d) * QUOTA_PER_DEEP);
    await gateway.newApi("/api/user/manage", { method: "POST", body: { id: u.id, action: "add_quota", mode: d > 0 ? "add" : "subtract", value } });
    noteCredit(u.id, d, note, by);
    return done({ id: u.id, deep: d, before: u.balanceDeep });
  }

  async function overrideBalance(uid, deep, note, { force = false, by } = {}) {
    const u = ledger.user(uid);
    if (!u) throw new HttpError(404, "not_found", "找不到客戶");
    const d = amount(deep, { min: 0, max: 100000, label: "Deep" });
    if (!str(note)) throw bad("note_required", "請填寫調整原因");
    checkHold(u.id, force);
    await gateway.newApi("/api/user/manage", { method: "POST", body: { id: u.id, action: "add_quota", mode: "override", value: Math.round(d * QUOTA_PER_DEEP) } });
    noteCredit(u.id, d - u.balanceDeep, note, by);
    return done({ id: u.id, deep: d, before: u.balanceDeep });
  }

  async function updateUser(uid, patch) {
    const u = ledger.user(uid);
    if (!u) throw new HttpError(404, "not_found", "找不到客戶");
    const group = patch.group != null ? str(patch.group, 40) : u.group;
    if (group !== u.group) requireServed(group);
    await gateway.newApi("/api/user/", {
      method: "PUT",
      body: {
        id: u.id,
        username: u.username,
        display_name: patch.displayName != null ? str(patch.displayName, 20) : u.displayName,
        group,
        remark: patch.remark != null ? str(patch.remark, 255) : u.remark,
      },
    });
    if (group !== u.group) {
      const usable = new Set(ledger.usableGroups(group));
      for (const t of ledger.all(`SELECT DISTINCT "group" AS g FROM tokens WHERE user_id = ? AND deleted_at IS NULL AND "group" != ''`, u.id)) {
        if (t.g === u.group || !usable.has(t.g)) writer.unpinTokens(u.id, t.g);
      }
    }
    return done({ id: u.id, group });
  }

  async function userStatus(uid, enabled) {
    const u = ledger.user(uid);
    if (!u) throw new HttpError(404, "not_found", "找不到客戶");
    if (u.role >= 10) throw bad("protected_user", "不能變更管理員帳號狀態");
    const { revoked } = writer.setUserStatus(u.id, enabled);
    return done({ id: u.id, enabled, revokedSessions: revoked });
  }

  async function createUser(input) {
    const username = str(input.username, 20);
    const password = String(input.password || "");
    if (!/^[\w.@-]{2,20}$/.test(username)) throw bad("invalid_username", "帳號需為 2 到 20 個英數字元");
    if (password.length < 8 || password.length > 128) throw bad("invalid_password", "密碼需為 8 到 128 個字元");
    await gateway.newApi("/api/user/", { method: "POST", body: { username, password, display_name: str(input.displayName, 20) || username, role: 1 } });
    ledger.invalidate();
    const row = ledger.one("SELECT id FROM users WHERE username = ? AND deleted_at IS NULL", username);
    return { id: row?.id ?? null, username };
  }

  function customerRow(uid) {
    const u = ledger.user(uid);
    if (!u) throw new HttpError(404, "not_found", "找不到客戶");
    if (u.role >= 10) throw bad("protected_user", "不能修改管理員帳號");
    return u;
  }
  async function deleteUser(uid) { const u = customerRow(uid); writer.deleteUser(u.id); return done({ id: u.id }); }
  async function resetTwoFactor(uid) { const u = customerRow(uid); writer.resetTwoFactor(u.id); return done({ id: u.id }); }
  async function sendPasswordReset(uid) {
    const u = customerRow(uid);
    if (!u.email) throw bad("no_email", "此客戶沒有電子郵件");
    await gateway.newApi("/api/reset_password", { query: { email: u.email }, auth: false });
    return { id: u.id };
  }

  async function setGroupRatio(group, ratio, { attach = true } = {}) {
    const g = str(group, 40);
    if (!/^[a-z0-9_-]{2,32}$/.test(g)) throw bad("invalid_group", "群組名稱只能使用小寫英數、底線或連字號");
    if (MANAGED_GROUPS.has(g)) throw bad("managed_group", "此群組倍率由售價設定管理");
    const tiers = store.doc("membership", {});
    if (tiers.enabled && (tiers.tiers || []).some((t) => !t.base && t.group === g)) throw bad("managed_group", "此群組倍率由會員等級管理");
    const r = amount(ratio, { min: 0.01, max: 5, label: "倍率" });
    const isNew = !Object.hasOwn(ledger.optionMap("GroupRatio"), g);
    await gateway.patchOptionMap("GroupRatio", { [g]: r });
    let attached = 0;
    if (isNew && attach) attached = await attachGroup(g);
    return done({ group: g, ratio: r, attached });
  }

  /** Adds a group to every channel that serves default. */
  async function attachGroup(g) {
    if (!Object.hasOwn(ledger.optionMap("GroupRatio"), g)) {
      ledger.invalidate();
      if (!Object.hasOwn(ledger.optionMap("GroupRatio"), g)) throw bad("invalid_group", "此群組沒有設定倍率");
    }
    let n = 0;
    for (const c of ledger.channels()) {
      if (c.sourceId || !c.groups.includes("default") || c.groups.includes(g)) continue;
      if (await patchChannelLists(c.id, (x) => ({ ...x, groups: [...x.groups, g] }))) n++;
    }
    return n;
  }

  async function setPricing(input) {
    const body = { force_billing_sync: true };
    const std = {};
    if (input.peak != null && input.peak !== "") std.peak = { group_ratio: amount(input.peak, { min: 0.01, max: 2, label: "尖峰倍率" }) };
    if (input.offPeak != null && input.offPeak !== "") std.off_peak = { group_ratio: amount(input.offPeak, { min: 0.01, max: 2, label: "離峰倍率" }) };
    if (Object.keys(std).length) body.standard = std;
    if (input.promo != null && input.promo !== "") body.promo = { group_ratio: amount(input.promo, { min: 0.01, max: 2, label: "優惠倍率" }) };
    if (input.headline && typeof input.headline === "object") {
      body.headline = Object.fromEntries(["zh-Hant", "zh-Hans", "en"].filter((k) => str(input.headline[k], 120)).map((k) => [k, str(input.headline[k], 120)]));
    }
    if ("campaign" in input) body.active_campaign = input.campaign ? { name: str(input.campaign.name, 80), badge_label: str(input.campaign.badge || input.campaign.name, 40) } : null;
    const r = await gateway.sidecar("/api/pricing", { method: "PUT", body });
    if (r.billing_sync && !r.billing_sync.ok) throw new HttpError(502, "sync_failed", `售價已儲存但同步 New API 失敗：${r.billing_sync.detail}`);
    return done({ pricing: r.pricing });
  }

  async function setSite(input) {
    const body = {};
    if (input.announcement) {
      const a = input.announcement;
      const link = str(a.link, 300);
      if (link && (!/^(https:\/\/[^/\\]|\/(?![/\\]))/.test(link) || /[\s\\]/.test(link))) throw bad("invalid_link", "連結需為 https:// 或站內路徑");
      body.announcement = {
        enabled: Boolean(a.enabled),
        text_zh: str(a.text_zh, 600),
        text_en: str(a.text_en, 600),
        link,
        severity: ["info", "warning", "success"].includes(a.severity) ? a.severity : "info",
      };
    }
    if (input.cacheHitFree != null) body.promo = { cacheHitFree: Boolean(input.cacheHitFree), force_billing_sync: true };
    if (input.promoLabel != null) (body.promo ||= {}).label = str(input.promoLabel, 60);
    if (input.promoLabelEn != null) (body.promo ||= {}).label_en = str(input.promoLabelEn, 60);
    if (input.welcomeDeep != null) body.welcome_deep = amount(input.welcomeDeep, { min: 0.1, max: 100, label: "Welcome Deep" });
    const r = await gateway.sidecar("/api/site-config", { method: "PUT", body });
    if (r.billing_sync && !r.billing_sync.ok) throw new HttpError(502, "sync_failed", `設定已儲存但同步 New API 失敗：${r.billing_sync.detail}`);
    return done({ ok: true });
  }

  function statusCodes(v, label) {
    const text = str(v, 500).replace(/\s+/g, "");
    if (!text) throw bad("invalid_codes", `請填寫${label}`);
    for (const part of text.split(",")) {
      const m = /^(\d{3})(?:-(\d{3}))?$/.exec(part);
      const lo = Number(m?.[1]), hi = Number(m?.[2] ?? m?.[1]);
      if (!m || lo < 100 || hi > 599 || lo > hi) throw bad("invalid_codes", `${label}格式無效：${part}`);
    }
    return text;
  }

  const pair = (rl) => [Math.trunc(amount(rl.total, { min: 0, max: 100000, label: "總請求上限" })), Math.trunc(amount(rl.success, { min: 1, max: 100000, label: "成功請求上限" }))];

  async function setPolicy(input) {
    const policy = {};
    const writes = [];
    if (input.retryTimes != null && Number(input.retryTimes) !== num(ledger.options().RetryTimes, 0)) policy.RetryTimes = String(Math.trunc(amount(input.retryTimes, { min: 2, max: 10, label: "重試次數" })));
    if (input.retryCodes != null) policy.AutomaticRetryStatusCodes = statusCodes(input.retryCodes, "重試狀態碼");
    if (input.autoDisableCodes != null) policy.AutomaticDisableStatusCodes = statusCodes(input.autoDisableCodes, "自動停用狀態碼");
    if (input.autoDisableKeywords != null) policy.AutomaticDisableKeywords = String(input.autoDisableKeywords).split("\n").map((s) => s.trim()).filter(Boolean).join("\n").slice(0, 4000);
    if (input.autoDisable != null) policy.AutomaticDisableChannelEnabled = input.autoDisable ? "true" : "false";
    if (input.autoEnable != null) policy.AutomaticEnableChannelEnabled = input.autoEnable ? "true" : "false";
    if (input.disableThreshold != null) policy.ChannelDisableThreshold = String(amount(input.disableThreshold, { min: 0, max: 3600, label: "停用門檻" }));
    if (input.registerEnabled != null) writes.push(["RegisterEnabled", input.registerEnabled ? "true" : "false"]);
    if (input.rateLimit) {
      const rl = input.rateLimit;
      if (rl.minutes != null) writes.push(["ModelRequestRateLimitDurationMinutes", String(Math.trunc(amount(rl.minutes, { min: 1, max: 1440, label: "限流時段" })))]);
      if (rl.enabled != null) writes.push(["ModelRequestRateLimitEnabled", rl.enabled ? "true" : "false"]);
      if (rl.total != null || rl.success != null) {
        const [total, success] = pair(rl);
        writes.push(["ModelRequestRateLimitCount", String(total)], ["ModelRequestRateLimitSuccessCount", String(success)]);
      }
    }
    let groupPatch = null;
    if (input.groupLimits) {
      const groups = ledger.optionMap("GroupRatio");
      groupPatch = {};
      for (const [g, rl] of Object.entries(input.groupLimits)) {
        if (rl == null) { groupPatch[g] = null; continue; }
        if (!Object.hasOwn(groups, g)) throw bad("invalid_group", `群組 ${g} 沒有設定倍率`);
        groupPatch[g] = pair(rl);
      }
    }
    if (Object.keys(policy).length) await gateway.setRequestPolicy(policy);
    for (const [k, v] of writes) await gateway.setOption(k, v);
    if (groupPatch && Object.keys(groupPatch).length) await gateway.patchOptionMap("ModelRequestRateLimitGroup", groupPatch);
    return done({ ok: true });
  }

  async function createRedemptions(input) {
    const deep = amount(input.deep, { label: "Deep" });
    const count = Math.trunc(amount(input.count ?? 1, { min: 1, max: 100, label: "數量" }));
    const exp = input.expiresAt ? Math.floor(Date.parse(iso(input.expiresAt)) / 1000) : 0;
    if (exp && exp * 1000 < Date.now()) throw bad("invalid_expiry", "到期時間必須在未來");
    const r = await gateway.newApi("/api/redemption/", { method: "POST", body: { name: str(input.name, 20) || "cd", count, quota: Math.round(deep * QUOTA_PER_DEEP), expired_time: exp } });
    return done({ codes: r.data || [] });
  }

  async function revokeRedemption(rid) {
    await gateway.newApi("/api/redemption/", { method: "PUT", query: { status_only: "true" }, body: { id: Number(rid), status: 2 } });
    return done({ id: Number(rid) });
  }

  function tokenRow(tid) {
    const row = ledger.one(`SELECT t.id, t.name, t.user_id, t.status, t.expired_time, t.remain_quota, t.unlimited_quota, u.role FROM tokens t LEFT JOIN users u ON u.id = t.user_id WHERE t.id = ? AND t.deleted_at IS NULL`, Number(tid));
    if (!row) throw new HttpError(404, "not_found", "找不到金鑰");
    if ((row.role ?? 0) >= 10 && String(row.user_id) !== cfg.newApiUserId) throw bad("protected_user", "不能修改管理員帳號的金鑰");
    if (cfg.protectedTokens.some((p) => String(row.name || "").startsWith(p))) throw bad("protected_token", "此金鑰供系統服務使用，不能在後台修改");
    return row;
  }

  function tokenGroups(uid) {
    const u = ledger.user(uid);
    if (!u) return [];
    const served = new Set(servedGroups());
    return ledger.usableGroups(u.group).filter((g) => served.has(g));
  }

  function tokenFields(input, uid) {
    const f = {};
    if (input.name != null) {
      const name = str(input.name, 50);
      if (!name) throw bad("name_required", "請填寫金鑰名稱");
      if (Buffer.byteLength(name) > 50) throw bad("invalid_name", "金鑰名稱過長");
      f.name = name;
    }
    if ("expiresAt" in input) {
      if (!input.expiresAt) f.expired_time = -1;
      else {
        const t = Date.parse(input.expiresAt);
        if (!Number.isFinite(t) || t <= Date.now()) throw bad("invalid_expiry", "到期時間必須在未來");
        f.expired_time = Math.floor(t / 1000);
      }
    }
    if ("deep" in input) {
      if (input.deep == null || input.deep === "") f.unlimited_quota = 1;
      else {
        f.unlimited_quota = 0;
        f.remain_quota = Math.round(amount(input.deep, { min: 0, max: 1e6, label: "Deep" }) * QUOTA_PER_DEEP);
      }
    }
    if ("models" in input) {
      const list = (Array.isArray(input.models) ? input.models : String(input.models || "").split(",")).map((m) => str(m, 100)).filter(Boolean);
      if (list.some((m) => !/^[\w.:/-]+$/.test(m))) throw bad("invalid_model", "模型 ID 格式無效");
      // Simple requests for the public model are routed to Eco internally.
      if (list.includes(PUBLIC_MODEL) && !list.includes(ECO_MODEL)) list.push(ECO_MODEL);
      f.model_limits_enabled = list.length ? 1 : 0;
      f.model_limits = [...new Set(list)].join(",");
    }
    if ("allowIps" in input) {
      const ips = String(input.allowIps || "").split(/[\s,]+/).filter(Boolean);
      for (const ip of ips) {
        const [addr, bits] = ip.split("/");
        const v = isIP(addr);
        if (!v || (bits != null && !(/^\d+$/.test(bits) && Number(bits) <= (v === 4 ? 32 : 128)))) throw bad("invalid_ip", `IP 格式無效：${ip}`);
      }
      f.allow_ips = ips.join("\n");
    }
    if ("group" in input) {
      const g = str(input.group, 40);
      if (g) {
        requireServed(g);
        if (!tokenGroups(uid).includes(g)) throw bad("group_unusable", `此客戶不能使用群組 ${g}`);
      }
      Object.assign(f, { group: g, cross_group_retry: 0, auto_groups: "" });
    }
    return f;
  }

  async function createToken(input) {
    const uid = Number(input.userId);
    if (!uid) throw bad("user_required", "請指定客戶");
    const u = ledger.user(uid);
    if (!u) throw new HttpError(404, "not_found", "找不到客戶");
    if (u.role >= 10 && String(u.id) !== cfg.newApiUserId) throw bad("protected_user", "不能為管理員帳號建立金鑰");
    if (!str(input.name)) throw bad("name_required", "請填寫金鑰名稱");
    const fields = tokenFields({ deep: null, ...input }, u.id);
    const key = newTokenKey();
    const tid = writer.insertToken({ ...fields, userId: u.id, key });
    if (fields.group) writer.updateToken(tid, { group: fields.group });
    return done({ id: tid, userId: u.id, name: fields.name, key: `sk-${key}` });
  }

  async function updateToken(tid, input) {
    const row = tokenRow(tid);
    const fields = tokenFields(input, row.user_id);
    if (row.status === 3 && fields.expired_time != null) fields.status = 1;
    if (row.status === 4 && (fields.unlimited_quota || fields.remain_quota > 0)) fields.status = 1;
    writer.updateToken(row.id, fields);
    return done({ id: row.id });
  }

  async function tokenStatus(tid, enabled) {
    const row = tokenRow(tid);
    if (enabled) {
      if (row.expired_time > 0 && row.expired_time <= Date.now() / 1000) throw bad("token_expired", "金鑰已過期，請先修改到期時間");
      if (!row.unlimited_quota && row.remain_quota <= 0) throw bad("token_exhausted", "金鑰額度已用盡，請先調整額度");
    }
    writer.updateToken(row.id, { status: enabled ? 1 : 2 });
    return done({ id: row.id, enabled });
  }

  async function rotateToken(tid) {
    const row = tokenRow(tid);
    const key = newTokenKey();
    writer.updateToken(row.id, { key });
    return done({ id: row.id, key: `sk-${key}` });
  }

  async function deleteToken(tid) {
    const row = tokenRow(tid);
    writer.deleteToken(row.id);
    return done({ id: row.id });
  }

  return {
    tokenRow, tokenGroups, servedGroups, requireServed, attachGroup, copyChannel, deleteChannels, batchChannelStatus, fixChannels, overrideBalance, createUser, deleteUser, resetTwoFactor, sendPasswordReset,
    channelStatus, updateChannel, createChannel, testChannel, adjustBalance, updateUser, userStatus,
    setGroupRatio, setPricing, setSite, setPolicy, createRedemptions, revokeRedemption, createToken, updateToken, tokenStatus, rotateToken, deleteToken, patchChannelLists,
    locked: LOCKED,
  };
}
