/**
 * Admin OpenDesign screenshot → CacheDeep Flash vision autofill.
 * Uses CD_PROVIDERS_CHAT_KEY or falls back to CD_EXT_TRIAL_KEY (server-only).
 * Never logs key values or image payloads.
 */
import {
  FLASH_MULTIPLIER,
  ECO_MULTIPLIER,
  parseCountdownToIso,
  clampPct,
} from "./providers.js";

const MODEL = "deepseek-v4.1-flash";
const MAX_IMAGE_CHARS = 5_500_000; // ~4MB base64

const PARSE_PROMPT = `You read an OpenDesign (open-design.ai) Cloud billing / Coding Plan screenshot.
Extract fields as JSON only (no markdown). Schema:
{
  "plan": string|null,
  "codingRemainPct": number|null,
  "countdownText": string|null,
  "paygUsd": number|null,
  "resetCards": number|null,
  "periodEndsAtHint": string|null,
  "notes": string|null,
  "confidence": number
}
Rules:
- codingRemainPct is the Coding Plan remaining percent (0-100), e.g. 72 from "72%".
- countdownText is the relative reset countdown as shown, e.g. "6d 1h 12m" or Chinese「6天1小时」. Prefer the 7-day / weekly window, not a 5-hour session window.
- paygUsd is PAYG / top-up / wallet USD balance if shown.
- resetCards is 重置卡 count (integer).
- plan like "Go Plus" / "Plus" / "Pro" if visible.
- confidence 0-1.
If a field is unreadable, null. Output ONLY JSON.`;

export function providersChatKey() {
  return (
    process.env.CD_PROVIDERS_CHAT_KEY ||
    process.env.CD_OPS_CHAT_KEY ||
    process.env.CD_EXT_TRIAL_KEY ||
    ""
  );
}

export function hasProvidersChatKey() {
  return Boolean(providersChatKey());
}

function upstreamChatUrl() {
  const routing = String(process.env.CD_ROUTING_PROXY_URL || "").replace(
    /\/$/,
    ""
  );
  if (routing) return `${routing}/v1/chat/completions`;
  const base = (
    process.env.CD_NEWAPI_BASE ||
    process.env.NEW_API_BASE ||
    "http://127.0.0.1:3001"
  ).replace(/\/$/, "");
  return `${base}/v1/chat/completions`;
}

function stripDataUrl(raw) {
  const s = String(raw || "").trim();
  const m = /^data:([^;]+);base64,(.+)$/i.exec(s);
  if (m) return { mime: m[1], base64: m[2] };
  return { mime: null, base64: s.replace(/\s+/g, "") };
}

function extractJsonObject(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    /* fall through */
  }
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  if (fence) {
    try {
      return JSON.parse(fence[1].trim());
    } catch {
      /* fall through */
    }
  }
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(raw.slice(start, end + 1));
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Map model JSON → Admin account patch fields.
 * @param {object} parsed
 * @param {{ now?: number }} [opts]
 */
export function mapParsedScreenshot(parsed, opts = {}) {
  const now = opts.now || Date.now();
  const pct =
    parsed?.codingRemainPct != null
      ? clampPct(parsed.codingRemainPct)
      : null;
  const countdownText =
    parsed?.countdownText != null
      ? String(parsed.countdownText).trim().slice(0, 80)
      : null;
  const windowResetsAt = countdownText
    ? parseCountdownToIso(countdownText, now)
    : null;
  let paygUsd = null;
  if (parsed?.paygUsd != null && Number.isFinite(Number(parsed.paygUsd))) {
    paygUsd = Math.max(0, Number(parsed.paygUsd));
  }
  let resetCards = null;
  if (parsed?.resetCards != null && Number.isFinite(Number(parsed.resetCards))) {
    resetCards = Math.max(0, Math.floor(Number(parsed.resetCards)));
  }
  let plan = null;
  if (parsed?.plan) {
    plan = String(parsed.plan).trim().slice(0, 64);
  }
  const confidence = Number(parsed?.confidence);
  return {
    plan,
    codingRemainPct: pct,
    countdownText,
    windowResetsAt,
    paygUsd,
    resetCards,
    notes:
      parsed?.notes != null
        ? String(parsed.notes).slice(0, 500)
        : null,
    confidence: Number.isFinite(confidence) ? confidence : null,
    multipliers_note: `Flash ${FLASH_MULTIPLIER}× / Eco ${ECO_MULTIPLIER}× (drain separate)`,
  };
}

/**
 * @param {{ imageBase64: string, mimeType?: string, now?: number }} input
 */
export async function parseOdScreenshot(input) {
  const key = providersChatKey();
  if (!key) {
    return {
      ok: false,
      status: 503,
      error: "no_providers_chat_key",
      message:
        "Set CD_PROVIDERS_CHAT_KEY or CD_EXT_TRIAL_KEY on the sidecar for vision autofill.",
    };
  }

  const stripped = stripDataUrl(input?.imageBase64);
  const base64 = stripped.base64;
  if (!base64 || base64.length < 32) {
    return { ok: false, status: 400, error: "image_required" };
  }
  if (base64.length > MAX_IMAGE_CHARS) {
    return {
      ok: false,
      status: 413,
      error: "image_too_large",
      message: "Screenshot too large; resize in Admin before upload.",
    };
  }
  const mime =
    String(input?.mimeType || stripped.mime || "image/png").slice(0, 64) ||
    "image/png";
  if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(mime)) {
    return { ok: false, status: 400, error: "unsupported_mime" };
  }

  const dataUrl = `data:${mime};base64,${base64}`;
  const body = {
    model: MODEL,
    temperature: 0.1,
    max_tokens: 600,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: PARSE_PROMPT },
          { type: "image_url", image_url: { url: dataUrl } },
        ],
      },
    ],
  };

  let upstreamRes;
  try {
    upstreamRes = await fetch(upstreamChatUrl(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
        "X-CD-Force-Pool": "vision",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90000),
    });
  } catch (e) {
    return {
      ok: false,
      status: 502,
      error: "vision_upstream_failed",
      message: e?.message || String(e),
    };
  }

  let data = null;
  const text = await upstreamRes.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!upstreamRes.ok) {
    return {
      ok: false,
      status: upstreamRes.status >= 400 ? upstreamRes.status : 502,
      error: "vision_http_error",
      message:
        data?.error?.message ||
        data?.message ||
        `vision_${upstreamRes.status}`,
    };
  }

  const content =
    data?.choices?.[0]?.message?.content ||
    data?.choices?.[0]?.text ||
    "";
  const rawParsed = extractJsonObject(content);
  if (!rawParsed || typeof rawParsed !== "object") {
    return {
      ok: false,
      status: 422,
      error: "vision_parse_failed",
      message: "Model did not return usable JSON.",
      raw_preview: String(content).slice(0, 240),
    };
  }

  const fields = mapParsedScreenshot(rawParsed, { now: input?.now });
  const missing = [];
  if (fields.codingRemainPct == null) missing.push("codingRemainPct");
  if (!fields.windowResetsAt) missing.push("windowResetsAt");

  return {
    ok: true,
    model: MODEL,
    fields,
    missing,
    raw: rawParsed,
    usage: data?.usage || null,
  };
}
