/** CacheDeep B — Deep stack mark (SVG + CSS motion states). */

export const MARK_VIEWBOX = "0 0 512 512";

/** Inline mark SVG — plates + hit dots, class hooks for intro/loop/outro. */
export function deepStackMarkSvg({ className = "cd-stack", title = "CacheDeep" } = {}) {
  return `<svg class="${className}" xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_VIEWBOX}" role="img" aria-label="${title}" focusable="false">
  <title>${title}</title>
  <g class="cd-stack_plates">
    <rect class="cd-stack_plate cd-stack_plate--top" x="88" y="78" width="336" height="108" rx="40" />
    <rect class="cd-stack_plate cd-stack_plate--mid" x="88" y="202" width="336" height="108" rx="40" />
    <rect class="cd-stack_plate cd-stack_plate--lime" x="88" y="326" width="336" height="108" rx="40" />
  </g>
  <g class="cd-stack_dots">
    <circle class="cd-stack_dot cd-stack_dot--a" cx="164" cy="380" r="20" />
    <circle class="cd-stack_dot cd-stack_dot--b" cx="224" cy="380" r="20" />
  </g>
</svg>`;
}

/** Compact wordmark: mark + CacheDeep text (Saans via CSS). */
export function deepStackWordmarkHtml({ className = "cd-brand", title = "CacheDeep" } = {}) {
  return `<span class="${className}" aria-label="${title}">
  ${deepStackMarkSvg({ className: "cd-stack cd-stack--nav", title })}
  <span class="cd-brand_text" aria-hidden="true">Cache<span class="cd-brand_accent">Deep</span></span>
</span>`;
}

/** Loader hero brand: large mark only (word sits under via CSS if needed). */
export function deepStackLoaderHtml({ title = "CacheDeep" } = {}) {
  return `<div class="cd-loader-brand" aria-hidden="true">
  ${deepStackMarkSvg({ className: "cd-stack cd-stack--loader", title })}
  <span class="cd-loader-brand_text">Cache<span class="cd-brand_accent">Deep</span></span>
</div>`;
}

/**
 * Drive mark motion phases.
 * @param {Element} root — element containing .cd-stack
 * @param {"intro"|"loop"|"outro"|"idle"} phase
 */
export function setStackPhase(root, phase) {
  if (!root) return;
  const stacks = root.matches?.(".cd-stack")
    ? [root]
    : [...root.querySelectorAll(".cd-stack")];
  stacks.forEach((el) => {
    el.classList.remove(
      "cd-stack--intro",
      "cd-stack--loop",
      "cd-stack--outro",
      "cd-stack--idle"
    );
    if (phase) el.classList.add(`cd-stack--${phase}`);
  });
}

/** Play intro → loop on loader mark. Returns cancel fn. */
export function playLoaderIntro(loaderBrand, { introMs = 900 } = {}) {
  if (!loaderBrand) return () => {};
  setStackPhase(loaderBrand, "intro");
  loaderBrand.classList.add("is-intro");
  loaderBrand.classList.remove("is-loop", "is-outro");
  const t = window.setTimeout(() => {
    setStackPhase(loaderBrand, "loop");
    loaderBrand.classList.remove("is-intro");
    loaderBrand.classList.add("is-loop");
  }, introMs);
  return () => clearTimeout(t);
}

/** Outro then hide — for loader→main handoff. */
export function playLoaderOutro(loaderBrand, { outroMs = 420 } = {}) {
  return new Promise((resolve) => {
    if (!loaderBrand) {
      resolve();
      return;
    }
    setStackPhase(loaderBrand, "outro");
    loaderBrand.classList.remove("is-intro", "is-loop");
    loaderBrand.classList.add("is-outro");
    window.setTimeout(resolve, outroMs);
  });
}
