import assert from "node:assert/strict";
import http from "node:http";

let manageMode = "hang";
const server = http.createServer((req, res) => {
  if (req.url.startsWith("/hang") || (req.url.startsWith("/api/user/manage") && manageMode === "hang")) return;
  if (req.url.startsWith("/api/user/manage") && manageMode === "reject") {
    res.writeHead(401, { "content-type": "application/json" });
    res.end(JSON.stringify({ success: false, message: "unauthorized" }));
    return;
  }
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

  manageMode = "reject";
  delete process.env.CD_NEWAPI_ADMIN_TIMEOUT_MS;
  const rejected = await creditNewApiQuota(42, 100);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.ambiguous, false);
  assert.equal(rejected.status, 401);
  console.log("newapi-timeout.test ok");
} finally {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
