/**
 * The console-only admin routes need a secret that the admin console writes
 * beside the routing runtime config. Requests relayed by the public proxy are refused.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash, timingSafeEqual } from "node:crypto";

export const isConsoleRoute = (pathname) => /^\/admin\/(console-ops|refunds|group-ratio|console-models|holidays|passes|checkin|stripe-config|email|tickets|community|changelog|analytics)(\/|$)/.test(pathname);

export function consoleAuthorized(headers) {
  if (headers["x-forwarded-for"] || headers.forwarded || headers.via || headers["cf-connecting-ip"] || headers["x-real-ip"]) return false;
  const file = process.env.CD_CONSOLE_TOKEN_PATH || path.join(process.env.CD_ROUTE_MIX_DIR || "/opt/cachedeep/data/route-mix", "runtime", "sidecar-token");
  let secret = "";
  try { secret = fs.readFileSync(file, "utf8").trim(); } catch { return false; }
  const given = String(headers["x-cd-console-token"] || "");
  if (secret.length < 32 || !given) return false;
  const h = (v) => createHash("sha256").update(v).digest();
  return timingSafeEqual(h(secret), h(given));
}
