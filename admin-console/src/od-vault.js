import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { APP_ROOT } from "./config.js";

export const PROFILE_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const WORKSPACE_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
export const SEALED = "credential.enc";
export const OD_API = "https://amr-api.open-design.ai";

const inside = (parent, child) => {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

function realish(p) {
  const abs = path.resolve(p);
  try { return fs.realpathSync(abs); } catch {
    const up = path.dirname(abs);
    return up === abs ? abs : path.join(realish(up), path.basename(abs));
  }
}

/** Credentials must stay out of the repository and out of the backed-up console data. */
export function checkSecretDir(dir, dataDir) {
  const d = realish(dir);
  const app = realish(APP_ROOT);
  if (inside(app, d) || (dataDir && inside(realish(dataDir), d))) return false;
  for (let p = d; ; p = path.dirname(p)) {
    if (fs.existsSync(path.join(p, ".git"))) return false;
    if (path.dirname(p) === p) return true;
  }
}

const privateMode = (st) => (st.mode & 0o077) === 0;
const lstat = (p) => { try { return fs.lstatSync(p); } catch { return null; } };
const text = (v, n = 80) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, n) : "");

/** Inspects one stored credential without decrypting it. */
export function inspectProfile(dir, name) {
  if (!PROFILE_RE.test(String(name || ""))) return { name, ok: false, error: "credential_missing" };
  const root = lstat(dir);
  const home = path.join(dir, name);
  const h = lstat(home);
  const c = lstat(path.join(home, SEALED));
  if (!root || !h || !c) return { name, ok: false, error: "credential_missing" };
  if (!root.isDirectory() || !h.isDirectory() || !c.isFile() || ![root, h, c].every(privateMode)) return { name, ok: false, error: "credential_insecure" };
  const revision = `${c.ino}:${c.mtimeMs}:${c.size}`;
  const metaPath = path.join(home, "workspace.json");
  let meta = {};
  if (lstat(metaPath)?.isFile()) {
    try { meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) || {}; } catch {}
  }
  const workspaceId = String(meta.workspaceId || "");
  const info = { workspaceName: text(meta.workspaceName), workspaceType: meta.workspaceType === "team" ? "team" : meta.workspaceType === "personal" ? "personal" : "", account: text(meta.account, 120) };
  if (!WORKSPACE_RE.test(workspaceId)) return { name, ok: false, error: "workspace_missing", home, revision, ...info };
  return { name, ok: true, home, workspaceId, revision: `${revision}:${workspaceId}`, ...info };
}

export function listProfiles(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.filter((n) => PROFILE_RE.test(n)).sort().map((n) => inspectProfile(dir, n));
}

export function ensureSecretDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(dir);
  if (!st.isDirectory()) throw new Error("credential directory is not a directory");
  if (!privateMode(st)) fs.chmodSync(dir, 0o700);
}

function writePrivate(file, data) {
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, data, { mode: 0o600, flag: "wx" });
  fs.renameSync(tmp, file);
}

/** AES-256-GCM storage for Vela credentials, keyed from CD_ADMIN_SECRET_KEY. */
export function createVault(cfg) {
  const key = cfg.secretKey ? Buffer.from(hkdfSync("sha256", cfg.secretKey, "cachedeep-admin", "od-quota-credential-v1", 32)) : null;
  const dir = cfg.odQuotaDir;
  const need = () => { if (!key) throw new Error("CD_ADMIN_SECRET_KEY is required"); };

  function seal(name, plain) {
    need();
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", key, iv);
    c.setAAD(Buffer.from(name));
    const body = Buffer.concat([c.update(plain), c.final()]);
    return `odq1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${body.toString("base64")}\n`;
  }

  function open(name) {
    need();
    const [v, iv, tag, body] = fs.readFileSync(path.join(dir, name, SEALED), "utf8").trim().split(":");
    if (v !== "odq1") throw new Error("unknown credential format");
    const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
    d.setAAD(Buffer.from(name));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]);
  }

  function setWorkspace(name, ws) {
    const file = path.join(dir, name, "workspace.json");
    let prev = {};
    try { prev = JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch {}
    const next = {
      workspaceId: ws.workspaceId || "",
      workspaceName: text(ws.workspaceName),
      workspaceType: ws.workspaceType || "",
      account: text(ws.account ?? prev.account, 120),
      updatedAt: new Date().toISOString(),
    };
    writePrivate(file, JSON.stringify(next) + "\n");
  }

  function save(name, plain, ws = {}) {
    if (!PROFILE_RE.test(name)) throw new Error("invalid profile name");
    ensureSecretDir(dir);
    const stage = fs.mkdtempSync(path.join(dir, ".save-"));
    try {
      fs.chmodSync(stage, 0o700);
      fs.writeFileSync(path.join(stage, SEALED), seal(name, plain), { mode: 0o600 });
      const home = path.join(dir, name);
      const old = `${stage}-old`;
      if (fs.existsSync(home)) fs.renameSync(home, old);
      fs.renameSync(stage, home);
      fs.rmSync(old, { recursive: true, force: true });
      setWorkspace(name, ws);
    } finally {
      fs.rmSync(stage, { recursive: true, force: true });
    }
  }

  function remove(name) {
    if (PROFILE_RE.test(name)) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  }

  return { ready: Boolean(key), dir, open, save, setWorkspace, remove };
}

