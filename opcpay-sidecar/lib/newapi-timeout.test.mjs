import assert from "node:assert/strict";
import http from "node:http";

const server = http.createServer((req, res) => {
  if (req.url.startsWith("/hang") || req.url.startsWith("/api/user/manage")) return;
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ success: true, data: { ok: true } }));
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
process.env.CD_NEWAPI_BASE = `http://127.0.0.1:${port}`;
process.env.CD_NEWAPI_ADMIN_TOKEN = "test-admin-token";

const { newApiAdminFetch, creditNewApiQuota } = await import("./newapi.js");

try {
  const ok = await newApiAdminFetch("/ok", { timeoutMs: 1000 });
  assert.equal(ok.success, true);

  const started = Date.now();
  await assert.rejects(
    () => newApiAdminFetch("/hang", { timeoutMs: 80 }),
    (err) => err.code === "newapi_timeout" && err.name === "AbortError"
  );
  assert.ok(Date.now() - started < 2000, "hung admin fetch returns within the timeout");

  process.env.CD_NEWAPI_ADMIN_TIMEOUT_MS = "80";
  const credit = await creditNewApiQuota(42, 100);
  assert.equal(credit.ok, false);
  assert.equal(credit.ambiguous, true);
  assert.equal(credit.error, "newapi_timeout");
  console.log("newapi-timeout.test ok");
} finally {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
