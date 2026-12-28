import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { HttpError, bad, str } from "./util.js";

const scryptAsync = promisify(scrypt);
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export const ROLES = ["viewer", "operator", "owner"];
export const COOKIE = "cd_ops_session";

export function roleAtLeast(role, min) {
  return ROLES.indexOf(role) >= ROLES.indexOf(min) && ROLES.includes(role);
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(password, stored) {
  const [kind, n, salt, hash] = String(stored || "").split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const actual = await scryptAsync(String(password), Buffer.from(salt, "base64"), expected.length, { ...SCRYPT, N: Number(n) });
  return timingSafeEqual(actual, expected);
}

export function checkPasswordPolicy(password) {
  const p = String(password || "");
  if (p.length < 12) throw bad("weak_password", "密碼至少需要 12 個字元");
  if (p.length > 256) throw bad("weak_password", "密碼過長");
  return p;
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function b32encode(buf) {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function b32decode(s) {
  let bits = 0, value = 0;
  const out = [];
  for (const c of s.replace(/=+$/, "").toUpperCase()) {
    const i = B32.indexOf(c);
    if (i < 0) continue;
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function totpCode(secret, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", b32decode(secret)).update(msg).digest();
  const off = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(off) & 0x7fffffff) % 1e6).padStart(6, "0");
}

function matchTotp(secret, code, lastStep = 0) {
  const c = String(code || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return 0;
  const now = Math.floor(Date.now() / 30000);
  for (const step of [now - 1, now, now + 1]) {
    if (step > lastStep && timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(c))) return step;
  }
  return 0;
}

const sha = (s) => createHash("sha256").update(s).digest("hex");

export function publicOperator(op) {
  return {
    id: op.id,
    username: op.username,
    displayName: op.display_name || op.username,
    role: op.role,
    totp: Boolean(op.totp_secret),
    disabled: Boolean(op.disabled),
    createdAt: op.created_at,
    lastLoginAt: op.last_login_at,
  };
}

export function createAuth(store, cfg) {
  const db = store.db;
  let dummyHash = null;

  function loadKey() {
    if (cfg.secretKey) return createHash("sha256").update(cfg.secretKey).digest();
    const file = path.join(cfg.dataDir, "secret.key");
    try { return Buffer.from(fs.readFileSync(file, "utf8").trim(), "hex"); } catch {}
    const k = randomBytes(32);
    fs.writeFileSync(file, k.toString("hex"), { mode: 0o600 });
    return k;
  }
  const key = loadKey();
  function seal(plain) {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", key, iv);
    const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return `v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${body.toString("base64")}`;
  }
  function open(stored) {
    if (!stored || !stored.startsWith("v1:")) return stored;
    const [, iv, tag, body] = stored.split(":");
    try {
      const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
      d.setAuthTag(Buffer.from(tag, "base64"));
      return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
    } catch {
      throw new HttpError(500, "totp_unreadable", "無法讀取兩步驗證設定，請檢查 CD_ADMIN_SECRET_KEY");
    }
  }
  for (const op of db.prepare("SELECT id, totp_secret FROM operators WHERE totp_secret IS NOT NULL AND totp_secret NOT LIKE 'v1:%'").all()) {
    db.prepare("UPDATE operators SET totp_secret = ?, totp_pending = NULL WHERE id = ?").run(seal(op.totp_secret), op.id);
  }

  const byName = (u) => db.prepare("SELECT * FROM operators WHERE username = ?").get(String(u || ""));
  const byId = (i) => db.prepare("SELECT * FROM operators WHERE id = ?").get(Number(i));
  const clear = (k) => db.prepare("DELETE FROM throttle WHERE key = ?").run(k);

  function throttle(k) {
    const f = db.prepare("SELECT until FROM throttle WHERE key = ?").get(k);
    if (f && f.until > Date.now()) {
      throw new HttpError(429, "too_many_attempts", "嘗試次數過多，請稍後再試", {
        retryAfterSec: Math.ceil((f.until - Date.now()) / 1000),
      });
    }
  }
  function fail(k, limit) {
    const now = Date.now();
    let f = db.prepare("SELECT * FROM throttle WHERE key = ?").get(k);
    if (!f || now - f.first > 15 * 60000) f = { count: 0, first: now, until: 0 };
    f.count += 1;
    if (f.count >= limit) f.until = now + Math.min(15 * 60000, 60000 * 2 ** (f.count - limit));
    db.prepare("INSERT OR REPLACE INTO throttle(key, count, first, until) VALUES (?, ?, ?, ?)").run(k, f.count, f.first, f.until);
    db.prepare("DELETE FROM throttle WHERE first < ? AND until < ?").run(now - 15 * 60000, now);
  }

  /** Gives back an attempt that was counted before the password check. */
  function refund(k, limit) {
    const f = db.prepare("SELECT * FROM throttle WHERE key = ?").get(k);
    if (!f) return;
    if (f.count <= 1) return clear(k);
    db.prepare("UPDATE throttle SET count = ?, until = ? WHERE key = ?").run(f.count - 1, f.count - 1 < limit ? 0 : f.until, k);
  }
  let logins = 0;
  const MAX_LOGINS = 4;

  function useTotp(op, code) {
    const k = `t:${op.id}`;
    throttle(k);
    const step = op.totp_secret ? matchTotp(open(op.totp_secret), code, op.totp_last_step) : 0;
    if (!step) {
      fail(k, 5);
      throw new HttpError(403, "invalid_totp", "兩步驗證碼不正確或已使用過");
    }
    if (!db.prepare("UPDATE operators SET totp_last_step = ? WHERE id = ? AND COALESCE(totp_last_step, 0) < ?").run(step, op.id, step).changes) throw new HttpError(403, "invalid_totp", "兩步驗證碼不正確或已使用過");
    clear(k);
  }
  const needsTotp = (op) => Boolean(cfg.requireTotp && roleAtLeast(op.role, "operator") && !op.totp_secret);

  async function finishLogin({ password, totp }, meta, name, ipKey, userKey) {
    const op = byName(name);
    dummyHash ??= hashPassword(randomBytes(16).toString("hex"));
    const okPw = await verifyPassword(String(password || "").slice(0, 256), op ? op.password_hash : await dummyHash);
    if (!op || !okPw || op.disabled) {
      store.audit({ operator: name || "-", action: "auth.login", ok: false, ip: meta.ip });
      throw new HttpError(401, "invalid_credentials", "帳號或密碼不正確");
    }
    if (op.totp_secret) {
      if (!totp) {
        refund(ipKey, 10);
        refund(userKey, 5);
        throw new HttpError(401, "totp_required", "請輸入兩步驗證碼");
      }
      const step = matchTotp(open(op.totp_secret), totp, byId(op.id).totp_last_step);
      if (!step || !db.prepare("UPDATE operators SET totp_last_step = ? WHERE id = ? AND COALESCE(totp_last_step, 0) < ?").run(step, op.id, step).changes) {
        store.audit({ operator: op.username, action: "auth.totp", ok: false, ip: meta.ip });
        throw new HttpError(401, "invalid_totp", "兩步驗證碼不正確");
      }
    }
    refund(ipKey, 10);
    clear(userKey);
    const token = randomBytes(32).toString("base64url");
    const csrf = randomBytes(24).toString("base64url");
    const now = Date.now();
    db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now);
    db.prepare("INSERT INTO sessions(id, operator_id, csrf, ip, user_agent, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
      sha(token), op.id, csrf, meta.ip, str(meta.userAgent, 200), now, now, now + cfg.sessionHours * 3600000,
    );
    db.prepare("UPDATE operators SET last_login_at = ? WHERE id = ?").run(now, op.id);
    store.audit({ operator: op.username, action: "auth.login", ip: meta.ip });
    return { token, csrf, operator: publicOperator(byId(op.id)) };
  }

  const auth = {
    hasOperators() {
      return db.prepare("SELECT COUNT(*) AS n FROM operators").get().n > 0;
    },
    listOperators() {
      return db.prepare("SELECT * FROM operators ORDER BY id").all().map(publicOperator);
    },
    async createOperator({ username, password, role = "viewer", displayName = "" }) {
      const name = str(username, 40);
      if (!/^[A-Za-z0-9._@-]{3,40}$/.test(name)) throw bad("invalid_username", "帳號需為 3–40 個英數字元");
      if (!ROLES.includes(role)) throw bad("invalid_role", "權限無效");
      if (byName(name)) throw new HttpError(409, "exists", "此營運帳號已存在");
      const hash = await hashPassword(checkPasswordPolicy(password));
      const r = db
        .prepare("INSERT INTO operators(username, display_name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(name, str(displayName, 60) || name, role, hash, Date.now());
      return publicOperator(byId(r.lastInsertRowid));
    },
    async updateOperator(opId, patch, actorId) {
      const op = byId(opId);
      if (!op) throw new HttpError(404, "not_found", "找不到營運帳號");
      const role = patch.role ?? op.role;
      if (!ROLES.includes(role)) throw bad("invalid_role", "權限無效");
      const disabled = patch.disabled == null ? op.disabled : patch.disabled ? 1 : 0;
      if (op.role === "owner" && (role !== "owner" || disabled)) {
        const owners = db.prepare("SELECT COUNT(*) AS n FROM operators WHERE role = 'owner' AND disabled = 0 AND id != ?").get(op.id).n;
        if (!owners) throw bad("last_owner", "至少需要保留一位擁有者");
      }
      if (op.id === actorId && disabled) throw bad("self_disable", "不能停用自己的帳號");
      const hash = patch.password ? await hashPassword(checkPasswordPolicy(patch.password)) : op.password_hash;
      db.prepare("UPDATE operators SET role = ?, disabled = ?, display_name = ?, password_hash = ? WHERE id = ?").run(
        role, disabled, patch.displayName != null ? str(patch.displayName, 60) || op.username : op.display_name, hash, op.id,
      );
      if (patch.resetTotp) db.prepare("UPDATE operators SET totp_secret = NULL, totp_pending = NULL WHERE id = ?").run(op.id);
      if (disabled || patch.password || patch.resetTotp || role !== op.role) auth.revokeAll(op.id);
      return publicOperator(byId(op.id));
    },
    async login(input, meta) {
      const name = str(input.username, 40).toLowerCase();
      const ipKey = `ip:${meta.ip}`;
      const userKey = `u:${name}|${meta.ip}`;
      throttle(ipKey);
      throttle(userKey);
      if (logins >= MAX_LOGINS) throw new HttpError(429, "too_many_attempts", "登入請求過多，請稍後再試", { retryAfterSec: 2 });
      fail(ipKey, 10);
      fail(userKey, 5);
      logins += 1;
      try {
        return await finishLogin(input, meta, name, ipKey, userKey);
      } finally {
        logins -= 1;
      }
    },
    session(token, { background = false } = {}) {
      if (!token || token.length > 100) return null;
      const sid = sha(token);
      const s = db.prepare("SELECT * FROM sessions WHERE id = ?").get(sid);
      if (!s) return null;
      const now = Date.now();
      if (s.expires_at < now || now - s.last_seen_at > cfg.idleMinutes * 60000) {
        db.prepare("DELETE FROM sessions WHERE id = ?").run(sid);
        return null;
      }
      const op = byId(s.operator_id);
      if (!op || op.disabled) return null;
      if (!background && now - s.last_seen_at > 30000) db.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").run(now, sid);
      return { id: sid, csrf: s.csrf, expiresAt: s.expires_at, operator: publicOperator(op), needsTotp: needsTotp(op) };
    },
    logout(sid) {
      db.prepare("DELETE FROM sessions WHERE id = ?").run(sid);
    },
    revokeAll(opId, except = "") {
      db.prepare("DELETE FROM sessions WHERE operator_id = ? AND id != ?").run(opId, except);
    },
    listSessions(opId, current) {
      return db
        .prepare("SELECT id, ip, user_agent, created_at, last_seen_at, expires_at FROM sessions WHERE operator_id = ? AND expires_at > ? ORDER BY last_seen_at DESC")
        .all(opId, Date.now())
        .map((s) => ({ id: s.id.slice(0, 12), ip: s.ip, userAgent: s.user_agent, createdAt: s.created_at, lastSeenAt: s.last_seen_at, expiresAt: s.expires_at, current: s.id === current }));
    },
    async confirmPassword(opId, password) {
      const key = `c:${opId}`;
      throttle(key);
      fail(key, 5);
      const op = byId(opId);
      if (!op || !(await verifyPassword(String(password || "").slice(0, 256), op.password_hash))) {
        throw new HttpError(403, "confirm_failed", "管理密碼不正確");
      }
      clear(key);
      return op;
    },
    /** Re-authenticates sensitive actions with the operator's own TOTP, or their password when TOTP is not required. */
    async stepUp(opId, { totp, confirmPassword }) {
      const op = byId(opId);
      if (!op) throw new HttpError(401, "unauthenticated", "請先登入");
      if (op.totp_secret) {
        if (!totp) throw new HttpError(403, "step_up_required", "請輸入兩步驗證碼", { method: "totp" });
        useTotp(op, totp);
        return op;
      }
      if (needsTotp(op)) throw new HttpError(403, "totp_setup_required", "請先設定兩步驗證");
      if (!confirmPassword) throw new HttpError(403, "step_up_required", "請輸入管理密碼", { method: "password" });
      return auth.confirmPassword(opId, confirmPassword);
    },
    async changePassword(opId, current, next, sid) {
      checkPasswordPolicy(next);
      await auth.confirmPassword(opId, current);
      db.prepare("UPDATE operators SET password_hash = ? WHERE id = ?").run(await hashPassword(checkPasswordPolicy(next)), opId);
      auth.revokeAll(opId, sid);
    },
    async beginTotp(opId, password, currentCode) {
      const op = await auth.confirmPassword(opId, password);
      if (op.totp_secret) useTotp(op, currentCode);
      const secret = b32encode(randomBytes(20));
      db.prepare("UPDATE operators SET totp_pending = ? WHERE id = ?").run(seal(secret), opId);
      const label = encodeURIComponent(`CacheDeep Ops:${op.username}`);
      return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=CacheDeep%20Ops` };
    },
    enableTotp(opId, code) {
      const op = byId(opId);
      const step = op?.totp_pending ? matchTotp(open(op.totp_pending), code) : 0;
      if (!step) throw bad("invalid_totp", "驗證碼不正確");
      db.prepare("UPDATE operators SET totp_secret = totp_pending, totp_pending = NULL, totp_last_step = ? WHERE id = ?").run(step, opId);
    },
    async disableTotp(opId, password, currentCode) {
      const op = await auth.confirmPassword(opId, password);
      if (cfg.requireTotp && roleAtLeast(op.role, "operator")) throw bad("totp_mandatory", "此權限必須保留兩步驗證");
      if (op.totp_secret) useTotp(op, currentCode);
      db.prepare("UPDATE operators SET totp_secret = NULL, totp_pending = NULL WHERE id = ?").run(opId);
    },
    cookie(token, maxAgeSec) {
      return [
        `${COOKIE}=${token}`,
        `Path=${cfg.basePath}`,
        "HttpOnly",
        "SameSite=Strict",
        `Max-Age=${maxAgeSec}`,
        cfg.cookieSecure ? "Secure" : "",
      ].filter(Boolean).join("; ");
    },
  };
  return auth;
}

export function readCookie(header, name = COOKIE) {
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return "";
}

export function csrfOk(expected, got) {
  const a = Buffer.from(String(expected || ""));
  const b = Buffer.from(String(got || ""));
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}
