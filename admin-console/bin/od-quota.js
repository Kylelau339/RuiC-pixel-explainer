#!/usr/bin/env node
// Fallback for managing OpenDesign quota credentials from the server shell.
// The console's own 連接 OpenDesign flow is the normal way to connect an account.
//   docker exec -it cachedeep-admin node --disable-warning=ExperimentalWarning bin/od-quota.js <command>
// Commands: list | login <profile> [--workspace <id>] | workspace <profile> <id> | check <profile> | remove <profile>
// Credentials are stored encrypted. This tool never prints them.
import path from "node:path";
import { loadConfig } from "../src/config.js";
import { OD_ERRORS, OdError, PROFILE_RE, WORKSPACE_RE, checkSecretDir, createReader, inspectProfile, listProfiles, runVela, startDeviceLogin, withCredential } from "../src/od-quota.js";
import { createVault, dropAllHomes, dropHome, ensureSecretDir, fetchWorkspaces, readVelaConfig, scratchHome } from "../src/od-vault.js";

const cfg = loadConfig();
const dir = path.resolve(cfg.odQuotaDir);
const vault = createVault(cfg);
const read = createReader(cfg, { vault });
const [cmd, name, ...rest] = process.argv.slice(2);

let attempt = null;
const stop = new AbortController();
const signal = stop.signal;
const alive = () => { if (signal.aborted) fail("cancelled"); };
const fail = (msg) => { throw new Error(msg); };
const needName = () => { if (!PROFILE_RE.test(name || "")) fail("profile names use lowercase letters, digits, - and _ (max 40)"); };
const needWorkspace = (id) => { if (!WORKSPACE_RE.test(id || "")) fail("invalid workspace id"); return id; };

function ensureDir() {
  if (!checkSecretDir(dir, cfg.dataDir)) fail("CD_OD_QUOTA_DIR must be outside any git repository and outside the console data directory");
  if (!vault.ready) fail("CD_ADMIN_SECRET_KEY is required to encrypt credentials");
  ensureSecretDir(dir);
}

const report = (r) => console.log(`tier ${r.tier || "unknown"}, remaining ${r.remainingPct.toFixed(1)}%, resets ${r.resetsAt || "not started"}`);

async function login() {
  needName();
  const i = rest.indexOf("--workspace");
  const workspaceId = i >= 0 ? needWorkspace(rest[i + 1]) : "";
  if (!process.stdout.isTTY && process.env.CD_OD_QUOTA_ALLOW_PIPE !== "1") fail("run login in an interactive terminal so the sign-in link is not written to a log");
  ensureDir();
  const home = scratchHome();
  attempt = startDeviceLogin(cfg.odQuotaBin, home, {
    onActivation: ({ url, code }) => console.log(`Open this link and approve within 15 minutes:\n  ${url}\nCode: ${code}\nWaiting for approval...`),
  });
  try {
    const r = await attempt.done;
    attempt = null;
    alive();
    if (!r.ok) fail(`login did not complete (${r.error})`);
    const cred = readVelaConfig(home);
    if (!cred) fail("login finished without storing a credential");
    let ws = workspaceId ? { id: workspaceId, name: "", type: "" } : null;
    if (!ws) {
      const list = await fetchWorkspaces(cred.controlKey, { signal, ...(cfg.odQuotaTestApi ? { api: cfg.odQuotaTestApi } : {}) });
      alive();
      if (!list.ok) console.error(`could not list workspaces (${list.error})`);
      else if (!list.items.length) {
        await runVela(cfg.odQuotaBin, ["logout"], home, { signal }).catch(() => {});
        fail("this OpenDesign account has no usable workspace");
      } else if (list.items.length === 1) ws = list.items[0];
      else {
        console.log("several workspaces were found:");
        for (const w of list.items) console.log(`  ${w.id}  ${w.type}  ${w.name}`);
      }
    }
    if (ws) {
      try { report(await read({ workspaceId: ws.id, plainHome: home }, { signal })); } catch (e) {
        console.error(`quota check failed (${e instanceof OdError ? e.code : "unavailable"})`);
        ws = null;
      }
    }
    alive();
    vault.save(name, cred.raw, { workspaceId: ws?.id || "", workspaceName: ws?.name || "", workspaceType: ws?.type || "", account: cred.account });
    console.log(`saved profile ${name}`);
    if (!ws) console.log(`workspace is not set. Run: bin/od-quota.js workspace ${name} <workspace-id>`);
  } finally {
    dropHome(home);
  }
}

for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(sig, () => {
    if (signal.aborted) { dropAllHomes(); process.exit(130); }
    stop.abort();
    attempt?.cancel();
    setTimeout(() => { dropAllHomes(); process.exit(130); }, 5000).unref();
  });
}

try {
  process.umask(0o077);
  if (cmd === "list") {
    ensureDir();
    const rows = listProfiles(dir).map((p) => ({ profile: p.name, ready: p.ok, account: p.account || "", workspace: p.workspaceId || "", problem: p.ok ? "" : p.error }));
    if (rows.length) console.table(rows); else console.log("no profiles");
  } else if (cmd === "login") {
    await login();
  } else if (cmd === "workspace") {
    needName(); ensureDir();
    const workspaceId = needWorkspace(rest[0]);
    const p = inspectProfile(dir, name);
    if (!p.home) fail(OD_ERRORS[p.error]);
    report(await read({ name, workspaceId }, { signal }));
    alive();
    vault.setWorkspace(name, { workspaceId });
    console.log(`saved workspace for ${name}`);
  } else if (cmd === "check") {
    needName(); ensureDir();
    const p = inspectProfile(dir, name);
    if (!p.ok) fail(OD_ERRORS[p.error]);
    report(await read(p, { signal }));
  } else if (cmd === "remove") {
    needName(); ensureDir();
    if (inspectProfile(dir, name).error === "credential_missing") fail("profile not found");
    try { await withCredential(vault, name, (home) => runVela(cfg.odQuotaBin, ["logout"], home, { signal })); } catch { console.error("OpenDesign logout did not complete; deleting the local credential anyway"); }
    alive();
    vault.remove(name);
    console.log(`removed ${name}`);
  } else {
    console.error("usage: od-quota.js list | login <profile> [--workspace <id>] | workspace <profile> <id> | check <profile> | remove <profile>");
    process.exitCode = 2;
  }
} catch (e) {
  if (signal.aborted) { dropAllHomes(); console.error("cancelled"); process.exit(130); }
  console.error(e instanceof OdError ? `${e.code}: ${e.message}` : e.code && e.syscall ? `${e.code} while accessing ${e.path || "files"}` : e.message);
  process.exitCode = 1;
}
