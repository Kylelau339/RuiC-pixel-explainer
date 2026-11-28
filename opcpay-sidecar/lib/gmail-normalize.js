/**
 * Register email uniqueness (API-113 + API-164).
 * At register only:
 * - Gmail/googlemail: strip dots + +tag; googlemail → gmail.com
 * - Other major providers: strip +tag only (no dot strip)
 * Does not ban existing users.
 */
import { listUsers, searchUsers } from "./newapi.js";

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

/** Providers that treat local-part +tag as the same mailbox (no dot-equivalence). */
const PLUS_ALIAS_DOMAINS = new Set([
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.com.tw",
  "yahoo.co.jp",
  "ymail.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "protonmail.com",
  "proton.me",
  "pm.me",
]);

/**
 * @param {string} email
 * @returns {boolean}
 */
export function isGmailFamilyEmail(email) {
  const raw = String(email || "")
    .trim()
    .toLowerCase();
  const at = raw.lastIndexOf("@");
  if (at < 0) return false;
  return GMAIL_DOMAINS.has(raw.slice(at + 1));
}

/**
 * @param {string} email
 * @returns {boolean}
 */
export function isPlusAliasDomainEmail(email) {
  const raw = String(email || "")
    .trim()
    .toLowerCase();
  const at = raw.lastIndexOf("@");
  if (at < 0) return false;
  const domain = raw.slice(at + 1);
  return GMAIL_DOMAINS.has(domain) || PLUS_ALIAS_DOMAINS.has(domain);
}

/**
 * Canonical form for duplicate detection.
 * Non-special → lowercase trim only.
 * Gmail family → lowercase, strip dots + +tag, domain → gmail.com.
 * Plus-alias providers → lowercase, strip +tag, keep domain + dots.
 *
 * @param {string} email
 * @returns {string}
 */
export function normalizeEmailCanonical(email) {
  const raw = String(email || "")
    .trim()
    .toLowerCase();
  const at = raw.lastIndexOf("@");
  if (at < 0) return raw;
  let local = raw.slice(0, at);
  const domain = raw.slice(at + 1);
  if (GMAIL_DOMAINS.has(domain)) {
    const plus = local.indexOf("+");
    if (plus >= 0) local = local.slice(0, plus);
    local = local.replace(/\./g, "");
    return `${local}@gmail.com`;
  }
  if (PLUS_ALIAS_DOMAINS.has(domain)) {
    const plus = local.indexOf("+");
    if (plus >= 0) local = local.slice(0, plus);
    return `${local}@${domain}`;
  }
  return raw;
}

/**
 * Collect candidate users that might share a canonical address.
 * Search by local-part + a full user scan (small tenant; New API keyword
 * search will not match dotted / +tag variants of the same mailbox).
 *
 * @param {string} email
 * @returns {Promise<object[]>}
 */
async function collectCanonicalCandidates(email) {
  const canonical = normalizeEmailCanonical(email);
  const local = canonical.split("@")[0] || "";
  /** @type {Map<number, object>} */
  const byId = new Map();

  const addPage = (page) => {
    for (const u of page?.items || []) {
      const id = Number(u?.id);
      if (id > 0) byId.set(id, u);
    }
  };

  const keywords = new Set(
    [local, canonical, String(email || "").trim().toLowerCase()].filter(Boolean)
  );
  let searchOk = 0;
  /** @type {Error | null} */
  let lastSearchErr = null;
  for (const kw of keywords) {
    try {
      addPage(await searchUsers({ keyword: kw, page: 1, pageSize: 100 }));
      searchOk += 1;
    } catch (e) {
      lastSearchErr = e instanceof Error ? e : new Error(String(e));
    }
  }

  // Full scan so existing dotted / +tag accounts are still detected.
  // Fail closed: if the list scan errors, do not pretend "no conflict"
  // (register would otherwise create duplicates + a second welcome grant).
  try {
    let page = 1;
    for (;;) {
      const result = await listUsers({ page, pageSize: 100 });
      addPage(result);
      const n = (result?.items || []).length;
      if (n < 100) break;
      page += 1;
      if (page > 50) break;
    }
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    err.message = `email_uniqueness_list_failed: ${err.message}`;
    throw err;
  }

  if (!searchOk && lastSearchErr && byId.size === 0) {
    // List succeeded but returned empty while every search failed —
    // still treat as check failure rather than a false "clear".
    const err = lastSearchErr;
    err.message = `email_uniqueness_search_failed: ${err.message}`;
    throw err;
  }

  return [...byId.values()];
}

/**
 * Find an existing New API user whose canonical email matches `email`.
 * Non-special domains → null (exact uniqueness stays with New API).
 *
 * @param {string} email
 * @returns {Promise<{ canonical: string, userId: number, email: string } | null>}
 */
export async function findGmailCanonicalConflict(email) {
  return findEmailCanonicalConflict(email);
}

/**
 * @param {string} email
 * @returns {Promise<{ canonical: string, userId: number, email: string } | null>}
 */
export async function findEmailCanonicalConflict(email) {
  if (!isPlusAliasDomainEmail(email)) return null;
  const canonical = normalizeEmailCanonical(email);
  if (!canonical.includes("@") || canonical.startsWith("@")) {
    return null;
  }
  const candidates = await collectCanonicalCandidates(email);
  for (const u of candidates) {
    const ue = String(u?.email || "").trim();
    if (!ue || !isPlusAliasDomainEmail(ue)) continue;
    if (normalizeEmailCanonical(ue) !== canonical) continue;
    return {
      canonical,
      userId: Number(u.id),
      email: ue,
    };
  }
  return null;
}
