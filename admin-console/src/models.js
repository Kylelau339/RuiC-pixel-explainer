import { amount } from "./actions.js";
import { KIMI_PUBLIC, LOCKED, PLANNED_MODELS, isReservedModel } from "./config.js";
import { multiplierFor } from "./upstream.js";
import { HttpError, bad, id, round, str } from "./util.js";

const MODEL_ID = /^[\w.:/-]{2,100}$/;
const now = () => new Date().toISOString();

/** Additional public models: draft, test, publish, and withdraw. */
export function createModels({ store, ledger, gateway, actions, routing, upstream }) {
  const list = () => store.doc("models", []);
  const find = (mid) => {
    const m = list().find((x) => x.id === mid);
    if (!m) throw new HttpError(404, "not_found", "找不到模型");
    return m;
  };
  const put = (m) => {
    const xs = list();
    const i = xs.findIndex((x) => x.id === m.id);
    if (i >= 0) xs[i] = m; else xs.push(m);
    store.putDoc("models", xs);
    reindex();
    return m;
  };
  let index = new Map();
  const costOf = (m) => {
    const input = m.modelRatio * 2;
    const cacheRatio = m.sell ? m.sell.cache / m.sell.input : m.cacheRatio;
    return { face: m.face || { input, cache: input * m.cacheRatio, output: input * m.completionRatio }, multiplier: m.costMultiplier ?? 1, upstream: m.upstreamModel, cacheRatio };
  };
  const archived = () => store.doc("models_archived", []);
  const hasUsage = (name) => ledger.usage.refresh().some((r) => r.model === name);
  function reindex() {
    index = new Map([...archived(), ...list()].map((m) => [m.name, { ...costOf(m), costHistory: m.costHistory || [] }]));
    ledger.usage.setPricing((name) => index.get(name) || null, JSON.stringify([...index]));
  }
  const builtIn = (m) => m.preset === "kimi" || m.name === KIMI_PUBLIC;
  const own = () => list().filter((m) => !builtIn(m));

  /** Mirrors the Kimi rollout. The console never attaches or prices Kimi itself. */
  function adoptExternal() {
    const chans = ledger.channels();
    const accounts = upstream.state().accounts;
    for (const p of PLANNED_MODELS) {
      const xs = list();
      const prev = xs.find((m) => m.preset === p.key || m.name === p.name);
      const clones = chans.filter((c) => c.sourceId && c.models.includes(p.name));
      const sources = [...new Set(clones.map((c) => c.sourceId))].sort((a, b) => a - b);
      const next = {
        id: prev?.id || id("mdl"), preset: p.key, name: p.name, label: p.label, upstreamModel: p.upstreamModel,
        poolId: accounts.find((a) => sources.includes(a.channelId))?.poolId || upstream.state().pools[0]?.id || "",
        groups: [], maxTokens: p.maxTokens, channelIds: sources,
        modelRatio: round(p.face.input / 2, 6), completionRatio: round(p.face.output / p.face.input, 6), cacheRatio: round(p.face.cache / p.face.input, 6),
        face: { ...p.face }, sell: null, cacheFree: true, costMultiplier: p.costMultiplier,
        status: clones.length ? "external" : "pending", notes: "", createdAt: prev?.createdAt || now(), updatedAt: prev?.updatedAt || now(),
      };
      if (prev && JSON.stringify(prev) === JSON.stringify(next)) continue;
      next.updatedAt = now();
      store.putDoc("models", [...xs.filter((m) => m !== prev && m.name !== p.name), next]);
      reindex();
    }
  }
  reindex();
  adoptExternal();
  const managed = (m) => { if (builtIn(m)) throw new HttpError(409, "external_model", "Kimi 由部署流程與付款服務管理"); };

  const cacheFree = () => Boolean(ledger.conf("site.json", {})?.promo?.cacheHitFree);
  const windows = () => {
    const std = ledger.conf("pricing.json", {})?.standard || {};
    return { peak: Number(std.peak?.group_ratio) || LOCKED.peakGroupRatio, offPeak: Number(std.off_peak?.group_ratio) || LOCKED.offPeakGroupRatio };
  };
  function pricingOf(m, free = cacheFree()) {
    let { modelRatio, completionRatio, cacheRatio } = m;
    if (m.sell) {
      // A flat sell price offsets the off-peak group ratio so both windows charge the same.
      const w = windows();
      const g = ledger.conf("billing-override.json", {})?.active_window === "off_peak" ? w.offPeak : w.peak;
      modelRatio = round(m.sell.input / g / 2, 6);
      completionRatio = round(m.sell.output / m.sell.input, 6);
      cacheRatio = round(m.sell.cache / m.sell.input, 6);
    }
    return { ModelRatio: modelRatio, CompletionRatio: completionRatio, CacheRatio: free && m.cacheFree !== false ? 0 : cacheRatio };
  }
  function sellOf(m) {
    const w = windows();
    if (builtIn(m)) {
      const at = { input: round(LOCKED.face.input * w.peak, 6), cache: round(LOCKED.face.cache * w.peak, 6), output: round(LOCKED.face.output * w.peak, 6) };
      return { flat: true, followsPeak: true, peak: at, offPeak: at };
    }
    if (m.sell) return { flat: true, peak: m.sell, offPeak: m.sell };
    const f = index.get(m.name)?.face || LOCKED.face;
    const at = (g) => ({ input: round(f.input * g, 6), cache: round(f.cache * g, 6), output: round(f.output * g, 6) });
    return { flat: false, peak: at(w.peak), offPeak: at(w.offPeak) };
  }
  const settings = () => ({ catalogOnly: false, ...store.doc("model_settings", {}) });

  let chain = Promise.resolve();
  const serial = (fn) => (...args) => {
    const run = chain.then(() => fn(...args));
    chain = run.catch(() => {});
    return run;
  };

  function normalize(input, prev = {}) {
    const name = str(input.name ?? prev.name, 100);
    if (!MODEL_ID.test(name)) throw bad("invalid_model", "模型 ID 格式無效");
    if (isReservedModel(name)) throw bad("model_exists", "此模型 ID 已被保留");
    if (list().some((m) => m.name === name && m.id !== prev.id)) throw bad("model_exists", "此模型 ID 已存在");
    if (["published", "publishing"].includes(prev.status) && name !== prev.name) throw bad("model_published", "已上線的模型不能更改 ID");
    const upstreamModel = str(input.upstreamModel ?? prev.upstreamModel, 120) || name;
    if (!/^[\w.:/-]+$/.test(upstreamModel)) throw bad("invalid_model", "上游模型 ID 格式無效");
    const known = new Set(ledger.channels().filter((c) => !c.sourceId).map((c) => c.id));
    const channelIds = [...new Set((input.channelIds ?? prev.channelIds ?? []).map(Number))];
    if (channelIds.some((c) => !known.has(c))) throw bad("invalid_channel", "所選渠道不存在");
    const groupRatios = ledger.optionMap("GroupRatio");
    const groups = [...new Set((input.groups ?? prev.groups ?? []).map((g) => str(g, 40)).filter(Boolean))];
    if (groups.some((g) => !Object.hasOwn(groupRatios, g))) throw bad("invalid_group", "所選群組不存在");
    const maxTokens = "maxTokens" in input ? input.maxTokens : prev.maxTokens;
    let modelRatio = amount(input.modelRatio ?? prev.modelRatio ?? LOCKED.modelRatio, { min: 0.0001, max: 100, label: "model_ratio" });
    let completionRatio = amount(input.completionRatio ?? prev.completionRatio ?? LOCKED.completionRatio, { min: 0.0001, max: 100, label: "completion_ratio" });
    let cacheRatio = amount(input.cacheRatio ?? prev.cacheRatio ?? LOCKED.cacheRatio, { min: 0, max: 10, label: "cache_ratio" });
    let face = prev.face || null;
    if (input.face) {
      const i = amount(input.face.input, { min: 0.0002, max: 200, label: "輸入面價" });
      const o = amount(input.face.output, { min: 0.0002, max: 20000, label: "輸出面價" });
      const c = amount(input.face.cache ?? 0, { min: 0, max: 2000, label: "快取面價" });
      face = { input: i, cache: c, output: o };
      modelRatio = amount(round(i / 2, 6), { min: 0.0001, max: 100, label: "model_ratio" });
      completionRatio = amount(round(o / i, 6), { min: 0.0001, max: 100, label: "completion_ratio" });
      cacheRatio = amount(round(c / i, 6), { min: 0, max: 10, label: "cache_ratio" });
    } else if ("modelRatio" in input || "completionRatio" in input || "cacheRatio" in input) face = null;
    let sell = prev.sell || null;
    if ("sell" in input) {
      sell = input.sell ? {
        input: amount(input.sell.input, { min: 0.0001, max: 200, label: "輸入售價" }),
        cache: amount(input.sell.cache ?? 0, { min: 0, max: 2000, label: "快取售價" }),
        output: amount(input.sell.output, { min: 0.0001, max: 20000, label: "輸出售價" }),
      } : null;
      if (sell && (sell.cache / sell.input > 10 || sell.output / sell.input > 100 || sell.output / sell.input < 0.0001)) throw bad("invalid_amount", "快取或輸出售價與輸入售價的比例超出範圍");
    }
    return {
      ...prev,
      id: prev.id || id("mdl"),
      name,
      label: str(input.label ?? prev.label, 80) || name,
      upstreamModel,
      poolId: str(input.poolId ?? prev.poolId, 40),
      channelIds,
      groups,
      maxTokens: maxTokens == null || maxTokens === "" || Number(maxTokens) === 0 ? null : Math.trunc(amount(maxTokens, { min: 1, max: 1e9, label: "max_tokens" })),
      modelRatio, completionRatio, cacheRatio, face, sell,
      cacheFree: input.cacheFree == null ? prev.cacheFree ?? true : Boolean(input.cacheFree),
      costMultiplier: amount(input.costMultiplier ?? prev.costMultiplier ?? 1, { min: 0, max: 10, label: "成本倍率" }),
      status: prev.status || "draft",
      notes: str(input.notes ?? prev.notes, 1000),
      createdAt: prev.createdAt || now(),
      updatedAt: now(),
    };
  }

  function channelsFor(m) {
    if (m.channelIds?.length) return m.channelIds;
    const known = new Set(ledger.channels().filter((c) => !c.sourceId).map((c) => c.id));
    return [...new Set(upstream.state().accounts.filter((a) => a.poolId === m.poolId && !a.archived && known.has(a.channelId)).map((a) => a.channelId))];
  }

  const fingerprint = (m) => JSON.stringify([m.name, m.upstreamModel, [...channelsFor(m)].sort((a, b) => a - b)]);

  const served = (models) => models.filter((m) => !builtIn(m) && m.status === "published").map((m) => ({ id: m.name, groups: m.groups || [], max_tokens: m.maxTokens || null, ...(m.upstreamModel && m.upstreamModel !== m.name ? { upstream: m.upstreamModel } : {}) }));
  async function syncRouting(models) {
    return routing.write((d) => {
      d.models = served(models);
      const held = new Set([...Object.values(parked()), ...Object.values(store.doc("model_staged", {}))]);
      d.hidden_models = models.filter((m) => !builtIn(m) && m.status !== "published" && (m.everPublished || m.status === "publishing" || held.has(m.name))).map((m) => m.name);
      d.catalog_only = settings().catalogOnly;
    });
  }
  const withModel = (m) => list().map((x) => (x.id === m.id ? m : x));

  /** A channel that serves only this model keeps its mapping and is disabled instead of emptied. */
  async function release(c, m) {
    if (c.models.some((x) => x !== m.name)) {
      if (parked()[c.id] === m.name) return;
      await actions.patchChannelLists(c.id, ({ models, groups, mapping }) => {
        delete mapping[m.name];
        return { models: models.filter((x) => x !== m.name), groups, mapping };
      });
      return;
    }
    if (c.state === "active") {
      store.updateDoc("model_parked", {}, (d) => { d[c.id] = m.name; });
      await actions.channelStatus(c.id, false, { force: true });
    } else if (parked()[c.id] !== m.name) store.updateDoc("model_staged", {}, (d) => { d[c.id] = m.name; });
  }
  const parked = () => store.doc("model_parked", {});
  const heldBy = (name) => Object.entries({ ...store.doc("model_staged", {}), ...store.doc("model_parked", {}) }).filter(([cid, n]) => n === name && ledger.channels().some((c) => c.id === Number(cid) && c.models.includes(n)));
  const unpark = (cid) => store.updateDoc("model_parked", {}, (d) => { delete d[cid]; });

  async function applyLive(m) {
    const targets = channelsFor(m);
    if (!targets.length) throw bad("no_channels", "請選擇至少一個渠道");
    await gateway.setModelPricing(m.name, pricingOf(m));
    for (const c of ledger.channels()) {
      if (c.sourceId) continue;
      const want = targets.includes(c.id);
      if (!want) {
        if (c.models.includes(m.name)) await release(c, m);
        continue;
      }
      await actions.patchChannelLists(c.id, ({ models, groups, mapping }) => {
        const has = models.includes(m.name);
        const target = m.upstreamModel !== m.name ? m.upstreamModel : undefined;
        if (has && mapping[m.name] === target) return null;
        if (!has) models.push(m.name);
        if (target) mapping[m.name] = target; else delete mapping[m.name];
        return { models, groups, mapping };
      });
      if (parked()[c.id] === m.name && m.status === "published") {
        await actions.channelStatus(c.id, true);
        unpark(c.id);
      }
    }
    ledger.invalidate();
  }

  async function detach(m) {
    for (const c of ledger.channels()) if (!c.sourceId && c.models.includes(m.name)) await release(c, m);
  }

  /** Refuses to take over a model id that channels already serve outside this console. */
  function guardForeign(m) {
    if (["published", "publishing"].includes(m.status) || m.detachPending) return;
    const held = { ...store.doc("model_staged", {}), ...parked() };
    const foreign = ledger.channels().filter((c) => c.models.includes(m.name) && held[c.id] !== m.name);
    if (foreign.length) throw new HttpError(409, "model_attached", `渠道 ${foreign.map((c) => `#${c.id}`).join("、")} 已在營運台之外提供 ${m.name}`);
  }

  /** Hands flat pricing and cache-hit-free alignment to the pay sidecar. */
  async function syncSidecar(models = list()) {
    if (!(await gateway.sidecarFeatures()).includes("model_pricing")) return false;
    const rules = Object.fromEntries(models.filter((m) => !builtIn(m) && m.status === "published").map((m) => [m.name, {
      flat_input: m.sell ? m.sell.input : null,
      cache_ratio: m.sell ? round(m.sell.cache / m.sell.input, 6) : m.cacheRatio,
      cache_free: m.cacheFree !== false,
    }]));
    const have = ledger.conf("console-models.json", {})?.models || {};
    const free = cacheFree();
    const mr = ledger.optionMap("ModelRatio"), kr = ledger.optionMap("CacheRatio");
    const w = windows();
    const g = ledger.conf("billing-override.json", {})?.active_window === "off_peak" ? w.offPeak : w.peak;
    const drift = Object.entries(rules).some(([n, r]) => Math.abs(Number(kr[n] ?? -1) - (free && r.cache_free ? 0 : r.cache_ratio)) > 1e-6 || (r.flat_input && Math.abs(Number(mr[n] ?? -1) - r.flat_input / g / 2) > 1e-5));
    if (drift || JSON.stringify(have) !== JSON.stringify(rules)) {
      await gateway.sidecar("/api/pay/admin/console-models", { method: "PUT", body: { models: rules } });
      ledger.invalidate();
    }
    return true;
  }

  async function save(input, mid, { canPublish }) {
    const prev = mid ? find(mid) : {};
    if (mid) managed(prev);
    if (prev.status === "publishing") throw new HttpError(409, "publishing", "上線尚未完成，請先繼續或取消上線");
    const m = normalize(input, prev);
    if (prev.name && m.name !== prev.name && heldBy(prev.name).length) throw bad("model_held", `請先刪除或改用渠道 #${heldBy(prev.name)[0][0]}`);
    if (prev.name && (prev.everPublished || hasUsage(prev.name))) {
      if (m.name !== prev.name) throw bad("model_used", "已有用量的模型不能更改 ID");
      const before = costOf(prev), after = costOf(m);
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        if (!canPublish) throw new HttpError(403, "forbidden", "修改已有用量模型的成本需要擁有者權限");
        m.costHistory = [...(prev.costHistory || []), { until: Math.floor(Date.now() / 1000), values: before }];
      }
    }
    if (m.name !== prev.name) {
      const old = archived().find((x) => x.name === m.name);
      if (old) {
        const before = costOf(old);
        m.costHistory = [...(old.costHistory || [])];
        if (JSON.stringify(before) !== JSON.stringify(costOf(m))) {
          if (!canPublish) throw new HttpError(403, "forbidden", "此模型 ID 已有用量紀錄，沿用並修改成本需要擁有者權限");
          m.costHistory.push({ until: Math.floor(Date.now() / 1000), values: before });
        }
      } else delete m.costHistory;
    }
    if (prev.status === "published") {
      if (!canPublish) throw new HttpError(403, "forbidden", "修改已上線模型需要擁有者權限");
      await routing.requireSupport();
      await syncSidecar(withModel(m));
      await applyLive(m);
      await syncSidecar(withModel(m));
      await syncRouting(withModel(m));
      if (prev.test && fingerprint(prev) !== fingerprint(m)) m.test = null;
    } else if (prev.test && fingerprint(prev) !== fingerprint(m)) {
      m.test = null;
      if (m.status === "testing") m.status = "draft";
    }
    return put(m);
  }

  async function test(mid, by) {
    const m = find(mid);
    managed(m);
    guardForeign(m);
    const targets = channelsFor(m);
    if (!targets.length) throw bad("no_channels", "請選擇至少一個渠道");
    let chans = new Map(ledger.channels().map((c) => [c.id, c]));
    const results = [];
    const staged = m.status !== "published" && m.status !== "publishing";
    const activeBefore = new Set([...chans.values()].filter((c) => c.state === "active").map((c) => c.id));
    if (staged) {
      // New API only tests priced models, and the mapping only applies once attached, so stage it while hidden.
      await routing.requireSupport();
      await routing.write((d) => { if (!d.hidden_models.includes(m.name)) d.hidden_models.push(m.name); });
      await gateway.setModelPricing(m.name, pricingOf(m));
      put({ ...m, detachPending: true });
    }
    try {
      if (staged) {
        await applyLive(m);
        chans = new Map(ledger.channels().map((c) => [c.id, c]));
      }
      for (const cid of targets) {
        const r = await actions.testChannel(cid, m.name);
        results.push({ channelId: cid, name: chans.get(cid).name, ...r });
      }
    } finally {
      if (staged) {
        await detach(m);
        // A dedicated channel that was active before the test stays active; the gateway keeps the model hidden.
        for (const [cid, name] of Object.entries(parked())) {
          if (name !== m.name || !activeBefore.has(Number(cid))) continue;
          await actions.channelStatus(Number(cid), true);
          unpark(cid);
          store.updateDoc("model_staged", {}, (d) => { d[cid] = m.name; });
        }
        put({ ...m, detachPending: false });
        await syncRouting(list());
      }
    }
    const ok = results.length > 0 && results.every((r) => r.ok || chans.get(r.channelId).state !== "active") && results.some((r) => r.ok);
    const cur = find(mid);
    cur.test = { at: now(), by, ok, results, fingerprint: fingerprint(cur) };
    if (!["published", "publishing"].includes(cur.status)) cur.status = ok ? "testing" : cur.status === "retired" ? "retired" : "draft";
    return put(cur);
  }

  async function publish(mid, by) {
    const m = find(mid);
    managed(m);
    guardForeign(m);
    if (m.status === "published") throw bad("model_published", "模型已上線");
    if (m.status !== "publishing" && (!m.test?.ok || m.test.fingerprint !== fingerprint(m))) throw bad("test_required", "上線前請先通過模型測試");
    await routing.requireSupport();
    if (!(await gateway.sidecarFeatures()).includes("model_pricing")) throw new HttpError(409, "sidecar_unsupported", "付款服務尚未支援模型定價同步，請先更新付款服務");
    // The publishing state is persisted first so an interrupted publish can be resumed or rolled back.
    const pending = put({ ...m, status: "publishing", publishError: null, publishStartedAt: m.publishStartedAt || now() });
    const next = { ...pending, status: "published", everPublished: true, provisional: false, publishedAt: now(), publishedBy: by, publishError: null };
    try {
      await routing.write((d) => { if (!d.hidden_models.includes(m.name)) d.hidden_models.push(m.name); });
      await applyLive(next);
      await syncSidecar(withModel(next));
      await syncRouting(withModel(next));
    } catch (e) {
      put({ ...pending, publishError: e.message });
      throw e;
    }
    return put(next);
  }

  async function unpublish(mid, by) {
    const m = find(mid);
    if (!["published", "publishing"].includes(m.status)) throw bad("model_not_published", "模型尚未上線");
    await routing.requireSupport();
    const next = { ...m, status: "retired", everPublished: true, retiredAt: now(), retiredBy: by, publishError: null, detachPending: true };
    await syncRouting(withModel(next));
    put(next);
    await detach(next);
    const out = put({ ...next, detachPending: false });
    await syncSidecar().catch(() => {});
    return out;
  }

  async function remove(mid) {
    const m = find(mid);
    managed(m);
    if (["published", "publishing"].includes(m.status)) throw bad("model_published", "請先下線模型");
    if (m.detachPending) throw bad("detach_pending", "渠道尚未移除完成，請稍後再試");
    const held = heldBy(m.name);
    if (held.length) throw bad("model_held", `請先刪除或改用渠道 #${held[0][0]}`);
    if (hasUsage(m.name)) store.putDoc("models_archived", [...archived().filter((x) => x.name !== m.name), { ...m, deletedAt: now() }]);
    store.putDoc("models", list().filter((x) => x.id !== mid));
    reindex();
    return { ok: true };
  }

  function view() {
    adoptExternal();
    const chans = ledger.channels();
    const mr = ledger.optionMap("ModelRatio"), cr = ledger.optionMap("CompletionRatio"), kr = ledger.optionMap("CacheRatio");
    return list().sort((a, b) => Boolean(b.preset) - Boolean(a.preset)).map((m) => {
      const targets = channelsFor(m);
      const attached = chans.filter((c) => c.models.includes(m.name)).map((c) => c.sourceId || c.id);
      return {
        ...m,
        channelIds: m.channelIds || [],
        groups: m.groups || [],
        targets,
        managed: builtIn(m),
        cacheFreeNow: cacheFree() && m.cacheFree !== false && ["published", "external"].includes(m.status),
        attached,
        faceUsd: index.get(m.name)?.face,
        sellUsd: sellOf(m),
        cost: (() => {
          const { pool, unit } = upstream.poolUnit(m.poolId);
          const t = multiplierFor(pool, m.upstreamModel);
          const c = t.known ? { plan: t.plan, wallet: t.wallet, source: "pool" } : { plan: m.costMultiplier ?? 1, wallet: m.costMultiplier ?? 1, source: "model" };
          const f = index.get(m.name)?.face || LOCKED.face;
          return { ...c, unitUsd: round(unit, 4), cashUsd: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, round(v * c.plan * unit, 6)])) };
        })(),
        live: ["published", "external"].includes(m.status) ? { modelRatio: mr[m.name] ?? null, completionRatio: cr[m.name] ?? null, cacheRatio: kr[m.name] ?? null } : null,
        tested: Boolean(m.test?.ok && m.test.fingerprint === fingerprint(m)),
      };
    });
  }

  /** Finishes interrupted removals and keeps the sidecar and gateway in step with published models. */
  async function reconcile() {
    for (const m of own()) if (m.detachPending) { await detach(m); put({ ...m, detachPending: false }); }
    let synced = true, failure = null;
    try { synced = await syncSidecar(); } catch (e) { failure = e; }
    if (!synced) {
      const free = cacheFree();
      const live = ledger.optionMap("CacheRatio");
      const mr = ledger.optionMap("ModelRatio");
      for (const m of own()) {
        const want = pricingOf(m, free);
        if (m.status === "published" && (live[m.name] !== want.CacheRatio || (m.sell && mr[m.name] !== want.ModelRatio))) {
          await gateway.setModelPricing(m.name, want);
          ledger.invalidate();
        }
      }
    }
    const xs = list();
    if (xs.some((m) => m.status === "publishing" || m.detachPending)) { if (failure) throw failure; return; }
    const sig = (ms) => ms.map((m) => JSON.stringify([m.id, m.upstream || "", m.groups || [], m.max_tokens || null])).sort().join();
    const want = sig(served(xs));
    const doc = routing.read();
    const have = sig(doc.models || []);
    const stale = (doc.hidden_models || []).includes(KIMI_PUBLIC) || Boolean(doc.catalog_only) !== Boolean(settings().catalogOnly);
    if ((want !== have || stale) && (await routing.live())) await syncRouting(xs);
    if (failure) throw failure;
  }

  async function saveSettings(input) {
    await routing.requireSupport();
    const next = { ...settings(), catalogOnly: Boolean(input.catalogOnly) };
    await routing.write((d) => { d.catalog_only = next.catalogOnly; });
    store.putDoc("model_settings", next);
    return next;
  }

  return { view, list, adoptExternal, pricingOf, settings, saveSettings: serial(saveSettings), reconcile: serial(reconcile), save: serial(save), test: serial(test), publish: serial(publish), unpublish: serial(unpublish), remove: serial(remove) };
}
