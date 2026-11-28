/**
 * Self-hosted slide / puzzle captcha (CN path).
 * Challenge returns background + piece images + opaque HMAC token only.
 * Target (gap) is AES-GCM sealed inside the token — never plaintext in the response.
 */
import crypto from "node:crypto";

const DEFAULT_TTL_MS = 60e3; // checklist: 60s
const TICKET_TTL_MS = 10 * 60e3;
const TOLERANCE = 3; // percent points
const BOARD_W = 280;
const BOARD_H = 140;
const PIECE = 42;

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

function secret() {
  return (
    process.env.CD_SLIDE_CAPTCHA_SECRET ||
    process.env.CD_PAY_SESSION_SECRET ||
    process.env.CD_SITE_ADMIN_TOKEN ||
    "dev-slide-captcha-not-for-prod"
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
  const raw = String(token || "");
  const i = raw.lastIndexOf(".");
  if (i < 1) return null;
  const body = raw.slice(0, i);
  const sig = raw.slice(i + 1);
  const expect = b64url(crypto.createHmac("sha256", secret()).update(body).digest());
  const a = Buffer.from(sig);
  const b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    return JSON.parse(fromB64url(body).toString("utf8"));
  } catch {
    return null;
  }
}

/** Seal target so JWT/HMAC body is not readable as plaintext gap. */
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

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/**
 * Build SVG background (with hole) + piece. Gap position is only in the pixels.
 */
function buildPuzzleImages(targetPct) {
  const gapX = Math.round((targetPct / 100) * (BOARD_W - PIECE));
  const gapY = Math.round((BOARD_H - PIECE) / 2);
  const seed = crypto.randomBytes(3).toString("hex");
  const c1 = `#${seed.slice(0, 2)}6f5c`;
  const c2 = `#ed${seed.slice(2, 4)}45`;
  const c3 = `#f3${seed.slice(4, 6)}a6`;

  const pattern = `
    <defs>
      <linearGradient id="g${seed}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${esc(c3)}"/>
        <stop offset="45%" stop-color="${esc(c1)}"/>
        <stop offset="100%" stop-color="${esc(c2)}"/>
      </linearGradient>
      <pattern id="p${seed}" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(-12)">
        <rect width="14" height="14" fill="url(#g${seed})"/>
        <rect x="0" y="0" width="1" height="14" fill="rgba(0,0,0,0.08)"/>
      </pattern>
      <mask id="m${seed}">
        <rect width="${BOARD_W}" height="${BOARD_H}" fill="white"/>
        <rect x="${gapX}" y="${gapY}" width="${PIECE}" height="${PIECE}" rx="10" fill="black"/>
      </mask>
    </defs>`;

  const bgSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${BOARD_W}" height="${BOARD_H}" viewBox="0 0 ${BOARD_W} ${BOARD_H}">
  ${pattern}
  <rect width="${BOARD_W}" height="${BOARD_H}" fill="url(#p${seed})" mask="url(#m${seed})"/>
  <rect x="${gapX}" y="${gapY}" width="${PIECE}" height="${PIECE}" rx="10" fill="rgba(0,0,0,0.32)" stroke="rgba(0,0,0,0.4)" stroke-width="1.5"/>
</svg>`;

  const pieceSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${PIECE}" height="${PIECE}" viewBox="0 0 ${PIECE} ${PIECE}">
  <defs>
    <linearGradient id="pg${seed}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${esc(c3)}"/>
      <stop offset="45%" stop-color="${esc(c1)}"/>
      <stop offset="100%" stop-color="${esc(c2)}"/>
    </linearGradient>
    <pattern id="pp${seed}" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(-12) translate(${-gapX} ${-gapY})">
      <rect width="14" height="14" fill="url(#pg${seed})"/>
      <rect x="0" y="0" width="1" height="14" fill="rgba(0,0,0,0.08)"/>
    </pattern>
  </defs>
  <rect x="0.75" y="0.75" width="${PIECE - 1.5}" height="${PIECE - 1.5}" rx="10" fill="url(#pp${seed})" stroke="#111" stroke-width="1.5"/>
</svg>`;

  return {
    bg: `data:image/svg+xml;base64,${Buffer.from(bgSvg).toString("base64")}`,
    piece: `data:image/svg+xml;base64,${Buffer.from(pieceSvg).toString("base64")}`,
    pieceSize: PIECE,
    boardWidth: BOARD_W,
    boardHeight: BOARD_H,
    pieceY: gapY,
  };
}

/**
 * Create a slide challenge.
 * Public fields: images + opaque token. Never gap / target / seal plaintext.
 */
export function createSlideChallenge({ ip = "" } = {}) {
  const target = 20 + Math.floor(Math.random() * 60); // 20–79 %
  const now = Date.now();
  const challengeId = `slc_${crypto.randomBytes(8).toString("hex")}`;
  const images = buildPuzzleImages(target);
  const token = sign({
    t: "challenge",
    id: challengeId,
    // sealed target only — clients must not read answer from token body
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
      boardWidth: images.boardWidth,
      boardHeight: images.boardHeight,
      pieceSize: images.pieceSize,
      pieceY: images.pieceY,
      knobSize: 44,
      label_zh: "向右拖動滑塊完成驗證",
      label_en: "Slide to verify",
    },
  };
}

/**
 * Verify slide offset against sealed challenge token; mint short-lived captcha ticket.
 * Rejects clients that send a plaintext `gap` (old exploit path).
 * @param {{ token: string, offset: number, ip?: string, gap?: unknown }} opts
 */
export function verifySlideAndMintTicket(opts) {
  // Explicit reject: known-gap / answer-offset clients must not short-circuit.
  if (opts.gap !== undefined && opts.gap !== null) {
    slideStats.verifyFail += 1;
    slideStats.lastFailAt = Date.now();
    return { ok: false, error: "gap_not_accepted" };
  }
  const payload = verifySigned(opts.token);
  if (!payload || payload.t !== "challenge") {
    slideStats.verifyFail += 1;
    slideStats.lastFailAt = Date.now();
    return { ok: false, error: "invalid_challenge" };
  }
  if (Date.now() > Number(payload.exp || 0)) {
    slideStats.verifyFail += 1;
    slideStats.lastFailAt = Date.now();
    return { ok: false, error: "challenge_expired" };
  }
  if (isConsumed(payload.id)) {
    slideStats.verifyFail += 1;
    slideStats.lastFailAt = Date.now();
    return { ok: false, error: "challenge_reused" };
  }
  // Legacy tokens that still carry plaintext `target` are rejected (force re-challenge).
  if (payload.target !== undefined) {
    slideStats.verifyFail += 1;
    slideStats.lastFailAt = Date.now();
    return { ok: false, error: "legacy_challenge" };
  }
  const offset = Number(opts.offset);
  if (!Number.isFinite(offset)) {
    slideStats.verifyFail += 1;
    slideStats.lastFailAt = Date.now();
    return { ok: false, error: "invalid_offset" };
  }
  const target = unsealTarget(payload.seal);
  if (target == null) {
    slideStats.verifyFail += 1;
    slideStats.lastFailAt = Date.now();
    return { ok: false, error: "invalid_challenge" };
  }
  if (Math.abs(offset - target) > TOLERANCE) {
    slideStats.verifyFail += 1;
    slideStats.lastFailAt = Date.now();
    return { ok: false, error: "slide_mismatch" };
  }
  // Burn challenge before minting ticket (API-164 one-time).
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
