/**
 * CacheDeep v3 — True 3D WebGL Particle & Morphing Wireframe Sculpture Engine.
 * - Real 4x4 perspective camera projection with orbit + pointer parallax + scroll flight
 * - Dual render passes:
 *     1) Fine anti-aliased 3D wireframe lattice (LINES)
 *     2) Luminous depth-attenuated vertex nodes (POINTS with soft radial sprite)
 * - Scroll-driven 3D sculpture morph across 4 forms:
 *     Hero caldera bowl -> Architecture wave tunnel -> Models parabolic ribbon -> Outro molten core
 * - Vivid tuned palettes for BOTH Dark Obsidian (#0b0d0c) and Warm Paper (#f3ecdf)
 * - Aspect-aware framing so narrow/portrait windows retain full 3D drama
 * - Zero external dependencies, single WebGL context, animated Canvas2D fallback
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

function getTheme() {
  // Subtle sculptural calm: lower-right caldera in hero, crisp sweeping crest in outro
  const isLight = document.documentElement.getAttribute("data-cd-theme") === "light";
  if (isLight) {
    return {
      isLight: true,
      line: [0.14, 0.12, 0.1],
      lineAlpha: 0.28,
      accent: hexToRgb01("#bf331f"),
      accent2: hexToRgb01("#d95335"),
      accentAlpha: 0.78,
      pointAlpha: 0.58,
    };
  }
  return {
    isLight: false,
    line: [0.92, 0.92, 0.9],
    lineAlpha: 0.13,
    accent: hexToRgb01("#ed6f5c"),
    accent2: hexToRgb01("#ff9472"),
    accentAlpha: 0.88,
    pointAlpha: 0.62,
  };
}

// Shared GLSL geometry morph so wireframe lines and glowing nodes stay perfectly locked
const MORPH_GLSL = `
  vec3 evalSurface(vec2 uv, float t, float scroll, vec2 ptr, float narrow) {
    // uv in [-1, 1] x [-1, 1] — wide cinematic span on ultrawide displays
    float x = uv.x * mix(4.35, 2.55, narrow);
    float z = uv.y * mix(3.15, 3.0, narrow);
    float r = length(uv);

    // Chapter morph weights smoothly blended across scroll [0..1]
    float wBowl   = smoothstep(0.32, 0.0, scroll);
    float wTunnel = exp(-pow((scroll - 0.28) * 3.6, 2.0));
    float wRibbon = exp(-pow((scroll - 0.56) * 3.6, 2.0));
    float wCore   = smoothstep(0.68, 1.0, scroll);

    // Form 1: Dramatic Hero Caldera / Sculpted Valley
    float hBowl =
      (exp(-r * r * 1.45) * -0.95) +
      (exp(-pow(r - 0.68, 2.0) * 9.5) * 0.68) +
      sin(x * 1.65 + t * 0.58) * cos(z * 1.4 - t * 0.42) * 0.34 +
      sin((x + z) * 2.8 - t * 0.75) * 0.12;

    // Form 2: Architecture Data-Stream Wave Tunnel (sweeping pulse bands)
    float ridge = sin(x * 1.9 - t * 1.25) * 0.28 + cos(z * 1.45 + t * 0.45) * 0.18;
    float hTunnel = ridge + (uv.y * uv.y) * 1.05 - 0.35;

    // Form 3: Models Curved Parabolic Ribbon
    float hRibbon = sin(uv.x * 3.14159 + t * 0.35) * 0.62 - abs(uv.y) * 0.58 + sin(z * 2.2 - t * 0.6) * 0.18;

    // Form 4: Outro Glowing Coral Singularity Crater
    float hCore =
      (exp(-r * r * 3.2) * -1.45) +
      (exp(-pow(r - 0.56, 2.0) * 14.0) * 0.92) +
      sin(atan(uv.y, uv.x) * 6.0 + t * 0.6) * exp(-pow(r - 0.56, 2.0) * 8.0) * 0.14 +
      sin(r * 7.5 - t * 1.1) * 0.08 * (1.0 - smoothstep(0.0, 1.2, r));

    float totalW = max(wBowl + wTunnel + wRibbon + wCore, 0.001);
    float y = (hBowl * wBowl + hTunnel * wTunnel + hRibbon * wRibbon + hCore * wCore) / totalW;

    // Interactive 3D magnetic ripple near pointer
    vec2 ptrWorld = vec2((ptr.x * 2.0 - 1.0) * 2.6, (ptr.y * 2.0 - 1.0) * 2.0);
    float dp = length(vec2(x, z) - ptrWorld);
    float ripple = exp(-dp * dp * 0.95) * (0.42 + sin(dp * 4.5 - t * 3.2) * 0.14);
    y += ripple;

    // Subtle twist/spiral warp during transitions
    float twist = sin(scroll * 6.28318) * 0.18 + (ptr.x - 0.5) * 0.22;
    float cs = cos(twist * r);
    float sn = sin(twist * r);
    vec2 rotXZ = mat2(cs, -sn, sn, cs) * vec2(x, z);

    return vec3(rotXZ.x, y, rotXZ.y);
  }

  vec4 project3D(vec3 p, float t, float scroll, vec2 ptr, float aspect, float narrow) {
    // Smooth cinematic 3D camera orbit driven by scroll + pointer
    float yaw = mix(-0.34, 0.52, scroll) + (ptr.x - 0.5) * 0.36 + sin(t * 0.17) * 0.08;
    float pitch = mix(0.56, 0.84, scroll * 0.7) + (ptr.y - 0.5) * 0.24 + cos(t * 0.13) * 0.05;
    float dist = mix(4.15, 3.65, sin(scroll * 3.14159) * 0.5) + narrow * 1.1;

    // Shift hero sculpture lower-right; center for outro crater
    float shiftX = mix(0.45, 0.0, smoothstep(0.55, 1.0, scroll)) * (1.0 - narrow * 0.8);
    float shiftY = mix(-0.42, -0.1, smoothstep(0.65, 1.0, scroll));

    float cy = cos(yaw), sy = sin(yaw);
    float cp = cos(pitch), sp = sin(pitch);

    vec3 q = p;
    q.x -= shiftX;
    // Rotate around Y (yaw)
    vec3 ry = vec3(q.x * cy - q.z * sy, q.y, q.x * sy + q.z * cy);
    // Rotate around X (pitch)
    vec3 rx = vec3(ry.x, ry.y * cp - ry.z * sp, ry.y * sp + ry.z * cp);
    rx.y += shiftY;
    rx.z -= dist;

    float fov = 1.65;
    float zCam = max(-rx.z, 0.25);
    vec2 ndc = vec2(rx.x * fov / (zCam * max(aspect, 0.55)), rx.y * fov / zCam);
    float clipZ = clamp((zCam - 1.0) / 9.0, 0.0, 1.0) * 2.0 - 1.0;
    return vec4(ndc, clipZ, 1.0);
  }
`;

export function initMesh(canvasId = "cd-mesh") {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return () => {};

  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pointer = { x: 0.62, y: 0.48, tx: 0.62, ty: 0.48 };
  const scrollState = { target: 0, current: 0 };

  const onMove = (e) => {
    pointer.tx = e.clientX / Math.max(window.innerWidth, 1);
    pointer.ty = e.clientY / Math.max(window.innerHeight, 1);
  };
  const onScroll = () => {
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    scrollState.target = Math.min(1, Math.max(0, window.scrollY / max));
  };

  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();
  scrollState.current = scrollState.target;

  let gl = null;
  try {
    gl = canvas.getContext("webgl", { alpha: true, antialias: true, powerPreference: "high-performance" });
  } catch {
    gl = null;
  }

  if (!gl) {
    return initCanvas2D3DFallback(canvas, pointer, scrollState, reduce, onMove, onScroll);
  }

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

  const makeProg = (vsSrc, fsSrc) => {
    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) return null;
    const p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
  };

  const vsLines = `
    attribute vec2 aUV;
    uniform float uTime;
    uniform float uScroll;
    uniform vec2 uPointer;
    uniform float uAspect;
    varying float vHeight;
    varying float vRim;
    varying float vMask;
    varying float vPulse;
    ${MORPH_GLSL}
    void main() {
      float narrow = clamp(1.15 - uAspect, 0.0, 1.0);
      vec3 pos = evalSurface(aUV, uTime, uScroll, uPointer, narrow);
      vec4 clip = project3D(pos, uTime, uScroll, uPointer, uAspect, narrow);
      float r = length(aUV);
      // Glowing travelling wave band
      float band = exp(-pow(sin(aUV.x * 2.5 - uTime * 0.65 + uScroll * 5.0), 2.0) * 14.0);
      float coreRing = exp(-pow(r - 0.54, 2.0) * 18.0) * (0.35 + smoothstep(0.6, 1.0, uScroll) * 0.85);
      vec2 ptrNorm = vec2(uPointer.x * 2.0 - 1.0, uPointer.y * 2.0 - 1.0);
      float ptrGlow = exp(-dot(aUV - ptrNorm, aUV - ptrNorm) * 4.5);

      vHeight = pos.y;
      vRim = clamp(coreRing + ptrGlow * 0.85, 0.0, 1.0);
      vPulse = band;
      vMask = 1.0 - smoothstep(0.72, 1.32, r);
      gl_Position = clip;
    }
  `;

  const fsLines = `
    precision mediump float;
    uniform vec3 uLine;
    uniform float uLineAlpha;
    uniform vec3 uAccent;
    uniform vec3 uAccent2;
    uniform float uAccentAlpha;
    uniform float uIsLight;
    varying float vHeight;
    varying float vRim;
    varying float vMask;
    varying float vPulse;
    void main() {
      float lift = smoothstep(-0.85, 0.75, vHeight);
      float heat = clamp(vRim * 0.95 + vPulse * 0.55 * lift, 0.0, 1.0);
      vec3 hotCol = mix(uAccent, uAccent2, clamp(vPulse * 0.65 + lift * 0.35, 0.0, 1.0));
      vec3 col = mix(uLine, hotCol, heat);
      float baseA = mix(uLineAlpha * (0.42 + lift * 0.95), uLineAlpha * (0.65 + lift * 0.65), uIsLight);
      float a = mix(baseA, uAccentAlpha, heat * 0.85) * vMask;
      gl_FragColor = vec4(col, clamp(a, 0.0, 0.92));
    }
  `;

  const vsPoints = `
    attribute vec2 aUV;
    uniform float uTime;
    uniform float uScroll;
    uniform vec2 uPointer;
    uniform float uAspect;
    uniform float uDpr;
    varying float vHeight;
    varying float vHeat;
    varying float vMask;
    ${MORPH_GLSL}
    void main() {
      float narrow = clamp(1.15 - uAspect, 0.0, 1.0);
      vec3 pos = evalSurface(aUV, uTime, uScroll, uPointer, narrow);
      vec4 clip = project3D(pos, uTime, uScroll, uPointer, uAspect, narrow);
      float r = length(aUV);
      float band = exp(-pow(sin(aUV.x * 2.6 - uTime * 0.85 + uScroll * 6.0), 2.0) * 16.0);
      float coreRing = exp(-pow(r - 0.56, 2.0) * 16.0) * (0.4 + smoothstep(0.55, 1.0, uScroll) * 0.95);
      vec2 ptrNorm = vec2(uPointer.x * 2.0 - 1.0, uPointer.y * 2.0 - 1.0);
      float ptrGlow = exp(-dot(aUV - ptrNorm, aUV - ptrNorm) * 4.0);

      vHeight = pos.y;
      vHeat = clamp(band * 0.72 + coreRing + ptrGlow * 0.9, 0.0, 1.0);
      vMask = 1.0 - smoothstep(0.68, 1.28, r);
      float depth = 1.0 - (clip.z * 0.5 + 0.5);
      gl_PointSize = clamp((1.6 + vHeat * 3.8 + depth * 1.4) * uDpr, 1.4, 9.0);
      gl_Position = clip;
    }
  `;

  const fsPoints = `
    precision mediump float;
    uniform vec3 uLine;
    uniform vec3 uAccent;
    uniform vec3 uAccent2;
    uniform float uPointAlpha;
    varying float vHeight;
    varying float vHeat;
    varying float vMask;
    void main() {
      float d = length(gl_PointCoord - vec2(0.5));
      if (d > 0.5) discard;
      float soft = smoothstep(0.5, 0.08, d);
      vec3 hotCol = mix(uAccent, uAccent2, vHeat * 0.55);
      vec3 col = mix(uLine, hotCol, clamp(vHeat * 1.15, 0.0, 1.0));
      float a = soft * mix(uPointAlpha * 0.35, uPointAlpha * 1.15, vHeat) * vMask;
      gl_FragColor = vec4(col, clamp(a, 0.0, 0.95));
    }
  `;

  const progLines = makeProg(vsLines, fsLines);
  const progPoints = makeProg(vsPoints, fsPoints);
  if (!progLines || !progPoints) {
    return initCanvas2D3DFallback(canvas, pointer, scrollState, reduce, onMove, onScroll);
  }

  // Tuned 42x30 lattice (~1,333 glowing nodes) — visually crisp at 2.2x less GPU cost
  const cols = 42;
  const rows = 30;
  const lineVerts = [];
  const ptVerts = [];

  for (let r = 0; r <= rows; r++) {
    const v = (r / rows) * 2 - 1;
    for (let c = 0; c <= cols; c++) {
      const u = (c / cols) * 2 - 1;
      ptVerts.push(u, v);
      if (c < cols) {
        const u1 = ((c + 1) / cols) * 2 - 1;
        lineVerts.push(u, v, u1, v);
      }
      if (r < rows) {
        const v1 = ((r + 1) / rows) * 2 - 1;
        lineVerts.push(u, v, u, v1);
      }
    }
  }

  const lineBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lineVerts), gl.STATIC_DRAW);

  const ptBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, ptBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(ptVerts), gl.STATIC_DRAW);

  const locL = {
    aUV: gl.getAttribLocation(progLines, "aUV"),
    uTime: gl.getUniformLocation(progLines, "uTime"),
    uScroll: gl.getUniformLocation(progLines, "uScroll"),
    uPointer: gl.getUniformLocation(progLines, "uPointer"),
    uAspect: gl.getUniformLocation(progLines, "uAspect"),
    uLine: gl.getUniformLocation(progLines, "uLine"),
    uLineAlpha: gl.getUniformLocation(progLines, "uLineAlpha"),
    uAccent: gl.getUniformLocation(progLines, "uAccent"),
    uAccent2: gl.getUniformLocation(progLines, "uAccent2"),
    uAccentAlpha: gl.getUniformLocation(progLines, "uAccentAlpha"),
    uIsLight: gl.getUniformLocation(progLines, "uIsLight"),
  };

  const locP = {
    aUV: gl.getAttribLocation(progPoints, "aUV"),
    uTime: gl.getUniformLocation(progPoints, "uTime"),
    uScroll: gl.getUniformLocation(progPoints, "uScroll"),
    uPointer: gl.getUniformLocation(progPoints, "uPointer"),
    uAspect: gl.getUniformLocation(progPoints, "uAspect"),
    uDpr: gl.getUniformLocation(progPoints, "uDpr"),
    uLine: gl.getUniformLocation(progPoints, "uLine"),
    uAccent: gl.getUniformLocation(progPoints, "uAccent"),
    uAccent2: gl.getUniformLocation(progPoints, "uAccent2"),
    uPointAlpha: gl.getUniformLocation(progPoints, "uPointAlpha"),
  };

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.disable(gl.DEPTH_TEST);

  let aspect = 1.6;
  let dpr = 1;
  const resize = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 1.35);
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    aspect = vw / vh;
    const w = Math.max(1, Math.floor(vw * dpr));
    const h = Math.max(1, Math.floor(vh * dpr));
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
    scrollState.current += (scrollState.target - scrollState.current) * 0.085;
    const t = reduce ? 0.9 : (now - start) * 0.001;
    const th = getTheme();

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // Pass 1: 3D wireframe lattice
    gl.useProgram(progLines);
    gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
    gl.enableVertexAttribArray(locL.aUV);
    gl.vertexAttribPointer(locL.aUV, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1f(locL.uTime, t);
    gl.uniform1f(locL.uScroll, scrollState.current);
    gl.uniform2f(locL.uPointer, pointer.x, pointer.y);
    gl.uniform1f(locL.uAspect, aspect);
    gl.uniform3fv(locL.uLine, th.line);
    gl.uniform1f(locL.uLineAlpha, th.lineAlpha);
    gl.uniform3fv(locL.uAccent, th.accent);
    gl.uniform3fv(locL.uAccent2, th.accent2);
    gl.uniform1f(locL.uAccentAlpha, th.accentAlpha);
    gl.uniform1f(locL.uIsLight, th.isLight ? 1.0 : 0.0);
    gl.drawArrays(gl.LINES, 0, lineVerts.length / 2);

    // Pass 2: Luminous depth-attenuated nodes
    gl.useProgram(progPoints);
    gl.bindBuffer(gl.ARRAY_BUFFER, ptBuf);
    gl.enableVertexAttribArray(locP.aUV);
    gl.vertexAttribPointer(locP.aUV, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1f(locP.uTime, t);
    gl.uniform1f(locP.uScroll, scrollState.current);
    gl.uniform2f(locP.uPointer, pointer.x, pointer.y);
    gl.uniform1f(locP.uAspect, aspect);
    gl.uniform1f(locP.uDpr, dpr);
    gl.uniform3fv(locP.uLine, th.line);
    gl.uniform3fv(locP.uAccent, th.accent);
    gl.uniform3fv(locP.uAccent2, th.accent2);
    gl.uniform1f(locP.uPointAlpha, th.pointAlpha);
    gl.drawArrays(gl.POINTS, 0, ptVerts.length / 2);

    if (!reduce) raf = requestAnimationFrame(draw);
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

function initCanvas2D3DFallback(canvas, pointer, scrollState, reduce, onMove, onScroll) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
    canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener("resize", resize, { passive: true });

  let raf = 0;
  let running = true;
  const start = performance.now();

  const render = (now) => {
    if (!running) return;
    scrollState.current += (scrollState.target - scrollState.current) * 0.09;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const th = getTheme();
    const t = reduce ? 0.9 : (now - start) * 0.001;
    const s = scrollState.current;
    ctx.clearRect(0, 0, w, h);

    const rows = 26;
    const cols = 38;
    const fov = Math.min(w, h) * 0.88;
    const yaw = -0.3 + s * 0.8 + (pointer.x - 0.5) * 0.3;
    const pitch = 0.62 + (pointer.y - 0.5) * 0.2;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);

    const project = (x, y, z) => {
      const rx = x * cy - z * sy;
      const rz = x * sy + z * cy;
      const ry = y * cp - rz * sp;
      const rz2 = y * sp + rz * cp - 4.4;
      const d = Math.max(-rz2, 0.4);
      return [w * 0.52 + (rx * fov) / d, h * 0.58 - (ry * fov) / d, d];
    };

    for (let r = 0; r < rows; r++) {
      const v = (r / (rows - 1)) * 2 - 1;
      ctx.beginPath();
      let hot = false;
      for (let c = 0; c < cols; c++) {
        const u = (c / (cols - 1)) * 2 - 1;
        const rad = Math.hypot(u, v);
        const y =
          Math.exp(-rad * rad * 1.4) * -0.75 +
          Math.sin(u * 4.0 + t * 0.8 + s * 4.0) * Math.cos(v * 3.0 - t * 0.5) * 0.35;
        const [px, py] = project(u * 3.1, y, v * 2.4);
        if (Math.abs(rad - 0.56) < 0.16) hot = true;
        if (c === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = hot
        ? th.isLight
          ? "rgba(196,51,29,0.5)"
          : "rgba(237,111,92,0.52)"
        : th.isLight
          ? "rgba(38,32,27,0.22)"
          : "rgba(240,240,236,0.14)";
      ctx.lineWidth = hot ? 1.25 : 0.9;
      ctx.stroke();
    }
    if (!reduce) raf = requestAnimationFrame(render);
  };

  render(start);
  const obs = new MutationObserver(() => {
    if (reduce) render(performance.now());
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
