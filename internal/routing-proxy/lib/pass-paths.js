/** Relay endpoints the gateway serves. Any other path is refused, so none can bypass pass admission. */

export const GEMINI_GENERATE = /^\/v1beta\/models\/[^:]+(?::|%3[aA])(?:generateContent|streamGenerateContent)$/;

export function isChatCompletions(pathname) {
  return pathname === "/v1/chat/completions";
}

export function isResponsesPath(pathname) {
  return pathname === "/v1/responses";
}

/** Every one takes an inflight slot and pass admission. */
export function isHeavyRelayPath(pathname) {
  return (
    isChatCompletions(pathname) ||
    isResponsesPath(pathname) ||
    pathname === "/v1/completions" ||
    pathname === "/v1/messages" ||
    GEMINI_GENERATE.test(pathname)
  );
}

export function isModelsList(pathname) {
  return (
    pathname === "/v1/models" ||
    pathname === "/v1beta/models" ||
    pathname === "/v1beta/openai/models"
  );
}
