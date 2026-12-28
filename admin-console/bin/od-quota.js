#!/usr/bin/env node
// Manage OpenDesign quota credentials from the server shell.
//   node bin/od-quota.js list
//   node bin/od-quota.js login <profile> [--workspace <id>]
//   node bin/od-quota.js workspace <profile> <id>
//   node bin/od-quota.js check <profile>
//   node bin/od-quota.js remove <profile>
// Credentials stay in CD_OD_QUOTA_DIR. This tool never prints them.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../src/config.js";
import { OD_ERRORS, OdError, PROFILE_RE, WORKSPACE_RE, checkSecretDir, createReader, inspectProfile, listProfiles, runVela, velaEnv } from "../src/od-quota.js";

const LOGIN_MS = 16 * 60e3;
const cfg = loadConfig();
const dir = path.resolve(cfg.odQuotaDir);
const [cmd, name, ...rest] = process.argv.slice(2);

const fail = (msg) => { throw new Error(msg); };
const needName = () => { if (!PROFILE_RE.test(name || "")) fail("profile names use lowercase letters, digits, - and _ (max 40)"); };
const needWorkspace = (id) => { if (!WORKSPACE_RE.test(id || "")) fail("invalid workspace id"); return id; };

function ensureDir() {
  if (!checkSecretDir(dir, cfg.dataDir)) fail("CD_OD_QUOTA_DIR must be outside any git repository and outside the console data directory");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(dir);
  if (!st.isDirectory()) fail("CD_OD_QUOTA_DIR must be a directory");
  fs.chmodSync(dir, 0o700);
}

function writeWorkspace(home, workspaceId) {
  const tmp = path.join(home, ".workspace.tmp");
  fs.writeFileSync(tmp, JSON.stringify({ workspaceId, updatedAt: new Date().toISOString() }) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, path.join(home, "workspace.json"));
}

function hasCredential(home) {
  const file = path.join(home, "config.json");
  try {
    fs.chmodSync(file, 0o600);
    const p = JSON.parse(fs.readFileSync(file, "utf8"))?.profiles?.prod;
    return Boolean(p?.controlKey);
  } catch { return false; }
}

/** Runs the device login and shows only the activation link and code. */
function deviceLogin(home) {
  return new Promise((resolve, reject) => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "odq-login-"));
    const child = spawn(cfg.odQuotaBin, ["login"], { env: velaEnv(home, scratch), cwd: scratch, stdio: ["ignore", "pipe", "pipe"] });
    let buf = "", shown = false;
    const timer = setTimeout(() => child.kill("SIGKILL"), LOGIN_MS);
    const onInt = () => child.kill("SIGTERM");
    process.once("SIGINT", onInt);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      if (shown) return;
      buf = (buf + d).slice(-4096);
      const url = /Open this URL to continue:\s*\r?\n\s*(https:\/\/\S+)/i.exec(buf)?.[1];
      const code = /^[^\S\r\n]*Code:\s*([A-Za-z0-9-]{4,16})\s*$/im.exec(buf)?.[1];
      if (url && code) {
        shown = true;
        console.log(`Open this link and approve within 15 minutes:\n  ${url}\nCode: ${code}\nWaiting for approval...`);
      }
    });
    child.stderr.resume();
    const done = (err) => {
      clearTimeout(timer);
      process.off("SIGINT", onInt);
      fs.rmSync(scratch, { recursive: true, force: true });
      err ? reject(err) : resolve();
    };
    child.on("error", () => done(new Error(`cannot run ${cfg.odQuotaBin}`)));
    child.on("close", (code) => done(code === 0 ? null : new Error(shown ? "login was not completed" : "login could not start")));
  });
}

async function discoverWorkspace(home) {
  try {
    const out = JSON.parse(await runVela(cfg.odQuotaBin, ["team-projects", "list"], home));
    return WORKSPACE_RE.test(String(out?.workspaceId || "")) ? out.workspaceId : "";
  } catch {
    return "";
  }
}

async function check(home, workspaceId) {
  const r = await createReader(cfg)({ home, workspaceId });
  console.log(`tier ${r.tier || "unknown"}, remaining ${r.remainingPct.toFixed(1)}%, resets ${r.resetsAt || "not started"}`);
}

async function login() {
  needName();
  const i = rest.indexOf("--workspace");
  let workspaceId = i >= 0 ? needWorkspace(rest[i + 1]) : "";
  if (!process.stdout.isTTY && process.env.CD_OD_QUOTA_ALLOW_PIPE !== "1") fail("run login in an interactive terminal so the sign-in link is not written to a log");
  ensureDir();
  const stage = fs.mkdtempSync(path.join(dir, ".login-"));
  fs.chmodSync(stage, 0o700);
  try {
    await deviceLogin(stage);
    if (!hasCredential(stage)) fail("login finished without storing a credential");
    workspaceId ||= await discoverWorkspace(stage);
    if (workspaceId) {
      try {
        await check(stage, workspaceId);
        writeWorkspace(stage, workspaceId);
      } catch (e) {
        console.error(`quota check failed (${e instanceof OdError ? e.code : "unavailable"})`);
        workspaceId = "";
      }
    }
    const home = path.join(dir, name);
    const old = `${stage}-old`;
    if (fs.existsSync(home)) fs.renameSync(home, old);
    fs.renameSync(stage, home);
    fs.rmSync(old, { recursive: true, force: true });
    console.log(`saved profile ${name}`);
    if (!workspaceId) console.log(`workspace is not set. Run: deploy/od-quota.sh workspace ${name} <workspace-id>`);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

try {
  process.umask(0o077);
  if (cmd === "list") {
    ensureDir();
    const rows = listProfiles(dir).map((p) => ({ profile: p.name, ready: p.ok, workspace: p.workspaceId || "", problem: p.ok ? "" : p.error }));
    if (rows.length) console.table(rows); else console.log("no profiles");
  } else if (cmd === "login") {
    await login();
  } else if (cmd === "workspace") {
    needName(); ensureDir();
    const workspaceId = needWorkspace(rest[0]);
    const p = inspectProfile(dir, name);
    if (!p.home) fail(OD_ERRORS[p.error]);
    await check(p.home, workspaceId);
    writeWorkspace(p.home, workspaceId);
    console.log(`saved workspace for ${name}`);
  } else if (cmd === "check") {
    needName(); ensureDir();
    const p = inspectProfile(dir, name);
    if (!p.ok) fail(OD_ERRORS[p.error]);
    await check(p.home, p.workspaceId);
  } else if (cmd === "remove") {
    needName(); ensureDir();
    const home = path.join(dir, name);
    if (!fs.existsSync(home)) fail("profile not found");
    try { await runVela(cfg.odQuotaBin, ["logout"], home); } catch { console.error("OpenDesign logout did not complete; deleting the local credential anyway"); }
    fs.rmSync(home, { recursive: true, force: true });
    console.log(`removed ${name}`);
  } else {
    console.error("usage: od-quota.js list | login <profile> [--workspace <id>] | workspace <profile> <id> | check <profile> | remove <profile>");
    process.exitCode = 2;
  }
} catch (e) {
  console.error(e instanceof OdError ? `${e.code}: ${e.message}` : e.code && e.syscall ? `${e.code} while accessing ${e.path || "files"}` : e.message);
  process.exitCode = 1;
}
