/**
 * Pure classify tests — avoid importing newapi via admin-detectors full module.
 * Mirrors classifyConcurrency in admin-detectors.js.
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

const OD_LIMIT = 20;
const cases = [
  [0, 20, 0, "ok"],
  [15, 20, 0, "near"], // 75%
  [20, 20, 0, "at_cap"],
  [16, 20, 2, "near"], // soft waiting, ratio 0.8 → near (unless >=0.75 with waiting → at_cap)
  [0, 0, 0, "unknown"],
];
// 16/20=0.8 with softWaiting → at_cap per softWaiting && ratio>=0.75
cases[3] = [16, 20, 2, "at_cap"];

let failed = 0;
for (const [a, m, w, exp] of cases) {
  const got = classifyConcurrency(a, m, { softWaiting: w }).level;
  if (got !== exp) {
    console.error("fail", { a, m, w, exp, got });
    failed++;
  }
}
if (failed) process.exit(1);
console.log(JSON.stringify({ ok: true, cases: cases.length, OD_LIMIT }));
