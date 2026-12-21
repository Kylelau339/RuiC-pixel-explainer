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
  return path === "/v1" || path.startsWith("/v1/");
}

export function isModelsList(pathname) {
  const path = normalizePathname(pathname);
  return path === "/v1/models" || path === "/models";
}
