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

function paintNoisyDarkPatch(bg, px, py, size, r, salt) {
  roundRectMask(px, py, size, r, (bx, by, lx, ly) => {
    if (bx < 0 || by < 0 || bx >= BOARD_W || by >= BOARD_H) return;
    const bi = (by * BOARD_W + bx) * 4;
    // Independent dark texture — not a constant scale of the underlying pixels
    // (defeats "scan for uniformly darkened 42×42 rectangle").
    const n = salt[(lx + ly * 3) % salt.length] ^ ((lx * 29 + ly * 47) & 255);
    const edge =
      lx < 2 || ly < 2 || lx >= size - 2 || ly >= size - 2 ? 18 : 0;
    bg[bi] = 18 + (n & 31) + edge;
    bg[bi + 1] = 14 + ((n >> 2) & 27) + edge;
    bg[bi + 2] = 22 + ((n >> 4) & 27) + edge;
    bg[bi + 3] = 255;
  });
}

/**
 * Build PNG background (with hole) + piece. Gap exists only as pixels, not markup.
 * Hole fill is noisy (not uniform darken) and decoy dark patches raise the bar for
 * naive "find darkened rectangle" solvers. Template-match residual is inherent to
 * slide captchas; burn-on-fail + IP rate + pass-rate → Turnstile remain the brakes.
 */
function buildPuzzleImages(targetPct) {
  const gapX = Math.round((targetPct / 100) * (BOARD_W - PIECE));
  const gapY =
    Math.round((BOARD_H - PIECE) / 2) + (crypto.randomBytes(1)[0] % 7) - 3;
  const seed = crypto.randomBytes(16);
  const bg = Buffer.alloc(BOARD_W * BOARD_H * 4);
  const piece = Buffer.alloc(PIECE * PIECE * 4);

  for (let y = 0; y < BOARD_H; y++) {
    for (let x = 0; x < BOARD_W; x++) {
      const i = (y * BOARD_W + x) * 4;
      const n = seed[(x + y) % seed.length] ^ ((x * 17 + y * 31) & 255);
      const t = (x / BOARD_W + y / BOARD_H) / 2;
      bg[i] = Math.min(255, 230 - Math.floor(t * 40) + (n & 15));
      bg[i + 1] = Math.min(255, 120 + Math.floor(t * 30) + ((n >> 2) & 15));
      bg[i + 2] = Math.min(255, 90 + Math.floor((1 - t) * 40) + ((n >> 4) & 15));
      bg[i + 3] = 255;
      if ((x + y) % 14 === 0) {
        bg[i] = Math.max(0, bg[i] - 18);
        bg[i + 1] = Math.max(0, bg[i + 1] - 18);
        bg[i + 2] = Math.max(0, bg[i + 2] - 18);
      }
      // Speckle so luminance histograms are less separable.
      if ((n & 63) === 0) {
        bg[i] = Math.max(0, bg[i] - 40);
        bg[i + 1] = Math.max(0, bg[i + 1] - 35);
        bg[i + 2] = Math.max(0, bg[i + 2] - 30);
      }
    }
  }

  const r = 10;
  // Cut piece from the undisturbed field first.
  roundRectMask(gapX, gapY, PIECE, r, (bx, by, lx, ly) => {
    const bi = (by * BOARD_W + bx) * 4;
    const pi = (ly * PIECE + lx) * 4;
    piece[pi] = bg[bi];
    piece[pi + 1] = bg[bi + 1];
    piece[pi + 2] = bg[bi + 2];
    piece[pi + 3] = 255;
  });

  // Decoy dark patches (same approx size) before/after the real hole.
  const decoySalt = crypto.randomBytes(16);
  for (let d = 0; d < 3; d++) {
    let dx = crypto.randomBytes(1)[0] % Math.max(1, BOARD_W - PIECE);
    let dy =
      Math.round((BOARD_H - PIECE) / 2) + (crypto.randomBytes(1)[0] % 9) - 4;
    // Keep decoys away from the true hole center so humans still see one fit.
    if (Math.abs(dx - gapX) < PIECE + 8) {
      dx = (gapX + PIECE * 2 + 12 + d * 17) % Math.max(1, BOARD_W - PIECE);
    }
    paintNoisyDarkPatch(bg, dx, dy, PIECE, r, decoySalt);
  }

  // Real hole: noisy dark fill (not constant ×0.28 of source).
  paintNoisyDarkPatch(bg, gapX, gapY, PIECE, r, crypto.randomBytes(16));

  // Light piece noise — humans still match; exact pixel template match degrades.
  for (let y = 0; y < PIECE; y++) {
    for (let x = 0; x < PIECE; x++) {
      const pi = (y * PIECE + x) * 4;
      if (!piece[pi + 3]) continue;
      const j = (x * 13 + y * 7) & 7;
      piece[pi] = Math.min(255, Math.max(0, piece[pi] + j - 3));
      piece[pi + 1] = Math.min(255, Math.max(0, piece[pi + 1] + ((j * 3) & 7) - 3));
      piece[pi + 2] = Math.min(255, Math.max(0, piece[pi + 2] + ((j * 5) & 7) - 3));
    }
  }

  const bgPng = encodePngRGBA(BOARD_W, BOARD_H, bg);
  const piecePng = encodePngRGBA(PIECE, PIECE, piece);
  return {
    bg: `data:image/png;base64,${bgPng.toString("base64")}`,
    piece: `data:image/png;base64,${piecePng.toString("base64")}`,
    // Dimensions come from the PNG itself — avoid advertising exact hole geometry.
    pieceY: Math.max(0, gapY),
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
      pieceY: images.pieceY,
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
