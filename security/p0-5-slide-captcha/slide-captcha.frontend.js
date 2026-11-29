/**
 * Self-hosted CN slide captcha UI (拼圖／滑塊).
 * Talks to /api/auth/slide/challenge + /verify — no third-party SDK.
 * Challenge images carry the notch; client never receives plaintext gap.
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

  function paint(pct) {
    offsetPct = Math.max(0, Math.min(100, pct));
    const px = (offsetPct / 100) * maxTravel();
    knob.style.transform = `translateX(${px}px)`;
    fill.style.width = `${px + knob.clientWidth / 2}px`;
    // Piece travel must use the PNG board width (280), not a wider CSS box —
    // otherwise visual hole-align sends the wrong percent (API-223).
    const boardW = bg.naturalWidth || 280;
    const pieceW = piece.naturalWidth || piece.clientWidth || 42;
    const maxPiece = Math.max(1, boardW - pieceW);
    piece.style.left = `${(offsetPct / 100) * maxPiece}px`;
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
      // Size/center from PNG — server does not advertise hole geometry.
      const applyGeom = () => {
        if (bg.naturalWidth && bg.naturalHeight) {
          board.style.width = `${bg.naturalWidth}px`;
          board.style.height = `${bg.naturalHeight}px`;
          bg.style.width = `${bg.naturalWidth}px`;
          bg.style.height = `${bg.naturalHeight}px`;
          const ph = piece.naturalHeight || 42;
          const pw = piece.naturalWidth || 42;
          piece.style.width = `${pw}px`;
          piece.style.height = `${ph}px`;
          piece.style.top = `${Math.max(0, Math.round((bg.naturalHeight - ph) / 2))}px`;
          paint(offsetPct);
        }
      };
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
    try {
      const out = await verifySlide({ token: challenge.token, offset: offsetPct });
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
