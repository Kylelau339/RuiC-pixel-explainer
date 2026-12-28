/** Path matching for pass admission. Trailing slashes are aliases of the same route. */

export function normalizePathname(pathname) {
  const raw = String(pathname || "/");
  if (raw.length > 1 && raw.endsWith("/")) return raw.replace(/\/+$/, "") || "/";
  return raw || "/";
}

export function isChatCompletions(pathname) {
  const path = normalizePathname(pathname);
  return path === "/v1/chat/completions" || path === "/chat/completions";
}

export function isHeavyRelayPath(pathname) {
  const path = normalizePathname(pathname);
  return (
    isChatCompletions(path) ||
    path === "/v1/completions" ||
    path === "/completions" ||
    path === "/v1/responses" ||
    path === "/responses"
  );
}

export function isPassAdmitPath(pathname) {
  const path = normalizePathname(pathname);
  if (isHeavyRelayPath(path)) return true;
  return path === "/v1" || path.startsWith("/v1/") || path.startsWith("/v1beta/models/");
}

const RELAY_PREFIXES = ["/v1", "/v1beta", "/v1alpha", "/v2", "/mj", "/suno", "/pg", "/kling", "/jimeng", "/dashboard"];

/** Every New API relay route that can spend quota. */
export function isRelayPath(pathname) {
  let path = normalizePathname(pathname);
  try {
    path = decodeURIComponent(path);
  } catch {
    /* keep raw */
  }
  path = path.toLowerCase().replace(/\/{2,}/g, "/");
  if (isHeavyRelayPath(path)) return true;
  if (RELAY_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return true;
  // Midjourney mode prefixes such as /fast/mj/submit/imagine.
  return /^\/[^/]+\/mj(\/|$)/.test(path);
}

export function isResponsesPath(pathname) {
  const path = normalizePathname(pathname);
  return path === "/v1/responses" || path === "/responses";
}

/** Model named in a Gemini-style path such as /v1beta/models/x:generateContent. */
export function modelFromPath(pathname) {
  const m = /^\/v1beta\/models\/([^:/]+)/.exec(normalizePathname(pathname));
  if (!m) return undefined;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

export function isModelsList(pathname) {
  const path = normalizePathname(pathname);
  return path === "/v1/models" || path === "/models";
}
