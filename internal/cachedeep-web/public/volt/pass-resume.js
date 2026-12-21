/**
 * Choose which unpaid pass checkout the console should confirm.
 * An in-progress poll or the saved Alipay return key wins over an older abandoned intent.
 */
export function passPendingKey(row) {
  return String(row?.idempotencyKey || row?.idempotency_key || "");
}

export function pickPassResumeKey(pending, { activeKey = "", savedKey = "" } = {}) {
  const open = Array.isArray(pending) ? pending : [];
  const keys = new Set(open.map(passPendingKey).filter(Boolean));
  if (activeKey && keys.has(activeKey)) return activeKey;
  if (savedKey && keys.has(savedKey)) return savedKey;
  const newest = open.slice().sort((a, b) =>
    String(b.createdAt || b.created_at || "").localeCompare(String(a.createdAt || a.created_at || ""))
  );
  return passPendingKey(newest[0]);
}
