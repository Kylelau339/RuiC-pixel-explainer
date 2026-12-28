import { amount } from "./actions.js";
import { KIMI_ECO, LOCKED, PLANNED_MODELS, isInternalModel, isKimi, isReservedModel } from "./config.js";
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
  function reindex() {
    index = new Map(list().map((m) => {
      const input = m.modelRatio * 2;
      return [m.name, { face: m.face || { input, cache: input * m.cacheRatio, output: input * m.completionRatio }, multiplier: m.costMultiplier ?? 1, upstream: m.upstreamModel }];
    }));
    const kimi = list().find((m) => m.preset === "kimi");
    if (kimi) ledger.usage.setKimi(kimi.name);
  }
  const seeded = store.doc("model_presets", []);
  for (const p of PLANNED_MODELS) {
    if (seeded.includes(p.key)) continue;
    const xs = list();
    const existing = xs.find((m) => m.name === p.name || m.upstreamModel === p.upstreamModel);
    if (existing) existing.preset = p.key;
    else {
      const st = upstream.state();
      const pool = st.pools[0];
      const known = new Set(ledger.channels().map((c) => c.id));
      xs.push({
        id: id("mdl"), preset: p.key, provisional: true, name: p.name, label: p.label, upstreamModel: p.upstreamModel,
        poolId: pool?.id || "", groups: [], maxTokens: p.maxTokens,
        channelIds: st.accounts.filter((a) => a.poolId === pool?.id && !a.archived && known.has(a.channelId) && p.tiers.includes(a.tier)).map((a) => a.channelId),
        modelRatio: round(p.face.input / 2, 6), completionRatio: round(p.face.output / p.face.input, 6), cacheRatio: round(p.face.cache / p.face.input, 6),
        face: { ...p.face }, sell: { ...p.sell }, cacheFree: false, costMultiplier: p.costMultiplier,
        status: "draft", notes: "", createdAt: now(), updatedAt: now(),
      });
    }
    store.putDoc("models", xs);
    seeded.push(p.key);
    store.putDoc("model_presets", seeded);
  }
  reindex();
  ledger.usage.setPricing((name) => index.get(name) || null);

  /** Follows a Kimi model that was deployed outside this console. */
  function adoptExternal() {
    const xs = list();
    const m = xs.find((x) => x.preset === "kimi");
    if (!m || !["draft", "external"].includes(m.status) || m.detachPending) return;
    const chans = ledger.channels();
    const live = [...new Set(chans.flatMap((c) => c.models.filter((n) => !isInternalModel(n) && (c.mapping[n] === KIMI_ECO || isKimi(n)))))];
    if (m.status === "external") {
      if (!live.includes(m.name)) put({ ...m, status: "draft", updatedAt: now() });
      return;
    }
    const name = live.includes(m.name) ? m.name : m.provisional ? live.find((n) => !xs.some((x) => x.name === n)) : null;
    if (!name) return;
    const on = chans.filter((c) => c.models.includes(name));
    put({ ...m, name, upstreamModel: on[0].mapping[name] || name, channelIds: on.map((c) => c.id), status: "external", provisional: false, updatedAt: now() });
  }
  adoptExternal();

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
    const known = new Set(ledger.channels().map((c) => c.id));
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
      provisional: prev.provisional && name === prev.name ? true : false,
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
    const known = new Set(ledger.channels().map((c) => c.id));
    return [...new Set(upstream.state().accounts.filter((a) => a.poolId === m.poolId && !a.archived && known.has(a.channelId)).map((a) => a.channelId))];
  }

  const fingerprint = (m) => JSON.stringify([m.name, m.upstreamModel, [...channelsFor(m)].sort((a, b) => a - b)]);

  const served = (models) => models.filter((m) => m.status === "published" || m.status === "external").map((m) => ({ id: m.name, groups: m.groups || [], max_tokens: m.maxTokens || null }));
  async function syncRouting(models) {
    return routing.write((d) => {
      d.models = served(models);
      d.hidden_models = models.filter((m) => m.status !== "published" && (m.everPublished || m.status === "publishing")).map((m) => m.name);
      d.catalog_only = settings().catalogOnly;
    });
  }
  const withModel = (m) => list().map((x) => (x.id === m.id ? m : x));

  async function applyLive(m) {
    const targets = channelsFor(m);
    if (!targets.length) throw bad("no_channels", "請選擇至少一個渠道");
    await gateway.setModelPricing(m.name, pricingOf(m));
    for (const c of ledger.channels()) {
      const want = targets.includes(c.id);
      if (!want && !c.models.includes(m.name)) continue;
      await actions.patchChannelLists(c.id, ({ models, groups, mapping }) => {
        const has = models.includes(m.name);
        const target = m.upstreamModel !== m.name ? m.upstreamModel : undefined;
        if (want === has && (!want || mapping[m.name] === target)) return null;
        if (want) {
          if (!has) models.push(m.name);
          if (target) mapping[m.name] = target; else delete mapping[m.name];
        } else {
          models = models.filter((x) => x !== m.name);
          delete mapping[m.name];
        }
        return { models, groups, mapping };
      });
    }
    ledger.invalidate();
  }

  async function detach(m) {
    for (const c of ledger.channels()) {
      if (!c.models.includes(m.name)) continue;
      await actions.patchChannelLists(c.id, ({ models, groups, mapping }) => {
        delete mapping[m.name];
        return { models: models.filter((x) => x !== m.name), groups, mapping };
      });
    }
  }

  async function save(input, mid, { canPublish }) {
    const prev = mid ? find(mid) : {};
    if (prev.status === "external") throw new HttpError(409, "external_model", "此模型由外部部署管理");
    if (prev.status === "publishing") throw new HttpError(409, "publishing", "上線尚未完成，請先繼續或取消上線");
    const m = normalize(input, prev);
    if (prev.status === "published") {
      if (!canPublish) throw new HttpError(403, "forbidden", "修改已上線模型需要擁有者權限");
      await routing.requireSupport();
      await applyLive(m);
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
    if (m.status === "external") throw new HttpError(409, "external_model", "此模型由外部部署管理");
    const targets = channelsFor(m);
    if (!targets.length) throw bad("no_channels", "請選擇至少一個渠道");
    const chans = new Map(ledger.channels().map((c) => [c.id, c]));
    const results = [];
    const staged = m.status !== "published" && m.status !== "publishing";
    if (staged) {
      // New API only tests priced models, and the mapping only applies once attached, so stage it while hidden.
      await routing.requireSupport();
      await routing.write((d) => { if (!d.hidden_models.includes(m.name)) d.hidden_models.push(m.name); });
      await gateway.setModelPricing(m.name, pricingOf(m));
      put({ ...m, detachPending: true });
    }
    try {
      if (staged) await applyLive(m);
      for (const cid of targets) {
        const r = await actions.testChannel(cid, m.name);
        results.push({ channelId: cid, name: chans.get(cid).name, ...r });
      }
    } finally {
      if (staged) {
        await detach(m);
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
    if (m.status === "external") throw new HttpError(409, "external_model", "此模型由外部部署管理");
    if (m.status === "published") throw bad("model_published", "模型已上線");
    if (m.status !== "publishing" && (!m.test?.ok || m.test.fingerprint !== fingerprint(m))) throw bad("test_required", "上線前請先通過模型測試");
    await routing.requireSupport();
    // The publishing state is persisted first so an interrupted publish can be resumed or rolled back.
    const pending = put({ ...m, status: "publishing", publishError: null, publishStartedAt: m.publishStartedAt || now() });
    const next = { ...pending, status: "published", everPublished: true, provisional: false, publishedAt: now(), publishedBy: by, publishError: null };
    try {
      await routing.write((d) => { if (!d.hidden_models.includes(m.name)) d.hidden_models.push(m.name); });
      await applyLive(next);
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
    return put({ ...next, detachPending: false });
  }

  async function remove(mid) {
    const m = find(mid);
    if (["published", "publishing", "external"].includes(m.status)) throw bad("model_published", "請先下線模型");
    if (m.detachPending) throw bad("detach_pending", "渠道尚未移除完成，請稍後再試");
    store.putDoc("models", list().filter((x) => x.id !== mid));
    reindex();
    return { ok: true };
  }

  function view() {
    adoptExternal();
    const chans = ledger.channels();
    const pools = upstream.state().pools;
    const mr = ledger.optionMap("ModelRatio"), cr = ledger.optionMap("CompletionRatio"), kr = ledger.optionMap("CacheRatio");
    return list().sort((a, b) => Boolean(b.preset) - Boolean(a.preset)).map((m) => {
      const targets = channelsFor(m);
      const attached = chans.filter((c) => c.models.includes(m.name)).map((c) => c.id);
      return {
        ...m,
        channelIds: m.channelIds || [],
        groups: m.groups || [],
        targets,
        attached,
        faceUsd: index.get(m.name)?.face,
        sellUsd: sellOf(m),
        cost: (() => {
          const t = multiplierFor(pools.find((p) => p.id === m.poolId) || pools[0], m.upstreamModel);
          return t.known ? { plan: t.plan, wallet: t.wallet, source: "pool" } : { plan: m.costMultiplier ?? 1, wallet: m.costMultiplier ?? 1, source: "model" };
        })(),
        live: ["published", "external"].includes(m.status) ? { modelRatio: mr[m.name] ?? null, completionRatio: cr[m.name] ?? null, cacheRatio: kr[m.name] ?? null } : null,
        tested: Boolean(m.test?.ok && m.test.fingerprint === fingerprint(m)),
      };
    });
  }

  /** Keeps published models aligned with the cache-hit-free promotion and finishes interrupted removals. */
  async function reconcile() {
    const free = cacheFree();
    const live = ledger.optionMap("CacheRatio");
    const mr = ledger.optionMap("ModelRatio");
    for (const m of list()) {
      const want = pricingOf(m, free);
      if (m.status === "published" && (live[m.name] !== want.CacheRatio || (m.sell && mr[m.name] !== want.ModelRatio))) {
        await gateway.setModelPricing(m.name, pricingOf(m, free));
        ledger.invalidate();
      }
      if (m.detachPending) { await detach(m); put({ ...m, detachPending: false }); }
    }
    // The gateway only passes a second public model through once it is listed in its runtime config.
    const xs = list();
    if (xs.some((m) => m.status === "publishing" || m.detachPending)) return;
    const want = served(xs).map((m) => m.id).sort().join();
    const have = (routing.read().models || []).map((m) => m.id).sort().join();
    if (want !== have && (await routing.live())) await syncRouting(xs);
  }

  async function saveSettings(input) {
    await routing.requireSupport();
    const next = { ...settings(), catalogOnly: Boolean(input.catalogOnly) };
    await routing.write((d) => { d.catalog_only = next.catalogOnly; });
    store.putDoc("model_settings", next);
    return next;
  }

  return { view, list, adoptExternal, settings, saveSettings: serial(saveSettings), reconcile: serial(reconcile), save: serial(save), test: serial(test), publish: serial(publish), unpublish: serial(unpublish), remove: serial(remove) };
}