/** A private scratch directory on the temporary filesystem for a decrypted credential. */
export function scratchHome(plain) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "odq-home-"));
  fs.chmodSync(home, 0o700);
  openHomes.add(home);
  if (plain) fs.writeFileSync(path.join(home, "config.json"), plain, { mode: 0o600 });
  return home;
}

const openHomes = new Set();
export const dropHome = (home) => { if (home) { openHomes.delete(home); fs.rmSync(home, { recursive: true, force: true }); } };
export const dropAllHomes = () => { for (const h of [...openHomes]) dropHome(h); };

/** Removes scratch homes left behind by a crash. */
export function sweepScratch(maxAgeMs = 60 * 60e3) {
  let names = [];
  try { names = fs.readdirSync(os.tmpdir()); } catch { return; }
  for (const n of names) {
    if (!n.startsWith("odq-home-")) continue;
    const p = path.join(os.tmpdir(), n);
    const st = lstat(p);
    if (st && st.uid === process.getuid?.() && Date.now() - st.mtimeMs > maxAgeMs) dropHome(p);
  }
}

export function readVelaConfig(home) {
  try {
    const full = fs.readFileSync(path.join(home, "config.json"));
    const doc = JSON.parse(full.toString("utf8"));
    full.fill(0);
    const p = doc?.profiles?.prod;
    if (!p?.controlKey || p.pendingLogin) return null;
    // funding-check and logout only use the control key.
    const { runtimeKey, pendingRevocations, ...kept } = p;
    const raw = Buffer.from(JSON.stringify({ ...doc, profiles: { prod: kept } }));
    return { raw, controlKey: String(p.controlKey), account: text(p.user?.email || p.user?.name || "", 120) };
  } catch {
    return null;
  }
}

/** Workspaces the signed-in account can use, personal first. */
export function parseWorkspaces(body) {
  if (!Array.isArray(body?.items)) return null;
  const out = [];
  for (const w of body.items) {
    const id = typeof w?.workspaceId === "string" ? w.workspaceId.trim() : "";
    if (!WORKSPACE_RE.test(id)) return null;
    if (w.memberStatus && w.memberStatus !== "active") continue;
    if (["deleting", "deleted"].includes(w.lifecycleState)) continue;
    out.push({
      id,
      name: text(w.workspaceName) || id,
      type: w.workspaceType === "team" ? "team" : "personal",
      role: ["owner", "admin", "member"].includes(w.role) ? w.role : "",
    });
  }
  return out.sort((a, b) => (a.type === b.type ? 0 : a.type === "personal" ? -1 : 1)).slice(0, 50);
}

/**
 * Vela has no command that lists workspaces. This is the directory read the
 * OpenDesign daemon performs with the same session, used once while connecting.
 */
export async function fetchWorkspaces(controlKey, { api = OD_API, fetchImpl = fetch, timeoutMs = 10000, signal } = {}) {
  let res;
  try {
    res = await fetchImpl(new URL("/api/v1/workspaces", api), {
      method: "GET",
      headers: { authorization: `Bearer ${controlKey}`, accept: "application/json" },
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { ok: false, error: "unavailable" };
  }
  if (res.status === 401 || res.status === 403) return { ok: false, error: "auth" };
  if (res.status === 429) return { ok: false, error: "rate_limited" };
  if (!res.ok) return { ok: false, error: "unavailable" };
  try {
    const raw = await res.text();
    const items = raw.length <= 512 * 1024 ? parseWorkspaces(JSON.parse(raw)) : null;
    return items ? { ok: true, items } : { ok: false, error: "invalid_response" };
  } catch {
    return { ok: false, error: "invalid_response" };
  }
}
