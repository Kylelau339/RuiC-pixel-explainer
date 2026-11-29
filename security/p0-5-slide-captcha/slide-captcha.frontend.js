/**
 * Self-hosted CN slide captcha UI (拼圖／滑塊).
 * Talks to /api/auth/slide/challenge + /verify — no third-party SDK.
 * Challenge images carry the notch; client never receives plaintext gap.
 *
 * API-224: board/bg are locked to the PNG box (no letterbox strip). Verify
 * offset is taken from the piece’s visual rect vs the bg image, so CSS
 * shrink/zoom cannot desync visual align from the server percent.
 */

import { t } from "./i18n.js?v=api155-01";

export async function fetchSlideChallenge() {
  const res = await fetch("/api/auth/slide/challenge", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    credentials: "same-origin",
    body: "{}",
  });
  if (!res.ok) throw new Error(`slide_challenge_${res.status}`);
  return res.json();
}

export async function verifySlide({ token, offset }) {
  const res = await fetch("/api/auth/slide/verify", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    credentials: "same-origin",
    // Never send gap — server rejects plaintext gap answers (P0 #5).
    body: JSON.stringify({ token, offset }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    const err = new Error(data.error || `slide_verify_${res.status}`);
    err.body = data;
    throw err;
  }
  return data;
}

/**
 * Mount slide widget into el. Sets el.dataset.token to slide ticket when done.
 * @returns {Promise<void>}
 */
export async function mountSlideCaptcha(el) {
  if (!el) return;
  el.innerHTML = "";
  el.dataset.captchaMode = "slide";
  el.dataset.token = "";
  el.dataset.slideTicket = "";

  const wrap = document.createElement("div");
  wrap.className = "cd-slide";
  wrap.innerHTML = `
    <div class="cd-slide_board" data-board>
      <img class="cd-slide_bg" data-bg alt="" draggable="false" />
      <img class="cd-slide_piece" data-piece alt="" draggable="false" aria-hidden="true" />
    </div>
    <div class="cd-slide_track" data-track>
      <div class="cd-slide_fill" data-fill></div>
      <button type="button" class="cd-slide_knob" data-knob aria-label="${t("captcha.aria")}">☰</button>
      <span class="cd-slide_hint" data-hint>${t("captcha.hint")}</span>
    </div>
    <p class="cd-slide_status" data-status></p>
  `;
  el.appendChild(wrap);

  const status = wrap.querySelector("[data-status]");
  const board = wrap.querySelector("[data-board]");
  const bg = wrap.querySelector("[data-bg]");
  const piece = wrap.querySelector("[data-piece]");
  const track = wrap.querySelector("[data-track]");
  const fill = wrap.querySelector("[data-fill]");
  const knob = wrap.querySelector("[data-knob]");
  const hint = wrap.querySelector("[data-hint]");

  let challenge = null;
  let dragging = false;
  let startX = 0;
  let offsetPct = 0;

  const maxTravel = () => {
    const tw = track.clientWidth;
    const kw = knob.clientWidth;
    return Math.max(1, tw - kw);
  };

  /** Displayed puzzle width (scaled board) — must match bg image box. */
  const displayBoardW = () => bg.clientWidth || board.clientWidth || bg.naturalWidth || 280;
  const displayPieceW = () => piece.clientWidth || piece.naturalWidth || 42;

  /**
   * Offset % from where the piece actually sits on the bg image.
   * Prefer this at verify time over track-drag bookkeeping.
   */
  function visualOffsetPct() {
    const b = bg.getBoundingClientRect();
    const p = piece.getBoundingClientRect();
    const travel = Math.max(1, b.width - p.width);
    return Math.max(0, Math.min(100, ((p.left - b.left) / travel) * 100));
  }

  function paint(pct) {
    offsetPct = Math.max(0, Math.min(100, pct));
    const px = (offsetPct / 100) * maxTravel();
    knob.style.transform = `translateX(${px}px)`;
    fill.style.width = `${px + knob.clientWidth / 2}px`;
    const boardW = displayBoardW();
    const pieceW = displayPieceW();
    const maxPiece = Math.max(1, boardW - pieceW);
    piece.style.left = `${(offsetPct / 100) * maxPiece}px`;
  }

  function applyGeom() {
    if (!bg.naturalWidth || !bg.naturalHeight) return;
    const w = bg.naturalWidth;
    const h = bg.naturalHeight;
    // Lock the whole widget to the PNG box; max-width:100% may shrink on
    // narrow viewports, but bg is absolute-filled so no letterbox strip.
    wrap.style.width = `${w}px`;
    board.style.width = `${w}px`;
    board.style.height = `${h}px`;
    track.style.width = "100%";
    // Clear any prior inline bg sizing — CSS absolute inset fills the board.
    bg.style.width = "";
    bg.style.height = "";
    const ph = piece.naturalHeight || 42;
    const pw = piece.naturalWidth || 42;
    piece.style.width = `${pw}px`;
    piece.style.height = `${ph}px`;
    piece.style.top = `${Math.max(0, Math.round((h - ph) / 2))}px`;
    paint(offsetPct);
  }

  async function load() {
    status.textContent = t("captcha.loading");
    hint.hidden = false;
    wrap.classList.remove("is-ok");
    knob.disabled = false;
    try {
      challenge = await fetchSlideChallenge();
      if ("gap" in (challenge || {})) {
        // Defensive: never trust a server that still leaks gap.
        throw new Error("gap_leaked");
      }
      bg.src = challenge.bg || "";
      piece.src = challenge.piece || "";
      if (bg.complete && bg.naturalHeight) applyGeom();
      else bg.addEventListener("load", applyGeom, { once: true });
      if (piece.complete && piece.naturalHeight) applyGeom();
      else piece.addEventListener("load", applyGeom, { once: true });
      paint(0);
      status.textContent = "";
      el.dataset.challengeToken = challenge.token || "";
    } catch (e) {
      status.textContent = t("captcha.loadFail");
      challenge = null;
    }
  }

  async function complete() {
    if (!challenge?.token) return;
    status.textContent = t("captcha.verifying");
    // Visual rect → percent (survives CSS shrink / subpixel / zoom).
    const offset = visualOffsetPct();
    offsetPct = offset;
    try {
      const out = await verifySlide({ token: challenge.token, offset });
      el.dataset.token = out.ticket || "";
      el.dataset.slideTicket = out.ticket || "";
      wrap.classList.add("is-ok");
      hint.hidden = true;
      status.textContent = t("captcha.ok");
      knob.disabled = true;
    } catch {
      status.textContent = t("captcha.retry");
      wrap.classList.add("is-shake");
      setTimeout(() => wrap.classList.remove("is-shake"), 420);
      await load();
    }
  }

  function onDown(clientX) {
    if (knob.disabled) return;
    dragging = true;
    startX = clientX - (offsetPct / 100) * maxTravel();
    wrap.classList.add("is-dragging");
  }
  function onMove(clientX) {
    if (!dragging) return;
    const pct = ((clientX - startX) / maxTravel()) * 100;
    paint(pct);
  }
  async function onUp() {
    if (!dragging) return;
    dragging = false;
    wrap.classList.remove("is-dragging");
    // Always ask the server — no client-side gap check (answer not available).
    await complete();
  }

  knob.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    knob.setPointerCapture?.(e.pointerId);
    onDown(e.clientX);
  });
  knob.addEventListener("pointermove", (e) => onMove(e.clientX));
  knob.addEventListener("pointerup", () => onUp());
  knob.addEventListener("pointercancel", () => onUp());

  await load();
}

export function readSlideTicket(root) {
  const el = root?.querySelector?.("[data-captcha]") || root;
  return el?.dataset?.slideTicket || el?.dataset?.token || "";
}
