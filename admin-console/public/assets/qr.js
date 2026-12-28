// Minimal QR encoder: byte mode, error correction level L, versions 1–10.
// [ecPerBlock, [[blocks, dataPerBlock], ...], alignment]
const V = [null,
  [7, [[1, 19]], []], [10, [[1, 34]], [6, 18]], [15, [[1, 55]], [6, 22]], [20, [[1, 80]], [6, 26]], [26, [[1, 108]], [6, 30]],
  [18, [[2, 68]], [6, 34]], [20, [[2, 78]], [6, 22, 38]], [24, [[2, 97]], [6, 24, 42]], [30, [[2, 116]], [6, 26, 46]], [18, [[2, 68], [2, 69]], [6, 28, 50]]];

const EXP = [], LOG = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

function rs(data, n) {
  let g = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(g.length + 1).fill(0);
    g.forEach((c, j) => { next[j] ^= c; next[j + 1] ^= mul(c, EXP[i]); });
    g = next;
  }
  const r = new Array(n).fill(0);
  for (const b of data) {
    const f = b ^ r.shift();
    r.push(0);
    for (let j = 0; j < n; j++) r[j] ^= mul(g[j + 1], f);
  }
  return r;
}

function bch(v, bits, poly, len) {
  let r = v << len;
  for (let i = bits + len - 1; i >= len; i--) if (r & (1 << i)) r ^= poly << (i - len);
  return (v << len) | r;
}

export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(text)];
  let ver = 1, cap;
  for (; ver <= 10; ver++) {
    cap = V[ver][1].reduce((a, [n, k]) => a + n * k, 0);
    if (4 + (ver < 10 ? 8 : 16) + bytes.length * 8 <= cap * 8) break;
  }
  if (ver > 10) return null;
  const bits = [];
  const push = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  push(4, 4); push(bytes.length, ver < 10 ? 8 : 16);
  bytes.forEach((b) => push(b, 8));
  push(0, Math.min(4, cap * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  for (let p = 0; data.length < cap; p++) data.push(p % 2 ? 0x11 : 0xec);

  const [ec, groups, align] = V[ver];
  const blocks = [];
  let off = 0;
  for (const [n, k] of groups) for (let i = 0; i < n; i++) { const d = data.slice(off, off + k); off += k; blocks.push([d, rs(d, ec)]); }
  const out = [];
  for (let i = 0; i < Math.max(...blocks.map((b) => b[0].length)); i++) for (const b of blocks) if (i < b[0].length) out.push(b[0][i]);
  for (let i = 0; i < ec; i++) for (const b of blocks) out.push(b[1][i]);

  const N = 17 + ver * 4;
  const m = Array.from({ length: N }, () => new Array(N).fill(null));
  const set = (x, y, v) => { if (x >= 0 && y >= 0 && x < N && y < N) m[y][x] = v ? 1 : 0; };
  for (const [cx, cy] of [[3, 3], [N - 4, 3], [3, N - 4]]) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const d = Math.max(Math.abs(x), Math.abs(y)); set(cx + x, cy + y, d !== 2 && d !== 4); }
  for (const cy of align) for (const cx of align) {
    if (m[cy][cx] != null) continue;
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  }
  for (let i = 8; i < N - 8; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  const fmt = bch(0b01000, 5, 0x537, 10) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const b = (fmt >> i) & 1;
    if (i < 6) set(8, i, b); else if (i < 8) set(8, i + 1, b); else if (i === 8) set(7, 8, b); else set(14 - i, 8, b);
    if (i < 8) set(N - 1 - i, 8, b); else set(8, N - 15 + i, b);
  }
  set(8, N - 8, 1);
  if (ver >= 7) {
    const vi = bch(ver, 6, 0x1f25, 12);
    for (let i = 0; i < 18; i++) { const a = N - 11 + (i % 3), c = Math.floor(i / 3), b = (vi >> i) & 1; set(a, c, b); set(c, a, b); }
  }
  let k = 0;
  for (let right = N - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let t = 0; t < N; t++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? N - 1 - t : t;
      if (m[y][x] != null) continue;
      const b = k < out.length * 8 ? (out[k >> 3] >> (7 - (k & 7))) & 1 : 0;
      k++;
      m[y][x] = b ^ ((x + y) % 2 === 0 ? 1 : 0);
    }
  }
  return m;
}

export function qrSvg(text, size = 180) {
  const m = qrMatrix(text);
  if (!m) return null;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const N = m.length + 8;
  for (const [k, v] of Object.entries({ viewBox: `0 0 ${N} ${N}`, width: size, height: size, role: "img", "aria-label": "兩步驗證 QR 碼", class: "qr", "shape-rendering": "crispEdges" })) svg.setAttribute(k, v);
  const bg = document.createElementNS(ns, "rect");
  bg.setAttribute("width", N); bg.setAttribute("height", N); bg.setAttribute("fill", "#fff");
  const p = document.createElementNS(ns, "path");
  let d = "";
  m.forEach((row, y) => row.forEach((v, x) => { if (v) d += `M${x + 4} ${y + 4}h1v1h-1z`; }));
  p.setAttribute("d", d); p.setAttribute("fill", "#000");
  svg.append(bg, p);
  return svg;
}
