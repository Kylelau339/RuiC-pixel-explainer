/**
 * Self-hosted slide / puzzle captcha (CN path).
 * Challenge returns PNG bg + piece + opaque HMAC token only (no plaintext gap).
 * Target is AES-GCM sealed inside the token. Failed verifies burn the challenge.
 */
import crypto from "node:crypto";
import zlib from "node:zlib";

const DEFAULT_TTL_MS = 60e3; // checklist: 60s
const TICKET_TTL_MS = 10 * 60e3;
const TOLERANCE = 3; // percent points
const BOARD_W = 280;
const BOARD_H = 140;
const PIECE = 42;
const DEV_FALLBACK = "dev-slide-captcha-not-for-prod";

/** One-time challenge + ticket ids (in-memory). */
const consumedIds = new Map();

/** Simple pass/fail counters for ops (abnormal → prefer Turnstile). */
const slideStats = {
  challenges: 0,
  verifyOk: 0,
  verifyFail: 0,
  lastFailAt: 0,
};

export function getSlideCaptchaStats() {
  const total = slideStats.verifyOk + slideStats.verifyFail;
  return {
    ...slideStats,
    passRate: total ? slideStats.verifyOk / total : null,
  };
}

function pruneConsumed(now) {
  if (consumedIds.size <= 8000) return;
  for (const [id, exp] of consumedIds) {
    if (exp <= now) consumedIds.delete(id);
  }
}

function markConsumed(id, exp) {
  const now = Date.now();
  pruneConsumed(now);
  consumedIds.set(String(id), Number(exp) || now + TICKET_TTL_MS);
}

function isConsumed(id) {
  const key = String(id || "");
  if (!key) return true;
  const exp = consumedIds.get(key);
  if (!exp) return false;
  if (exp <= Date.now()) {
    consumedIds.delete(key);
    return false;
  }
  return true;
}

function secretConfigured() {
  return Boolean(
    process.env.CD_SLIDE_CAPTCHA_SECRET ||
      process.env.CD_PAY_SESSION_SECRET ||
      process.env.CD_SITE_ADMIN_TOKEN
  );
}

function secret() {
  // Never fall back to the public in-source default for signing in live paths.
  if (!secretConfigured()) {
    throw new Error("slide_secret_unconfigured");
  }
  return (
    process.env.CD_SLIDE_CAPTCHA_SECRET ||
    process.env.CD_PAY_SESSION_SECRET ||
    process.env.CD_SITE_ADMIN_TOKEN
  );
}

function aesKey() {
  return crypto.createHash("sha256").update(`slide-aes:${secret()}`).digest();
}

