/**
 * Sidecar → routing proxy internal calls. The proxy holds the New API database.
 */
export function routingProxyBase() {
  return (process.env.CD_ROUTING_PROXY_URL || process.env.CD_ROUTE_URL || "http://127.0.0.1:8788").replace(/\/$/, "");
}

export async function callRoutingProxy(pathname, body, timeoutMs = 3000) {
  const headers = { "content-type": "application/json", accept: "application/json" };
  const secret = String(process.env.CD_PASS_INTERNAL_SECRET || "");
  if (secret) headers["x-cd-pass-internal"] = secret;
  const res = await fetch(`${routingProxyBase()}${pathname}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    const err = new Error(data?.error || `routing_proxy_${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}
