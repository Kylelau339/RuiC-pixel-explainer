/**
 * Public vs New API vs OpenDesign model ids (API-266).
 *
 * Clients only ever see PUBLIC_MODEL. Routing-proxy still sends New API
 * ability names (flash / eco). Channel model_mapping rewrites those to the
 * OpenDesign upstream ids before the hop leaves New API.
 *
 * Live OpenDesign mapping sends both New API abilities to
 * deepseek-v4.1-flash-1214. Eco ids still 404 upstream, so client
 * responses must scrub flash-1214 and any id ending in -1214 back to
 * the public name.
 */

export const PUBLIC_MODEL = "deepseek-v4.1-flash";
export const NEWAPI_FLASH_MODEL = "deepseek-v4.1-flash";
export const NEWAPI_ECO_MODEL = "deepseek-v4.1-flash-eco";
export const OD_FLASH_1214 = "deepseek-v4.1-flash-1214";
export const OD_ECO_1214 = "deepseek-v4.1-flash-eco-1214";
export const OD_ECO_LEGACY = "deepseek-v4.1-flash-eco";

/** Longest first so eco-1214 is not partially rewritten as eco + leftover -1214. */
export const ALIAS_IDS_LONGEST_FIRST = [
  OD_ECO_1214,
  OD_FLASH_1214,
  NEWAPI_ECO_MODEL,
];

export function isEcoModelId(id) {
  const s = String(id || "");
  return s === NEWAPI_ECO_MODEL || s.includes("-eco");
}

/** Internal New API / OpenDesign ids that must never reach clients. */
export function isHiddenModelId(id) {
  const s = String(id || "").trim();
  if (!s || s === PUBLIC_MODEL) return false;
  if (isEcoModelId(s)) return true;
  if (s === OD_FLASH_1214 || s.startsWith(`${PUBLIC_MODEL}-`)) return true;
  if (s.endsWith("-1214")) return true;
  return false;
}

export function toPublicModelName(id) {
  const s = String(id || "").trim();
  if (!s) return PUBLIC_MODEL;
  if (isHiddenModelId(s)) return PUBLIC_MODEL;
  return s;
}

export function scrubAliasedModelText(text) {
  let out = String(text);
  for (const alias of ALIAS_IDS_LONGEST_FIRST) {
    out = out.split(alias).join(PUBLIC_MODEL);
  }
  out = out.replace(
    /"model"\s*:\s*"[^"]*(?:-eco|-1214)[^"]*"/g,
    `"model":"${PUBLIC_MODEL}"`
  );
  return out;
}