function b64url(buf) {
  return Buffer.from(buf)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromB64url(s) {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + pad;
  return Buffer.from(b64, "base64");
}

function sign(payloadObj) {
  const body = b64url(JSON.stringify(payloadObj));
  const sig = crypto.createHmac("sha256", secret()).update(body).digest();
  return `${body}.${b64url(sig)}`;
}

function verifySigned(token) {
  try {
    const raw = String(token || "");
    const i = raw.lastIndexOf(".");
    if (i < 1) return null;
    const body = raw.slice(0, i);
    const sig = raw.slice(i + 1);
    const expect = b64url(crypto.createHmac("sha256", secret()).update(body).digest());
    const a = Buffer.from(sig);
    const b = Buffer.from(expect);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    return JSON.parse(fromB64url(body).toString("utf8"));
  } catch {
    return null;
  }
}

/** Seal target so HMAC body is not readable as plaintext gap. */
function sealTarget(target) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", aesKey(), iv);
  const enc = Buffer.concat([cipher.update(String(target), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return b64url(Buffer.concat([iv, tag, enc]));
}

function unsealTarget(sealed) {
  try {
    const buf = fromB64url(String(sealed || ""));
    if (buf.length < 12 + 16 + 1) return null;
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const data = buf.subarray(28);
    const decipher = crypto.createDecipheriv("aes-256-gcm", aesKey(), iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    const n = Number(plain);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : c >>> 1;
  }
  return ~c >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** Encode RGB(+A) pixels to PNG so gap geometry is not plaintext SVG attrs. */
function encodePngRGBA(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function roundRectMask(px, py, size, r, cb) {
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const ix = x < r ? r - x : x >= size - r ? x - (size - r - 1) : 0;
      const iy = y < r ? r - y : y >= size - r ? y - (size - r - 1) : 0;
      const inCorner =
        (x < r || x >= size - r) && (y < r || y >= size - r)
          ? ix * ix + iy * iy <= r * r
          : true;
      if (inCorner) cb(px + x, py + y, x, y);
    }
  }
}

/**
 * Clamp channel to 0–255.
 * @param {number} n
 */
function clamp8(n) {
  return n < 0 ? 0 : n > 255 ? 255 : n | 0;
}

/**
 * Rasterize a clean gradient + diagonal stripe scene (same visual language as
 * the pre-CV SVG captcha). Palette + stripe phase from CSPRNG — not a short
 * public f(x,y) that recovers gapX from the piece alone. No fine grain.
 * @param {Buffer} out RGBA board buffer
 * @param {Buffer} rnd CSPRNG bytes (need ≥ 16)
 */
function paintScene(out, rnd) {
  const c1 = [60 + (rnd[0] % 120), 90 + (rnd[1] % 110), 140 + (rnd[2] % 100)];
  const c2 = [40 + (rnd[3] % 100), 130 + (rnd[4] % 90), 110 + (rnd[5] % 100)];
  const c3 = [160 + (rnd[6] % 70), 100 + (rnd[7] % 90), 70 + (rnd[8] % 80)];
  const stripeW = 12 + (rnd[9] % 8);
  const stripePhase = rnd[10] % stripeW;
  const rot = 0.35 + (rnd[11] % 40) / 100; // diagonal slope

  // Soft hills (large ellipses) — landmark shapes for human fit.
  const hills = [];
  for (let h = 0; h < 4; h++) {
    const o = 12 + h * 4;
    hills.push({
      cx: 20 + ((rnd[o] / 255) * (BOARD_W - 40)),
      cy: 40 + ((rnd[o + 1] / 255) * (BOARD_H - 50)),
      rx: 35 + (rnd[o + 2] % 70),
      ry: 18 + (rnd[o + 3] % 40),
      shade: 0.55 + (rnd[(o + h) % rnd.length] % 40) / 100,
    });
  }

  for (let y = 0; y < BOARD_H; y++) {
    const vy = y / (BOARD_H - 1);
    for (let x = 0; x < BOARD_W; x++) {
      const vx = x / (BOARD_W - 1);
      // Diagonal two-stop blend, then lift toward c3 in the lower third.
      const t = Math.min(1, Math.max(0, (vx + vy) / 2));
      let r = c1[0] + (c2[0] - c1[0]) * t;
      let g = c1[1] + (c2[1] - c1[1]) * t;
      let b = c1[2] + (c2[2] - c1[2]) * t;
      const lift = Math.max(0, (vy - 0.55) / 0.45);
      r = r + (c3[0] - r) * lift * 0.55;
      g = g + (c3[1] - g) * lift * 0.55;
      b = b + (c3[2] - b) * lift * 0.55;

      for (const hill of hills) {
        const nx = (x - hill.cx) / hill.rx;
        const ny = (y - hill.cy) / hill.ry;
        const d = nx * nx + ny * ny;
        if (d >= 1) continue;
        const w = (1 - d) * (1 - d);
        r = r * (1 - w * 0.35) + r * hill.shade * w;
        g = g * (1 - w * 0.35) + g * hill.shade * w;
        b = b * (1 - w * 0.25) + b * (hill.shade + 0.08) * w;
      }

      // Soft diagonal stripe (8% darken) — classic puzzle texture, not static.
      const stripe = Math.floor(x * Math.cos(rot) + y * Math.sin(rot) + stripePhase);
      if (stripe % stripeW < 2) {
        r *= 0.92;
        g *= 0.92;
        b *= 0.92;
      }

      const i = (y * BOARD_W + x) * 4;
      out[i] = clamp8(r);
      out[i + 1] = clamp8(g);
      out[i + 2] = clamp8(b);
      out[i + 3] = 255;
    }
  }
}

/**
 * Build PNG background (with hole) + piece.
 * Board = clean gradient/stripe scene (readable). Single cut: piece =
 * undisturbed patch; hole darkened so humans see the notch. Template-match
 * residual is Phase-1 waived; burn-on-fail + IP rate remain the brakes.
 */
function buildPuzzleImages(targetPct) {
  const gapX = Math.round((targetPct / 100) * (BOARD_W - PIECE));
  const gapY = Math.round((BOARD_H - PIECE) / 2);
  const bg = Buffer.alloc(BOARD_W * BOARD_H * 4);
  const piece = Buffer.alloc(PIECE * PIECE * 4);
  paintScene(bg, crypto.randomBytes(48));

  const r = 10;
  // Cut piece first, then darken the hole (classic slide notch).
  roundRectMask(gapX, gapY, PIECE, r, (bx, by, lx, ly) => {
    const bi = (by * BOARD_W + bx) * 4;
    const pi = (ly * PIECE + lx) * 4;
    piece[pi] = bg[bi];
    piece[pi + 1] = bg[bi + 1];
    piece[pi + 2] = bg[bi + 2];
    piece[pi + 3] = 255;
    const edge =
      lx < 2 || ly < 2 || lx >= PIECE - 2 || ly >= PIECE - 2 ? 0.14 : 0.26;
    bg[bi] = clamp8(bg[bi] * edge);
    bg[bi + 1] = clamp8(bg[bi + 1] * edge);
    bg[bi + 2] = clamp8(bg[bi + 2] * edge);
  });

  // Light rim on the piece so it stays visible while sliding.
  roundRectMask(0, 0, PIECE, r, (_bx, _by, lx, ly) => {
    if (lx > 1 && ly > 1 && lx < PIECE - 2 && ly < PIECE - 2) return;
    const pi = (ly * PIECE + lx) * 4;
    piece[pi] = clamp8(piece[pi] * 0.55 + 50);
    piece[pi + 1] = clamp8(piece[pi + 1] * 0.55 + 50);
    piece[pi + 2] = clamp8(piece[pi + 2] * 0.55 + 50);
  });

  const bgPng = encodePngRGBA(BOARD_W, BOARD_H, bg);
  const piecePng = encodePngRGBA(PIECE, PIECE, piece);
  return {
    bg: `data:image/png;base64,${bgPng.toString("base64")}`,
    piece: `data:image/png;base64,${piecePng.toString("base64")}`,
  };
}

function fail(error) {
  slideStats.verifyFail += 1;
  slideStats.lastFailAt = Date.now();
  return { ok: false, error };
}

/**
 * Create a slide challenge.
 * Public fields: PNG images + opaque token. Never gap / target plaintext.
 */
export function createSlideChallenge({ ip = "" } = {}) {
  if (!secretConfigured()) {
    return {
      ok: false,
      error: "slide_secret_unconfigured",
      // Keep shape for callers that spread into HTTP body.
      challengeId: null,
      token: null,
    };
  }
  const target = 20 + Math.floor(Math.random() * 60); // 20–79 %
  const now = Date.now();
  const challengeId = `slc_${crypto.randomBytes(8).toString("hex")}`;
  const images = buildPuzzleImages(target);
  const token = sign({
    t: "challenge",
    id: challengeId,
    seal: sealTarget(target),
    ip: ip || "",
    exp: now + DEFAULT_TTL_MS,
  });
  slideStats.challenges += 1;
  return {
    challengeId,
    token,
    expiresAt: now + DEFAULT_TTL_MS,
    tolerance: TOLERANCE,
    bg: images.bg,
    piece: images.piece,
    puzzle: {
      kind: "slide",
      trackWidth: BOARD_W,
      knobSize: 44,
      label_zh: "向右拖動滑塊完成驗證",
      label_en: "Slide to verify",
    },
  };
}

/**
 * Verify slide offset against sealed challenge token; mint short-lived captcha ticket.
 * Rejects clients that send a plaintext `gap`. Burns challenge on mismatch (no guess sweeps).
 * @param {{ token: string, offset: number, ip?: string, gap?: unknown }} opts
 */
export function verifySlideAndMintTicket(opts) {
  if (!secretConfigured()) return fail("slide_secret_unconfigured");
  if (opts.gap !== undefined && opts.gap !== null) {
    return fail("gap_not_accepted");
  }
  const payload = verifySigned(opts.token);
  if (!payload || payload.t !== "challenge") {
    return fail("invalid_challenge");
  }
  if (Date.now() > Number(payload.exp || 0)) {
    return fail("challenge_expired");
  }
  if (isConsumed(payload.id)) {
    return fail("challenge_reused");
  }
  // Legacy tokens that still carry plaintext `target` are rejected.
  if (payload.target !== undefined) {
    markConsumed(payload.id, payload.exp);
    return fail("legacy_challenge");
  }
  const offset = Number(opts.offset);
  if (!Number.isFinite(offset)) {
    markConsumed(payload.id, payload.exp);
    return fail("invalid_offset");
  }
  const target = unsealTarget(payload.seal);
  if (target == null) {
    markConsumed(payload.id, payload.exp);
    return fail("invalid_challenge");
  }
  if (Math.abs(offset - target) > TOLERANCE) {
    // Burn on fail so ±3 / 20–79 cannot be swept within TTL.
    markConsumed(payload.id, payload.exp);
    return fail("slide_mismatch");
  }
  markConsumed(payload.id, payload.exp);
  const now = Date.now();
  const ticketId = `tkt_${crypto.randomBytes(8).toString("hex")}`;
  const ticket = sign({
    t: "ticket",
    id: ticketId,
    challengeId: payload.id,
    ip: opts.ip || payload.ip || "",
    exp: now + TICKET_TTL_MS,
  });
  slideStats.verifyOk += 1;
  return {
    ok: true,
    ticket,
    expiresAt: now + TICKET_TTL_MS,
    captchaProvider: "slide",
  };
}

/**
 * Accept either a slide ticket or (caller handles) Turnstile.
 * Tickets are one-time (API-164).
 * @param {string} ticket
 */
export function verifySlideTicket(ticket, { ip = "" } = {}) {
  if (!secretConfigured()) {
    return { ok: false, error: "slide_secret_unconfigured" };
  }
  const payload = verifySigned(ticket);
  if (!payload || payload.t !== "ticket") {
    return { ok: false, error: "invalid_slide_ticket" };
  }
  if (Date.now() > Number(payload.exp || 0)) {
    return { ok: false, error: "slide_ticket_expired" };
  }
  if (isConsumed(payload.id)) {
    return { ok: false, error: "slide_ticket_reused" };
  }
  markConsumed(payload.id, payload.exp);
  return { ok: true, mock: false, provider: "slide", id: payload.id, ip: payload.ip || ip };
}

// Silence unused-const lint for documented default (never used for signing).
void DEV_FALLBACK;
