/**
 * Client geo helpers — prefer Cloudflare CF-IPCountry (no Kyle API keys).
 * Mainland China = CN only (HK / MO / TW are not CN).
 *
 * API-217: never trust forgeable CF-Connecting-IP / XFF on direct origin hits.
 * Real client IP comes from Caddy `{client_ip}` → `X-CD-Client-IP` after
 * `trusted_proxies` (Cloudflare ranges only).
 */
import net from "node:net";
import { isCloudflareIp } from "./ext-trial-abuse.js";

function normalizeIp(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
  if (s.startsWith("::ffff:")) s = s.slice(7);
  // host:port for IPv4 only
  if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(s)) s = s.replace(/:\d+$/, "");
  return net.isIP(s) ? s : "";
}

function isLoopback(ip) {
  const s = String(ip || "");
  return s === "127.0.0.1" || s === "::1" || s.startsWith("127.");
}

/**
 * Authoritative client IP for rate limits / abuse keys.
 * @param {import("node:http").IncomingMessage} req
 * @returns {string}
 */
export function clientIp(req) {
  // 1) Caddy-injected trusted client IP (only set after trusted_proxies evaluation)
  const trusted = normalizeIp(req.headers["x-cd-client-ip"]);
  if (trusted) return trusted;

  // 2) Direct socket when Node is not behind loopback reverse_proxy
  const remote = normalizeIp(req.socket?.remoteAddress);
  if (remote && !isLoopback(remote)) return remote;

  // 3) Behind local proxy without trust header: IGNORE CF-Connecting-IP / XFF.
  // Forging those headers must not mint distinct rate-limit buckets.
  return remote || "unknown";
}

export function countryFromRequest(req) {
  // CF-IPCountry is only meaningful when Caddy's peer was a Cloudflare edge.
  if (isCloudflareIp(normalizeIp(req.headers["x-cd-remote-ip"]))) {
    const cf = String(req.headers["cf-ipcountry"] || "")
      .trim()
      .toUpperCase();
    if (cf && cf !== "XX" && cf !== "T1") return cf;
  }
  if (process.env.CD_GEO_TEST_HEADER === "1") {
    return String(req.headers["x-cd-country"] || "").trim().toUpperCase();
  }
  return "";
}

/** True only for Mainland China. */
export function isMainlandChina(country) {
  return String(country || "").toUpperCase() === "CN";
}

/**
 * Captcha mode for this request.
 * @returns {'slide'|'turnstile'}
 */
export function captchaModeForRequest(req) {
  return isMainlandChina(countryFromRequest(req)) ? "slide" : "turnstile";
}
