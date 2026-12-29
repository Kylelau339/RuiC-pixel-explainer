/**
 * Original lightweight undulating wireframe terrain mesh for CacheDeep.
 * Uses a single WebGL context with graceful Canvas2D/static fallback.
 * Respects prefers-reduced-motion and dark/light theme polarity.
 */

function hexToRgb01(hex) {
  const clean = String(hex || "").trim().replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return [0.929, 0.435, 0.361];
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

function getThemeColors() {
  const isLight = document.documentElement.getAttribute("data-cd-theme") === "light";
  return {
    line: isLight ? [0.06, 0.06, 0.07] : [0.95, 0.95, 0.94],
    lineAlpha: isLight ? 0.14 : 0.14,
    accent: hexToRgb01(isLight ? "#b03522" : "#ed6f5c"),
    accentAlpha: isLight ? 0.3 : 0.55,
  };
}

export function initMesh(canvasId = "cd-mesh") {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return () => {};

  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pointer = { x: 0.62, y: 0.52, tx: 0.62, ty: 0.52 };
  let scrollFrac = 0;

  const onMove = (e) => {
    pointer.tx = e.clientX / Math.max(window.innerWidth, 1);
    pointer.ty = e.clientY / Math.max(window.innerHeight, 1);
  };
  const onScroll = () => {
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    scrollFrac = Math.min(1, Math.max(0, window.scrollY / max));
  };

  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  let gl = null;
  try {
    gl = canvas.getContext("webgl", { alpha: true, antialias: true, powerPreference: "low-power" });
  } catch {
    gl = null;
  }

  if (!gl) {
    return initCanvas2DFallback(canvas, pointer, () => scrollFrac, reduce, onMove, onScroll);
  }

  const vsSrc = `
    attribute vec2 aPos;
    uniform float uTime;
    uniform vec2 uPointer;
    uniform float uScroll;
    varying float vAmp;
    varying float vMask;
    varying float vAccent;

    void main() {
      vec2 p = aPos;
      // Gently shift terrain center as user scrolls toward outro
      float shiftY = mix(-0.14, 0.16, uScroll);
      vec2 world = vec2(p.x * 1.45, p.y * 1.05 + shiftY);

      float dPtr = length(p * 0.5 + 0.5 - vec2(uPointer.x, 1.0 - uPointer.y));
      float ripple = exp(-dPtr * dPtr * 8.5) * 0.16;

      float wave1 = sin(world.x * 3.1 + uTime * 0.42) * cos(world.y * 2.7 - uTime * 0.31) * 0.12;
      float wave2 = sin((world.x + world.y) * 5.2 - uTime * 0.55) * 0.045;
      float bowl = -0.14 * exp(-dot(world, world) * 1.35);
      float z = wave1 + wave2 + bowl + ripple;

      // Subtle isometric perspective projection
      float tilt = 0.72;
      vec2 proj = vec2(
        p.x * 1.15 - p.y * 0.22,
        p.y * tilt + z * 1.05 - 0.18 + shiftY * 0.4
      );

      float edge = 1.0 - smoothstep(0.45, 1.05, length(p * vec2(0.86, 0.96)));
      float glowCore = exp(-dot(p - vec2(0.32, -0.15 - uScroll * 0.15), p - vec2(0.32, -0.15 - uScroll * 0.15)) * 4.5);

      vAmp = z;
      vMask = edge;
      vAccent = clamp(ripple * 4.0 + glowCore * (0.28 + uScroll * 0.72), 0.0, 1.0);
      gl_Position = vec4(proj, 0.0, 1.0);
    }
  `;

  const fsSrc = `
    precision mediump float;
    uniform vec3 uLine;
    uniform float uLineAlpha;
    uniform vec3 uAccent;
    uniform float uAccentAlpha;
    varying float vAmp;
    varying float vMask;
    varying float vAccent;

    void main() {
      float lift = smoothstep(-0.22, 0.2, vAmp);
      vec3 col = mix(uLine, uAccent, vAccent * 0.85);
      float a = mix(uLineAlpha * (0.45 + lift * 0.85), uAccentAlpha, vAccent * 0.75) * vMask;
      gl_FragColor = vec4(col, a);
    }
  `;

  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  };

  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) {
    return initCanvas2DFallback(canvas, pointer, () => scrollFrac, reduce, onMove, onScroll);
  }

  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    return initCanvas2DFallback(canvas, pointer, () => scrollFrac, reduce, onMove, onScroll);
  }

  // Build clean wireframe grid line segments
  const cols = 44;
  const rows = 30;
  const verts = [];
  for (let r = 0; r <= rows; r++) {
    const y = (r / rows) * 2 - 1;
    for (let c = 0; c < cols; c++) {
      const x0 = (c / cols) * 2 - 1;
      const x1 = ((c + 1) / cols) * 2 - 1;
      verts.push(x0, y, x1, y);
    }
  }
  for (let c = 0; c <= cols; c++) {
    const x = (c / cols) * 2 - 1;
    for (let r = 0; r < rows; r++) {
      const y0 = (r / rows) * 2 - 1;
      const y1 = ((r + 1) / rows) * 2 - 1;
      verts.push(x, y0, x, y1);
    }
  }

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);

  gl.useProgram(prog);
  const aPos = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const uTime = gl.getUniformLocation(prog, "uTime");
  const uPointer = gl.getUniformLocation(prog, "uPointer");
  const uScroll = gl.getUniformLocation(prog, "uScroll");
  const uLine = gl.getUniformLocation(prog, "uLine");
  const uLineAlpha = gl.getUniformLocation(prog, "uLineAlpha");
  const uAccent = gl.getUniformLocation(prog, "uAccent");
  const uAccentAlpha = gl.getUniformLocation(prog, "uAccentAlpha");

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.floor(window.innerWidth * dpr));
    const h = Math.max(1, Math.floor(window.innerHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
  };
  resize();
  window.addEventListener("resize", resize, { passive: true });

  let raf = 0;
  let running = true;
  const start = performance.now();

  const draw = (now) => {
    if (!running) return;
    pointer.x += (pointer.tx - pointer.x) * 0.06;
    pointer.y += (pointer.ty - pointer.y) * 0.06;
    const t = reduce ? 0.6 : (now - start) * 0.001;
    const theme = getThemeColors();

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(uTime, t);
    gl.uniform2f(uPointer, pointer.x, pointer.y);
    gl.uniform1f(uScroll, scrollFrac);
    gl.uniform3fv(uLine, theme.line);
    gl.uniform1f(uLineAlpha, theme.lineAlpha);
    gl.uniform3fv(uAccent, theme.accent);
    gl.uniform1f(uAccentAlpha, theme.accentAlpha);
    gl.drawArrays(gl.LINES, 0, verts.length / 2);

    if (!reduce) {
      raf = requestAnimationFrame(draw);
    }
  };

  draw(start);

  const obs = new MutationObserver(() => {
    if (reduce) draw(performance.now());
  });
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-cd-theme"] });

  return () => {
    running = false;
    cancelAnimationFrame(raf);
    obs.disconnect();
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("resize", resize);
  };
}

function initCanvas2DFallback(canvas, pointer, getScroll, reduce, onMove, onScroll) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
    canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener("resize", resize, { passive: true });

  const render = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const isLight = document.documentElement.getAttribute("data-cd-theme") === "light";
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = isLight ? "rgba(14,14,16,0.08)" : "rgba(242,242,239,0.08)";
    ctx.lineWidth = 1;
    const rows = 20;
    const s = getScroll();
    for (let r = 0; r < rows; r++) {
      const baseY = h * 0.35 + (r / rows) * h * 0.72;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 28) {
        const nx = x / w;
        const dy = Math.sin(nx * 6 + r * 0.38 + s * 2) * 14 + (pointer.x - nx) * 8;
        if (x === 0) ctx.moveTo(x, baseY + dy);
        else ctx.lineTo(x, baseY + dy);
      }
      ctx.stroke();
    }
  };
  render();
  const obs = new MutationObserver(render);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-cd-theme"] });
  if (!reduce) {
    window.addEventListener("scroll", render, { passive: true });
  }
  return () => {
    obs.disconnect();
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("scroll", render);
    window.removeEventListener("resize", resize);
  };
}
