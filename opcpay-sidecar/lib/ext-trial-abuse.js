/**
 * Extension trial anti-abuse helpers (API-219 / checklist P0 #6).
 *
 * - Trust CF-Connecting-IP only when Caddy's TCP peer (X-CD-Remote-Host) is a
 *   Cloudflare edge address. Direct origin hits cannot mint distinct IP buckets
 *   by forging CF-Connecting-IP / XFF.
 * - Soft fingerprint is always server-derived (client soft_fp is display-only).
 */
import net from "node:net";
import { createHash, createHmac } from "node:crypto";

function deviceSalt() {
  return (
    process.env.CD_EXT_DEVICE_SALT ||
    process.env.CD_PAY_SESSION_SECRET ||
    "cachedeep-ext-dev-salt"
  );
}

/** Cloudflare published IPv4 ranges (https://www.cloudflare.com/ips-v4). */
const CF_V4_CIDRS = [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
];

/** Cloudflare published IPv6 ranges (https://www.cloudflare.com/ips-v6). */
const CF_V6_CIDRS = [
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32",
];

function normalizeIp(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
  if (s.startsWith("::ffff:")) s = s.slice(7);
  if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(s)) s = s.replace(/:\d+$/, "");
  return net.isIP(s) ? s : "";
}

function ipToBigInt(ip) {
  const ver = net.isIP(ip);
  if (ver === 4) {
    return ip.split(".").reduce((a, o) => (a << 8n) + BigInt(o), 0n);
  }
  if (ver === 6) {
    const parts = ip.split("::");
    let head = parts[0] ? parts[0].split(":") : [];
    let tail = parts[1] ? parts[1].split(":") : [];
    if (parts.length > 2) return null;
    const missing = 8 - head.length - tail.length;
    const full = [
      ...head,
      ...Array(Math.max(0, missing)).fill("0"),
      ...tail,
    ].slice(0, 8);
    return full.reduce((a, h) => (a << 16n) + BigInt(parseInt(h || "0", 16)), 0n);
  }
  return null;
}

function parseCidr(cidr) {
  const [base, bitsStr] = String(cidr).split("/");
  const ip = normalizeIp(base);
  const bits = Number(bitsStr);
  const ver = net.isIP(ip);
  if (!ver || !Number.isFinite(bits)) return null;
  const max = ver === 4 ? 32 : 128;
  if (bits < 0 || bits > max) return null;
  const n = ipToBigInt(ip);
  if (n == null) return null;
  const mask = bits === 0 ? 0n : (~0n << BigInt(max - bits)) & ((1n << BigInt(max)) - 1n);
  return { ver, bits, network: n & mask, mask };
}

const CF_PARSED = [...CF_V4_CIDRS, ...CF_V6_CIDRS]
  .map(parseCidr)
  .filter(Boolean);

export function isCloudflareIp(ipRaw) {
  const ip = normalizeIp(ipRaw);
  const ver = net.isIP(ip);
  if (!ver) return false;
  const n = ipToBigInt(ip);
  if (n == null) return false;
  for (const c of CF_PARSED) {
    if (c.ver !== ver) continue;
    if ((n & c.mask) === c.network) return true;
  }
  return false;
}

function isLoopbackOrPrivatePeer(ip) {
  const s = normalizeIp(ip);
  if (!s) return true;
  if (s === "127.0.0.1" || s === "::1" || s.startsWith("127.")) return true;
  // Docker bridge / RFC1918 when Caddy→sidecar on private network without header
  if (/^10\./.test(s) || /^192\.168\./.test(s) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(s)) {
    return true;
  }
  return false;
}

/**
 * Abuse IP for extension trial claim/chat caps.
 * @param {{ ip?: string, remote_host?: string, headers?: Record<string, string|string[]|undefined> }} input
 */
export function trialAbuseIp(input = {}) {
  const headers = input.headers || {};
  const hdr = (name) => {
    const v = headers[name] ?? headers[name.toLowerCase()];
    return Array.isArray(v) ? String(v[0] || "") : String(v || "");
  };

  // Prefer Caddy-injected trusted client IP (API-217 cd_upstream_client_ip).
  const trustedClient = normalizeIp(hdr("x-cd-client-ip"));
  if (trustedClient) return trustedClient;

  const remote =
    normalizeIp(input.remote_host) ||
    normalizeIp(hdr("x-cd-remote-host")) ||
    normalizeIp(hdr("x-cd-remote-ip"));
  const cfIp = normalizeIp(hdr("cf-connecting-ip"));
  const explicit = normalizeIp(input.ip);

  // Caddy peer is a Cloudflare edge → trust CF-Connecting-IP as real client.
  if (remote && isCloudflareIp(remote) && cfIp) {
    return cfIp;
  }

  // Direct-to-origin (or non-CF peer): ignore forgeable CF/XFF; use TCP peer.
  if (remote && !isLoopbackOrPrivatePeer(remote)) {
    return remote;
  }

  // Local/dev proof: allow explicit ip only when peer is loopback/private
  // (never honor forgeable headers as distinct buckets).
  if (explicit && isLoopbackOrPrivatePeer(remote || "127.0.0.1")) {
    return explicit;
  }

  return remote || explicit || "unknown";
}

/**
 * Server soft fingerprint for fp day-cap / fp_owners.
 *
 * Works with the existing claim wiring (device_id + ip + optional soft_fp) and
 * does not require server.js changes: bind identity to abuse IP + UA/AL plus a
 * digest of client soft_fp. Rotating device_id alone cannot mint a new grant
 * when soft_fp+IP match (fp_owners). Rotating soft_fp still burns IP day budget.
 */
export function trialServerSoftFp(input = {}) {
  const headers = input.headers || {};
  const hdr = (name) => {
    const v = headers[name] ?? headers[name.toLowerCase()];
    return Array.isArray(v) ? String(v[0] || "") : String(v || "");
  };
  const abuseIp = trialAbuseIp(input);
  const ua = String(input.user_agent || hdr("user-agent") || "")
    .slice(0, 240)
    .toLowerCase();
  const al = String(input.accept_language || hdr("accept-language") || "")
    .slice(0, 80)
    .toLowerCase();
  const secCh = String(hdr("sec-ch-ua") || "").slice(0, 120).toLowerCase();
  const clientFp = String(input.soft_fp || hdr("x-cd-soft-fp") || "")
    .slice(0, 128)
    .trim()
    .toLowerCase();
  const clientDigest = createHash("sha256")
    .update(`${deviceSalt()}|cfp:${clientFp}`, "utf8")
    .digest("hex")
    .slice(0, 16);
  const material = `${deviceSalt()}|ip:${abuseIp}|ua:${ua}|al:${al}|ch:${secCh}|c:${clientDigest}`;
  return `srv_${createHash("sha256").update(material, "utf8").digest("hex").slice(0, 40)}`;
}

/** Short-lived claim nonce bound to abuse IP + server fp + device display id. */
export function mintTrialClaimToken({
  abuseIp,
  serverFp,
  deviceHash,
  day,
}) {
  const exp = Date.now() + 30 * 24 * 3600 * 1000;
  const body = Buffer.from(
    JSON.stringify({
      ip: String(abuseIp || "").slice(0, 64),
      fp: String(serverFp || "").slice(0, 48),
      d: String(deviceHash || "").slice(0, 16),
      day: String(day || ""),
      exp,
    }),
    "utf8"
  ).toString("base64url");
  const sig = createHmac("sha256", deviceSalt())
    .update(body, "utf8")
    .digest("base64url");
  return `cdtr_${body}.${sig}`;
}
