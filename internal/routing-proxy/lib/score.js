/**
 * ComplexityScore v1 — no paid classifier.
 * Fail-open: callers should catch and route to text_full.
 *
 * API-146: text complexity scores the **last user turn only** (strip
 * agent/system/history/tools boilerplate). Vision hard-rule still scans
 * the full payload (unchanged).
 */

import { routingConfig, DEFAULT_WEIGHTS } from "./config.js";
import { stripDebugPrefixFromText } from "./debug-prefix.js";

const COGNITIVE_RE =
  /分析|推理|規劃|规划|對比|对比|推導|推导|debug|refactor|architect|reason|analyze|compare|plan\b|optimize|diagnose|prove|derive/i;

const OUTPUT_DEMAND_RE =
  /寫長文|写长文|長報告|长报告|完整代碼|完整代码|detailed report|long essay|write a (long|full)|implement (a |the )?(full|complete)|max_tokens/i;

const TRIVIAL_RE =
  /^(hi|hello|hey|你好|嗨|哈囉|哈罗|謝謝|谢谢|ok|okay)[\s!.。！？?]*$/i;

const TRANSLATE_ONE_RE =
  /^(請)?(幫我)?(翻譯|翻译|translate)\s*[:：]?\s*[\w\u4e00-\u9fff]{1,12}\s*$/i;

const VISION_ASK_RE =
  /能看圖|能看图|可以看到圖|可以看到图|看圖片|看图片|see (this |the )?image|\bvision\b|看得到圖|看得到图|上傳圖|上传图|upload (an? )?image|can you (see|view|read) (images?|pictures?|photos?)/i;

/**
 * Long task: last user turn only, same chars/4 estimate as ComplexityScore.
 * The input signal saturates at 4000 tokens but contributes at most 33 points,
 * so a long plain last turn stays under T_simple. API-311 raises the long-task
 * cutoff from 2000 to 8000 estimated tokens (about 32000 characters) so ordinary
 * long turns stay on Eco. A clearly long last user turn still leaves Eco.
 */
export const LONG_TASK_LAST_USER_TOKENS = 8000;

/**
 * @param {unknown} content
 * @returns {string}
 */
export function flattenContent(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((p) => {
      if (typeof p === "string") return p;
      if (p?.type === "text" || p?.type === "input_text") return p.text || "";
      return "";
    })
    .join("\n");
}

/**
 * Flatten user content for scoring — strip API-232 `[cd-debug]` header so
 * timeslot / msg id never skew ComplexityScore / eco routing.
 * @param {unknown} content
 */
export function flattenContentForScore(content) {
  return stripDebugPrefixFromText(flattenContent(content));
}

/**
 * @param {Array<{ role?: string, content?: unknown }>|undefined} messages
 */
function partIsImage(part) {
  if (!part || typeof part !== "object") return false;
  const type = part.type;
  return type === "image_url" || type === "image" || type === "input_image" || Boolean(part.image_url);
}

export function hasImageParts(messages) {
  const list = Array.isArray(messages) ? messages : [];
  return list.some((m) => {
    if (!Array.isArray(m?.content)) return false;
    return m.content.some(partIsImage);
  });
}

/**
 * Chat `messages`, completions `prompt`, and Responses `input` all score
 * as messages. A Responses body has no `messages`, so scoring it as empty
 * would send every complex or long request to Eco.
 */
export function messagesForScore(payload = {}) {
  if (Array.isArray(payload.messages) && payload.messages.length) return payload.messages;
  if (payload.prompt != null) {
    const prompt = Array.isArray(payload.prompt) ? payload.prompt.map((part) => String(part ?? "")).join("\n") : String(payload.prompt);
    return [{ role: "user", content: prompt }];
  }
  return messagesFromResponsesInput(payload.input);
}

export function payloadForScore(payload = {}) {
  const messages = messagesForScore(payload);
  // Responses puts the system ask in `instructions`. Vision scans every message,
  // and last-user scoring ignores a system turn, matching a chat system message.
  const scored = payload.instructions == null || payload.instructions === ""
    ? messages
    : [{ role: "system", content: payload.instructions }, ...messages];
  const limit = Math.max(
    Number(payload.max_tokens) || 0,
    Number(payload.max_completion_tokens) || 0,
    Number(payload.max_output_tokens) || 0,
  );
  return { ...payload, messages: scored, max_tokens: limit || payload.max_tokens };
}

