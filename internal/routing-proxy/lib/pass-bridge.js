/**
 * Routing-proxy client for sidecar pass admission.
 * Sidecar down → PAYG continues. Pass decisions never leak upstream names.
 */
const SIDECAR = (process.env.CD_PASS_SIDECAR_URL || "http://127.0.0.1:8790").replace(/\/$/, "");

function internalHeaders() {
  const headers = { "content-type": "application/json", accept: "application/json" };
  const secret = String(process.env.CD_PASS_INTERNAL_SECRET || "");
  if (secret) headers["x-cd-pass-internal"] = secret;
  return headers;
}

async function post(pathname, body) {
  const res = await fetch(`${SIDECAR}${pathname}`, {
    method: "POST",
    headers: internalHeaders(),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(4000),
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  return { status: res.status, data };
}

export async function admitPass({ userId, tokenKey, payload }) {
  if (!userId) return { billing: "payg", ok: true };
  try {
    const { data } = await post("/internal/pass/admit", {
      user_id: userId,
      token_key: tokenKey,
      payload,
    });
    if (!data || !data.billing) return { billing: "payg", ok: true, sidecar: "empty" };
    return data;
  } catch {
    return { billing: "payg", ok: true, sidecar: "unreachable" };
  }
}

export async function settlePass(body) {
  try {
    await post("/internal/pass/settle", body);
  } catch {
    /* ledger retry is sidecar-side; request already finished */
  }
}

export async function releasePass(leaseId) {
  if (!leaseId) return;
  try {
    await post("/internal/pass/release", { lease_id: leaseId });
  } catch {
    /* ignore */
  }
}

export function usageFromSseText(text) {
  const lines = String(text || "").split("\n");
  let usage = null;
  let contentChars = 0;
  for (const line of lines) {
    if (!line.startsWith("data:")) continue;
    const raw = line.slice(5).trim();
    if (!raw || raw === "[DONE]") continue;
    try {
      const payload = JSON.parse(raw);
      if (payload?.usage) usage = payload.usage;
      const delta = payload?.choices?.[0]?.delta?.content;
      if (typeof delta === "string") contentChars += delta.length;
    } catch {
      /* ignore */
    }
  }
  const prompt = Number(usage?.prompt_tokens || 0);
  const completion = Number(usage?.completion_tokens || 0);
  const cache = Number(
    usage?.prompt_tokens_details?.cached_tokens || usage?.cache_tokens || 0
  );
  if (prompt || completion) {
    return { prompt_tokens: prompt, completion_tokens: completion, cache_tokens: cache, estimated: false };
  }
  return {
    prompt_tokens: 0,
    completion_tokens: contentChars ? Math.max(1, Math.ceil(contentChars / 4)) : 0,
    cache_tokens: 0,
    estimated: true,
  };
}
