/**
 * Pure classify / upstream-level tests — avoid importing newapi via full module.
 * Mirrors classifyConcurrency + deriveUpstreamLevel in admin-detectors.js.
 */
function classifyConcurrency(active, limit, opts = {}) {
  const m = Number(limit) || 0;
  const softWaiting = Number(opts.softWaiting) || 0;
  if (m <= 0) {
    return { level: "unknown", label: "未設定 OD 並行上限", ratio: null };
  }
  const ratio = active / m;
  if (active >= m) {
    return { level: "at_cap", label: "已達 OD 帳號並行上限（共享 20）", ratio };
  }
  if (softWaiting > 0 && ratio >= 0.75) {
    return { level: "at_cap", label: "接近 OD 上限（閘道已排隊）", ratio };
  }
  if (softWaiting > 0 || ratio >= 0.75) {
    return {
      level: "near",
      label: softWaiting > 0 ? "接近上限（閘道排隊中）" : "接近 OD 並行上限",
      ratio,
    };
  }
  return { level: "ok", label: "正常", ratio };
}

function deriveUpstreamLevel(j) {
  if (!j || typeof j !== "object") return "unknown";
  if (j.level) return String(j.level);
  const channels = Array.isArray(j.channels) ? j.channels : [];
  if (channels.length) {
    const activeN = channels.filter(
      (c) =>
        c?.state === "active" ||
        c?.level === "ok" ||
        Number(c?.status) === 1
    ).length;
    if (activeN > 0) return "ok";
    const knownBad = channels.every(
      (c) =>
        c?.state === "exhausted" ||
        c?.state === "disabled" ||
        c?.level === "down" ||
        Number(c?.status) === 2 ||
        Number(c?.status) === 3
    );
    return knownBad ? "down" : "unknown";
  }
  const active = Number(j.active);
  const total = Number(j.total);
  if (Number.isFinite(active) && active > 0) return "ok";
  if (Number.isFinite(total) && total > 0 && Number.isFinite(active) && active === 0) {
    return "down";
  }
  return "unknown";
}

const OD_LIMIT = 20;
const cases = [
  [0, 20, 0, "ok"],
  [15, 20, 0, "near"], // 75%
  [20, 20, 0, "at_cap"],
  [16, 20, 2, "at_cap"],
  [0, 0, 0, "unknown"],
];

let failed = 0;
for (const [a, m, w, exp] of cases) {
  const got = classifyConcurrency(a, m, { softWaiting: w }).level;
  if (got !== exp) {
    console.error("fail", { a, m, w, exp, got });
    failed++;
  }
}

const upstreamCases = [
  [{}, "unknown"],
  [{ channels: [{ id: 1 }] }, "unknown"], // list only, no state → not down
  [{ channels: [{ state: "exhausted" }, { state: "exhausted" }] }, "down"],
  [{ channels: [{ state: "active" }, { state: "exhausted" }] }, "ok"],
  [{ active: 0, total: 5 }, "down"],
  [{ active: 2, total: 5 }, "ok"],
  [{ level: "ok", active: 0 }, "ok"], // explicit level wins
];
for (const [j, exp] of upstreamCases) {
  const got = deriveUpstreamLevel(j);
  if (got !== exp) {
    console.error("upstream fail", { j, exp, got });
    failed++;
  }
}

if (failed) process.exit(1);
console.log(
  JSON.stringify({
    ok: true,
    cases: cases.length,
    upstreamCases: upstreamCases.length,
    OD_LIMIT,
  })
);