function messagesFromResponsesInput(input) {
  if (typeof input === "string") return [{ role: "user", content: input }];
  if (!Array.isArray(input)) return [];
  const messages = [];
  let loose = [];
  const flush = () => {
    if (!loose.length) return;
    messages.push({ role: "user", content: loose });
    loose = [];
  };
  for (const item of input) {
    if (typeof item === "string") {
      flush();
      messages.push({ role: "user", content: item });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    if (item.role || item.type === "message") {
      flush();
      messages.push({ role: item.role || "user", content: item.content ?? item.text ?? "" });
      continue;
    }
    if (item.type === "input_text" || item.type === "text" || item.type === "input_image" || item.type === "image" || item.type === "image_url") {
      loose.push(item);
    }
  }
  flush();
  return messages;
}

/**
 * Vision hard rule: images OR capability / upload ask.
 * Still full-payload (API-146 did not change vision).
 * @param {{ messages?: unknown[], model?: string }} payload
 */
export function detectVisionIntent(payload = {}) {
  if (hasImageParts(payload.messages)) {
    return { vision: true, reason: "image_parts" };
  }
  const list = Array.isArray(payload.messages) ? payload.messages : [];
  const text = list.map((m) => flattenContent(m?.content)).join("\n");
  if (VISION_ASK_RE.test(text)) {
    return { vision: true, reason: "vision_capability_ask" };
  }
  return { vision: false, reason: null };
}

export function estimateTokens(text) {
  return Math.ceil(String(text || "").length / 4);
}

/** Last-user estimated tokens. History and system text are not counted. */
export function lastUserTokenEstimate(payload = {}) {
  const last = lastUserMessage(payload.messages);
  return estimateTokens(flattenContentForScore(last?.content).trim());
}

function clamp01(x) {
  if (!Number.isFinite(x)) return 0;
  return Math.max(0, Math.min(1, x));
}

/**
 * Last user message for text scoring (API-146).
 * @param {Array<{ role?: string, content?: unknown }>|undefined} messages
 */
export function lastUserMessage(messages) {
  const list = Array.isArray(messages) ? messages : [];
  return [...list].reverse().find((m) => m?.role === "user") || null;
}

/**
 * Normalize raw signal magnitudes into 0..1 before applying weights.
 * Text signals (input / structure / cognitive / output keywords / trivial)
 * use the last user turn only. Tools + multi-turn history are stripped
 * (Cursor/agent always attach tools + long context).
 *
 * @param {{ messages?: unknown[], max_tokens?: number, tools?: unknown[] }} payload
 * @param {typeof DEFAULT_WEIGHTS} [weights]
 */
export function scoreParts(payload = {}, weights = routingConfig.weights) {
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  const lastUser = lastUserMessage(messages);
  // API-232: strip gateway debug prefix before scoring (cache-safe header).
  const lastUserText = flattenContentForScore(lastUser?.content).trim();
  // Score corpus = last user only (strip system / assistant / prior turns).
  const scoreText = lastUserText;

  const inputTok = estimateTokens(scoreText);
  // 0 at ~0 tokens, 1 at ~4k+
  const inputNorm = clamp01(inputTok / 4000);

  const maxTokens = Number(payload.max_tokens) || 0;
  const outputNorm = clamp01(
    Math.max(maxTokens / 2000, OUTPUT_DEMAND_RE.test(scoreText) ? 0.85 : 0)
  );

  const fenceCount = (scoreText.match(/```/g) || []).length / 2;
  const jsonLike =
    /[{[][\s\S]*[}\]]/.test(scoreText) && /"[^"]+"\s*:/.test(scoreText);
  const yamlLike =
    /^[\t ]*[\w-]+\s*:\s*\S+/m.test(scoreText) &&
    scoreText.split("\n").length > 5;
  const stackTrace =
    /at\s+\S+\s+\(.*:\d+:\d+\)|Traceback \(most recent call last\)/.test(
      scoreText
    );
  const structureNorm = clamp01(
    (fenceCount >= 1 ? 0.45 : 0) +
      (jsonLike ? 0.25 : 0) +
      (yamlLike ? 0.15 : 0) +
      (stackTrace ? 0.35 : 0) +
      Math.min(0.3, fenceCount * 0.1)
  );

  // API-146: do not inflate from prior assistant length / turn count.
  const turnNorm = 0;

  const cognitiveNorm = COGNITIVE_RE.test(scoreText) ? 1 : 0;

  // Trivial = last-user shape only (ignore history length).
  const short = lastUserText.length > 0 && lastUserText.length < 40;
  const trivialHit =
    TRIVIAL_RE.test(lastUserText) ||
    TRANSLATE_ONE_RE.test(lastUserText) ||
    (short &&
      !COGNITIVE_RE.test(lastUserText) &&
      fenceCount === 0);
  const trivialNorm = trivialHit ? 1 : 0;

  // API-146: tools[] is agent boilerplate — never force flash.
  const toolsNorm = 0;

  const w = { ...DEFAULT_WEIGHTS, ...weights };
  // Rescale over signals we still apply (exclude stripped multi_turn + tools).
  const positiveSum =
    Math.max(0, w.input_tokens) +
    Math.max(0, w.output_demand) +
    Math.max(0, w.structure) +
    Math.max(0, w.cognitive_verbs);

  const raw =
    inputNorm * w.input_tokens +
    outputNorm * w.output_demand +
    structureNorm * w.structure +
    turnNorm * w.multi_turn +
    cognitiveNorm * w.cognitive_verbs +
    toolsNorm * w.tools +
    trivialNorm * w.trivial;

  const scale = positiveSum > 0 ? 100 / positiveSum : 1;
  const score = Math.max(0, Math.min(100, Math.round(raw * scale)));

  return {
    score,
    parts: {
      input_tokens: inputNorm,
      output_demand: outputNorm,
      structure: structureNorm,
      multi_turn: turnNorm,
      cognitive_verbs: cognitiveNorm,
      trivial: trivialNorm,
      tools: toolsNorm,
    },
    meta: {
      input_tokens_est: inputTok,
      message_count: messages.length,
      trivial_hit: trivialHit,
      score_scope: "last_user",
      stripped: ["system", "assistant_history", "prior_user", "tools"],
    },
  };
}

/**
 * @param {{ messages?: unknown[], max_tokens?: number, tools?: unknown[] }} payload
 * @param {{ T_simple?: number, enable_heuristic?: boolean, weights?: object }} [opts]
 * @returns {{ pool: 'text_simple'|'text_full', score: number, parts: object, reason: string, fail_open?: boolean }}
 */
export function chooseTextPool(payload = {}, opts = {}) {
  const enable =
    opts.enable_heuristic ?? routingConfig.enable_heuristic;
  const T = opts.T_simple ?? routingConfig.T_simple;
  const weights = opts.weights ?? routingConfig.weights;

  if (!enable) {
    return {
      pool: "text_full",
      score: 100,
      parts: {},
      reason: "heuristic_disabled",
    };
  }

  try {
    const { score, parts, meta } = scoreParts(payload, weights);
    const pool = score < T ? "text_simple" : "text_full";
    return {
      pool,
      score,
      parts,
      meta,
      reason:
        pool === "text_simple"
          ? `score ${score} < T_simple ${T}`
          : `score ${score} >= T_simple ${T}`,
    };
  } catch (err) {
    return {
      pool: "text_full",
      score: 100,
      parts: {},
      reason: `scorer_error:${err?.message || "unknown"}`,
      fail_open: true,
    };
  }
}

/**
 * Full pool decision including vision hard rule.
 * Same-session downgrade is allowed for text pools (caller may ignore prior pool).
 */
export function decidePool(payload = {}, opts = {}) {
  const vision = detectVisionIntent(payload);
  if (vision.vision) {
    return {
      pool: "vision",
      score: null,
      parts: {},
      reason: vision.reason,
      vision: true,
      // Suggested assistant behavior for capability asks (no image yet)
      vision_reply_hint:
        vision.reason === "vision_capability_ask"
          ? "yes_plus_upload_invite"
          : null,
    };
  }
  const longTokens = lastUserTokenEstimate(payload);
  if (longTokens >= LONG_TASK_LAST_USER_TOKENS) {
    return {
      pool: "text_full",
      score: null,
      parts: {},
      reason: `long_last_user ${longTokens} >= ${LONG_TASK_LAST_USER_TOKENS}`,
      vision: false,
      vision_reply_hint: null,
      meta: { input_tokens_est: longTokens, score_scope: "last_user" },
    };
  }
  const text = chooseTextPool(payload, opts);
  return { ...text, vision: false, vision_reply_hint: null };
}
