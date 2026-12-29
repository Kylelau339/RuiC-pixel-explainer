import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { HttpError, bad, str } from "./util.js";

const scryptAsync = promisify(scrypt);
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export const ROLES = ["viewer", "operator", "owner"];
export const COOKIE = "cd_ops_session";
export const EMAIL_SETUP_COOKIE = "cd_ops_email_setup";
/** The only email that may start an admin login. */
export const LOGIN_EMAIL = "minecarftbasketball@gmail.com";
export const LOGIN_OWNER = "kyle";
const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
const EMAIL_SETUP_TTL_MS = 10 * 60 * 1000;
const EMAIL_CODE_COOLDOWN_MS = 60 * 1000;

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
    totpBound: Boolean(op.totp_bound),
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
  const loginOwner = () => {
    db.prepare("UPDATE operators SET email = ? WHERE username = ?").run(LOGIN_EMAIL, LOGIN_OWNER);
    const op = byName(LOGIN_OWNER);
    return op && !op.disabled && String(op.email || "").toLowerCase() === LOGIN_EMAIL ? op : null;
  };
  const normEmail = (v) => str(v, 120).toLowerCase();
  const safeEqual = (a, b) => {
    const left = Buffer.from(String(a || ""));
    const right = Buffer.from(String(b || ""));
    return left.length > 0 && left.length === right.length && timingSafeEqual(left, right);
  };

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
  const needsEmailEnroll = (op) => Boolean(cfg.requireTotp && roleAtLeast(op.role, "operator") && !op.totp_secret);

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
      if (!step || !db.prepare("UPDATE operators SET totp_last_step = ?, totp_bound = 1 WHERE id = ? AND COALESCE(totp_last_step, 0) < ?").run(step, op.id, step).changes) {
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
      if (patch.resetTotp) db.prepare("UPDATE operators SET totp_secret = NULL, totp_pending = NULL, totp_bound = 0 WHERE id = ?").run(op.id);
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
    async sendLoginMail(to, code) {
      if (!cfg.resendKey) throw new HttpError(503, "no_mail_key", "尚未設定寄信金鑰");
      let res;
      try {
        res = await fetch(cfg.resendUrl, {
          method: "POST",
          headers: { Authorization: `Bearer ${cfg.resendKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: cfg.resendFrom,
            to: [to],
            subject: "CacheDeep 營運台登入驗證碼",
            text: `你的營運台登入驗證碼是 ${code}。\n此驗證碼 10 分鐘內有效，只能使用一次。\n請勿把驗證碼告訴任何人。信件不會包含密碼。\n若你沒有要求登入，可以忽略這封信。`,
          }),
          signal: AbortSignal.timeout(10000),
        });
      } catch {
        throw new HttpError(503, "mail_failed", "驗證碼寄送失敗，請稍後再試");
      }
      if (!res.ok) throw new HttpError(503, "mail_failed", "驗證碼寄送失敗，請稍後再試");
    },
    async startEmailLogin(input, meta) {
      const email = normEmail(input.email);
      const ipKey = `ip:${meta.ip}`;
      const emailKey = `e:${email}|${meta.ip}`;
      throttle(ipKey);
      throttle(emailKey);
      fail(ipKey, 10);
      fail(emailKey, 5);
      if (email !== LOGIN_EMAIL) {
        store.audit({ operator: "-", action: "auth.email_start", ok: false, ip: meta.ip });
        throw bad("invalid_email", "此電郵無法登入營運台");
      }
      const op = loginOwner();
      if (!op) {
        store.audit({ operator: LOGIN_OWNER, action: "auth.email_start", ok: false, ip: meta.ip });
        throw new HttpError(503, "email_login_unavailable", "電郵登入暫時無法使用");
      }
      const now = Date.now();
      const recent = db.prepare("SELECT created_at FROM email_challenges WHERE email = ? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1").get(email);
      if (recent && now - recent.created_at < EMAIL_CODE_COOLDOWN_MS) {
        throw new HttpError(429, "too_many_attempts", "驗證碼已寄出，請稍候再試", { retryAfterSec: Math.ceil((EMAIL_CODE_COOLDOWN_MS - (now - recent.created_at)) / 1000) });
      }
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      const id = sha(randomBytes(32).toString("hex"));
      db.prepare("INSERT INTO email_challenges(id, email, operator_id, code_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)").run(
        id, email, op.id, sha(code), now, now + EMAIL_CODE_TTL_MS,
      );
      try {
        await auth.sendLoginMail(email, code);
      } catch (e) {
        db.prepare("UPDATE email_challenges SET used_at = ? WHERE id = ?").run(Date.now(), id);
        store.audit({ operator: op.username, action: "auth.email_start", ok: false, ip: meta.ip });
        throw e;
      }
      db.prepare("UPDATE email_challenges SET used_at = ? WHERE email = ? AND used_at IS NULL AND id != ?").run(Date.now(), email, id);
      refund(ipKey, 10);
      store.audit({ operator: op.username, action: "auth.email_start", ip: meta.ip });
      return { ok: true, cooldownSec: Math.round(EMAIL_CODE_COOLDOWN_MS / 1000) };
    },
    async verifyEmailLogin(input, meta) {
      const email = normEmail(input.email);
      const code = String(input.code || "").replace(/\s/g, "");
      const ipKey = `ip:${meta.ip}`;
      const emailKey = `v:${email}|${meta.ip}`;
      throttle(ipKey);
      throttle(emailKey);
      fail(ipKey, 10);
      fail(emailKey, 8);
      if (email !== LOGIN_EMAIL || !/^\d{6}$/.test(code)) {
        store.audit({ operator: "-", action: "auth.email_verify", ok: false, ip: meta.ip });
        throw new HttpError(401, "invalid_code", "驗證碼不正確或已失效");
      }
      const op = loginOwner();
      const now = Date.now();
      const open = db.prepare("SELECT * FROM email_challenges WHERE email = ? AND used_at IS NULL AND verified_at IS NULL ORDER BY created_at DESC").all(email);
      const row = open.find((item) => item.operator_id === op?.id && item.expires_at >= now && item.attempts < 5 && safeEqual(item.code_hash, sha(code)));
      if (!op || !row) {
        if (open[0]) db.prepare("UPDATE email_challenges SET attempts = attempts + 1 WHERE id = ?").run(open[0].id);
        store.audit({ operator: op?.username || "-", action: "auth.email_verify", ok: false, ip: meta.ip });
        throw new HttpError(401, "invalid_code", "驗證碼不正確或已失效");
      }
      const setup = randomBytes(32).toString("base64url");
      db.prepare("UPDATE email_challenges SET verified_at = ?, setup_hash = ?, expires_at = ?, code_hash = ? WHERE id = ?").run(
        now, sha(setup), now + EMAIL_SETUP_TTL_MS, sha(randomBytes(16).toString("hex")), row.id,
      );
      refund(ipKey, 10);
      clear(emailKey);
      store.audit({ operator: op.username, action: "auth.email_verify", ip: meta.ip });
      return { setup, username: op.username, totpRequired: Boolean(op.totp_secret) && !needsEmailEnroll(op), totpEnroll: needsEmailEnroll(op) };
    },
    emailSetup(token) {
      if (!token || token.length > 100) return null;
      const row = db.prepare("SELECT * FROM email_challenges WHERE setup_hash = ? AND verified_at IS NOT NULL AND used_at IS NULL").get(sha(token));
      if (!row || row.expires_at < Date.now()) return null;
      const op = byId(row.operator_id);
      if (!op || op.disabled || op.username.toLowerCase() !== LOGIN_OWNER) return null;
      return { challengeId: row.id, operator: op, passwordSet: Boolean(row.password_set), expiresAt: row.expires_at };
    },
    async setPasswordFromEmail(token, password, meta) {
      const pending = auth.emailSetup(token);
      if (!pending) throw new HttpError(401, "email_setup_required", "請先完成電郵驗證");
      const current = byId(pending.operator.id);
      if (pending.passwordSet) {
        if (!needsEmailEnroll(current)) throw new HttpError(401, "email_setup_required", "請先完成電郵驗證");
        if (!(await verifyPassword(String(password || "").slice(0, 256), current.password_hash))) {
          throw new HttpError(401, "password_mismatch", "請使用剛才儲存的新密碼繼續設定驗證器");
        }
        return {
          username: current.username, totpRequired: false, totpEnroll: true, setup: token,
          cookieMaxAge: Math.max(1, Math.ceil((pending.expiresAt - Date.now()) / 1000)),
        };
      }
      const next = checkPasswordPolicy(password);
      db.prepare("UPDATE operators SET password_hash = ? WHERE id = ?").run(await hashPassword(next), pending.operator.id);
      auth.revokeAll(pending.operator.id);
      store.audit({ operator: pending.operator.username, action: "auth.email_password", ip: meta.ip });
      const op = byId(pending.operator.id);
      if (needsEmailEnroll(op)) {
        db.prepare("UPDATE email_challenges SET password_set = 1, expires_at = ? WHERE id = ?").run(Date.now() + EMAIL_SETUP_TTL_MS, pending.challengeId);
        return { username: op.username, totpRequired: false, totpEnroll: true, setup: token, cookieMaxAge: Math.round(EMAIL_SETUP_TTL_MS / 1000) };
      }
      db.prepare("UPDATE email_challenges SET used_at = ?, password_set = 1 WHERE id = ?").run(Date.now(), pending.challengeId);
      return { username: op.username, totpRequired: Boolean(op.totp_secret), totpEnroll: false };
    },
    beginEmailTotp(token, meta) {
      const pending = auth.emailSetup(token);
      if (!pending || !pending.passwordSet) throw new HttpError(401, "email_setup_required", "請先完成電郵驗證");
      const op = pending.operator;
      if (!needsEmailEnroll(op)) throw bad("totp_already_bound", "此帳號已綁定驗證器");
      const ipKey = `ip:${meta.ip}`;
      throttle(ipKey);
      fail(ipKey, 10);
      const secret = b32encode(randomBytes(20));
      db.prepare("UPDATE operators SET totp_pending = ? WHERE id = ?").run(seal(secret), op.id);
      refund(ipKey, 10);
      store.audit({ operator: op.username, action: "auth.email_totp_begin", ip: meta.ip });
      const label = encodeURIComponent(`CacheDeep Ops:${op.username}`);
      return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=CacheDeep%20Ops` };
    },
    enableEmailTotp(token, code, meta) {
      const pending = auth.emailSetup(token);
      if (!pending || !pending.passwordSet) throw new HttpError(401, "email_setup_required", "請先完成電郵驗證");
      const op = byId(pending.operator.id);
      if (!needsEmailEnroll(op)) throw bad("totp_already_bound", "此帳號已綁定驗證器");
      const ipKey = `ip:${meta.ip}`;
      const userKey = `et:${op.id}|${meta.ip}`;
      throttle(ipKey);
      throttle(userKey);
      fail(ipKey, 10);
      fail(userKey, 5);
      const step = op?.totp_pending ? matchTotp(open(op.totp_pending), code) : 0;
      if (!step) {
        store.audit({ operator: op.username, action: "auth.email_totp_enable", ok: false, ip: meta.ip });
        throw bad("invalid_totp", "驗證碼不正確");
      }
      db.prepare("UPDATE operators SET totp_secret = totp_pending, totp_pending = NULL, totp_last_step = ?, totp_bound = 1 WHERE id = ?").run(step, op.id);
      db.prepare("UPDATE email_challenges SET used_at = ? WHERE id = ?").run(Date.now(), pending.challengeId);
      refund(ipKey, 10);
      clear(userKey);
      store.audit({ operator: op.username, action: "auth.totp_enable", ip: meta.ip });
      return auth.openSession(op.id, meta);
    },
    openSession(opId, meta) {
      const token = randomBytes(32).toString("base64url");
      const csrf = randomBytes(24).toString("base64url");
      const now = Date.now();
      db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now);
      db.prepare("INSERT INTO sessions(id, operator_id, csrf, ip, user_agent, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
        sha(token), opId, csrf, meta.ip, str(meta.userAgent, 200), now, now, now + cfg.sessionHours * 3600000,
      );
      db.prepare("UPDATE operators SET last_login_at = ? WHERE id = ?").run(now, opId);
      store.audit({ operator: byId(opId).username, action: "auth.login", ip: meta.ip });
      return { token, csrf, operator: publicOperator(byId(opId)) };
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
      db.prepare("UPDATE operators SET totp_secret = totp_pending, totp_pending = NULL, totp_last_step = ?, totp_bound = 1 WHERE id = ?").run(step, opId);
    },
    async disableTotp(opId, password, currentCode) {
      const op = await auth.confirmPassword(opId, password);
      if (cfg.requireTotp && roleAtLeast(op.role, "operator")) throw bad("totp_mandatory", "此權限必須保留兩步驗證");
      if (op.totp_secret) useTotp(op, currentCode);
      db.prepare("UPDATE operators SET totp_secret = NULL, totp_pending = NULL, totp_bound = 0 WHERE id = ?").run(opId);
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
    emailSetupCookie(token, maxAgeSec) {
      return [
        `${EMAIL_SETUP_COOKIE}=${token}`,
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
