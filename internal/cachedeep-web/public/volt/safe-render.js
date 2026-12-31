/**
 * Shared pure-DOM constrained Markdown & declarative SVG chart renderer.
 * ZERO innerHTML / outerHTML / eval / raw HTML injection.
 * Safe under strict CSP (script-src 'self', object-src 'none').
 */

const SVG_NS = "http://www.w3.org/2000/svg";

const TONE_COLOR = {
  accent: "var(--accent, #ed6f5c)",
  ink: "var(--ink, #f2f2ef)",
  muted: "var(--ink-3, #8e8e88)",
  ok: "var(--ok, #5cd69a)",
  warn: "var(--warn, #e9b94a)",
};

export function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "style") Object.assign(node.style, v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (k === "value") node.value = v;
    else if (k === "checked") node.checked = Boolean(v);
    else if (k === "disabled") node.disabled = Boolean(v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function svgEl(tag, attrs, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    node.setAttribute(k, String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

/** Strict URL check matching server safeLink(). */
export function safeHref(raw) {
  const s = String(raw || "").trim();
  if (!s || /[\s\\]/.test(s)) return "";
  if (/^https:\/\/[^/\\]/i.test(s)) {
    try {
      const u = new URL(s);
      return u.protocol === "https:" ? u.toString() : "";
    } catch {
      return "";
    }
  }
  if (/^\/(?![/\\])/.test(s)) return s;
  return "";
}

/** Render inline markdown tokens safely: `code`, **bold**, *italic*, [label](https://...), bare https URLs. */
function renderInline(text, depth = 0) {
  if (depth > 2) return document.createTextNode(String(text ?? ""));
  const frag = document.createDocumentFragment();
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(\[[^\]\n]+\]\((https:\/\/[^\s)]+)\))|(https:\/\/[^\s<>()[\]"']+)/g;
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) frag.append(document.createTextNode(text.slice(last, m.index)));
    if (m[1]) {
      frag.append(el("code", { class: "cd-md-code" }, m[1].slice(1, -1)));
    } else if (m[2]) {
      frag.append(el("strong", {}, renderInline(m[2].slice(2, -2), depth + 1)));
    } else if (m[3]) {
      frag.append(el("em", {}, renderInline(m[3].slice(1, -1), depth + 1)));
    } else if (m[4]) {
      const label = m[4].slice(1, m[4].indexOf("]("));
      const href = safeHref(m[5]);
      frag.append(
        href
          ? el("a", { href, target: "_blank", rel: "nofollow noopener noreferrer ugc", class: "cd-md-link" }, label)
          : document.createTextNode(m[4])
      );
    } else if (m[6]) {
      const cleanUrl = m[6].replace(/[.,;:!?)'"]+$/, "");
      const trail = m[6].slice(cleanUrl.length);
      const href = safeHref(cleanUrl);
      if (href) {
        frag.append(el("a", { href, target: "_blank", rel: "nofollow noopener noreferrer ugc", class: "cd-md-link" }, cleanUrl));
        if (trail) frag.append(document.createTextNode(trail));
      } else {
        frag.append(document.createTextNode(m[6]));
      }
    }
    last = re.lastIndex;
  }
  if (last < text.length) frag.append(document.createTextNode(text.slice(last)));
  return frag;
}

function splitTableCells(line) {
  let s = String(line || "").trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split("|").map((c) => c.trim());
}

function isTableSeparator(line) {
  const t = String(line || "").trim();
  if (!t.includes("|") || !t.includes("-")) return false;
  const cells = splitTableCells(t);
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c.trim()));
}

function tableAlign(sepCell) {
  const t = String(sepCell || "").trim();
  if (t.startsWith(":") && t.endsWith(":")) return "center";
  if (t.endsWith(":")) return "right";
  return "left";
}

/**
 * Pure-DOM constrained Markdown block renderer.
 * Supports headings (##/###), fenced code blocks, blockquotes, unordered/ordered lists, GFM tables, paragraphs.
 * Images and raw HTML tags are rendered strictly as escaped plain text.
 */
export function renderMarkdown(md) {
  const root = el("div", { class: "cd-md" });
  const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    if (line.trim().startsWith("```")) {
      const lang = line.trim().slice(3).trim().replace(/[^a-z0-9_-]/gi, "").slice(0, 20);
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      root.append(
        el(
          "div",
          { class: "cd-md-pre-wrap" },
          lang ? el("span", { class: "cd-md-lang" }, lang) : null,
          el("pre", { class: "cd-md-pre" }, el("code", {}, codeLines.join("\n")))
        )
      );
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headCells = splitTableCells(line);
      const sepCells = splitTableCells(lines[i + 1]);
      const aligns = headCells.map((_, idx) => tableAlign(sepCells[idx]));
      const thead = el(
        "thead",
        {},
        el(
          "tr",
          {},
          headCells.map((c, idx) =>
            el("th", { scope: "col", style: aligns[idx] !== "left" ? { textAlign: aligns[idx] } : null }, renderInline(c))
          )
        )
      );
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        const cells = splitTableCells(lines[i]);
        bodyRows.push(
          el(
            "tr",
            {},
            headCells.map((_, idx) =>
              el("td", { style: aligns[idx] !== "left" ? { textAlign: aligns[idx] } : null }, renderInline(cells[idx] || ""))
            )
          )
        );
        i += 1;
      }
      root.append(el("div", { class: "cd-md-table-wrap" }, el("table", { class: "cd-md-table" }, thead, el("tbody", {}, bodyRows))));
      continue;
    }
    const hMatch = /^(#{1,4})\s+(.+)$/.exec(line);
    if (hMatch) {
      const lvl = Math.min(4, Math.max(2, hMatch[1].length + 1));
      root.append(el(`h${lvl}`, { class: "cd-md-h" }, renderInline(hMatch[2])));
      i += 1;
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const qLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      root.append(el("blockquote", { class: "cd-md-quote" }, renderInline(qLines.join(" "))));
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const ul = el("ul", { class: "cd-md-list" });
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        ul.append(el("li", {}, renderInline(lines[i].replace(/^\s*[-*+]\s+/, ""))));
        i += 1;
      }
      root.append(ul);
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const ol = el("ol", { class: "cd-md-list cd-md-list--ol" });
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        ol.append(el("li", {}, renderInline(lines[i].replace(/^\s*\d+\.\s+/, ""))));
        i += 1;
      }
      root.append(ol);
      continue;
    }
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("```") &&
      !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      pLines.push(lines[i]);
      i += 1;
    }
    root.append(el("p", { class: "cd-md-p" }, renderInline(pLines.join("\n"))));
  }
  return root;
}

function pickLabel(obj, lang, key = "label") {
  if (!obj) return "";
  if (lang === "en") return obj[`${key}_en`] || obj[`${key}_zh`] || "";
  if (lang === "zh-Hans") return obj[`${key}_hans`] || obj[`${key}_zh`] || obj[`${key}_en`] || "";
  return obj[`${key}_zh`] || obj[`${key}_en`] || "";
}

function fmtMetric(v, unit) {
  if (v == null || !Number.isFinite(Number(v))) return "—";
  const n = Number(v);
  const str = n >= 1000 ? n.toLocaleString("en-US", { maximumFractionDigits: 1 }) : n < 0.01 ? n.toFixed(4) : n < 1 ? n.toFixed(3).replace(/0+$/, "").replace(/\.$/, "") : n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (!unit) return str;
  if (unit.toUpperCase() === "USD") return `$${str}`;
  return `${str} ${unit}`;
}

/**
 * Pure declarative SVG/DOM renderer for validated changelog chart_json specs.
 * Supports: "bar_compare" | "horizontal_metric" | "range_table".
 */
export function renderChart(chart, lang = "zh-Hant") {
  if (!chart || typeof chart !== "object" || chart.schema !== 1) return null;
  const series = Array.isArray(chart.series) ? chart.series : [];
  const items = Array.isArray(chart.items) ? chart.items : [];
  if (!series.length || !items.length) return null;

  const title = pickLabel(chart, lang, "title");
  const footnote = pickLabel(chart, lang, "footnote");
  const unit = String(chart.unit || "");

  const legend =
    series.length > 1
      ? el(
          "div",
          { class: "cd-chart-legend" },
          series.map((s) =>
            el(
              "span",
              { class: "cd-chart-legend-item" },
              el("i", { style: { background: TONE_COLOR[s.tone] || TONE_COLOR.accent } }),
              pickLabel(s, lang, "label")
            )
          )
        )
      : null;

  const head = el(
    "div",
    { class: "cd-chart-head" },
    el("div", { class: "cd-chart-title" }, title),
    unit ? el("span", { class: "cd-chart-unit" }, unit) : null
  );

  let body;
  if (chart.type === "range_table") {
    const thead = el(
      "thead",
      {},
      el(
        "tr",
        {},
        el("th", {}, lang === "en" ? "Metric" : "項目"),
        series.map((s) => el("th", { class: "num" }, pickLabel(s, lang, "label")))
      )
    );
    const tbody = el(
      "tbody",
      {},
      items.map((item) =>
        el(
          "tr",
          {},
          el("td", {}, pickLabel(item, lang, "label"), item.note ? el("span", { class: "cd-chart-note-inline" }, ` · ${item.note}`) : null),
          series.map((s) =>
            el(
              "td",
              {
                class: "num",
                style: s.tone === "accent" ? { color: TONE_COLOR.accent, fontWeight: "600" } : null,
              },
              fmtMetric(item.values?.[s.key], unit)
            )
          )
        )
      )
    );
    body = el("div", { class: "cd-chart-table-wrap" }, el("table", { class: "cd-chart-table" }, thead, tbody));
  } else {
    const maxVal = Math.max(
      1e-9,
      ...items.flatMap((it) => series.map((s) => Number(it.values?.[s.key]) || 0))
    );
    const barRowH = 14;
    const barGap = 4;
    const groupPad = 14;
    const labelW = 148;
    const valueW = 92;
    const plotW = 360;
    const W = labelW + plotW + valueW;
    const groupH = series.length * barRowH + Math.max(0, series.length - 1) * barGap;
    const H = 12 + items.length * (groupH + groupPad);

    const svg = svgEl("svg", {
      viewBox: `0 0 ${W} ${H}`,
      class: "cd-chart-svg",
      role: "img",
      "aria-label": title,
      width: "100%",
    });

    items.forEach((item, idx) => {
      const gy = 8 + idx * (groupH + groupPad);
      svg.append(
        svgEl(
          "text",
          {
            x: labelW - 12,
            y: gy + groupH / 2 + 4,
            "text-anchor": "end",
            fill: "var(--ink-2, #b4b4ae)",
            "font-size": "12",
            "font-family": "var(--font-body, sans-serif)",
          },
          pickLabel(item, lang, "label")
        )
      );
      series.forEach((s, si) => {
        const raw = Number(item.values?.[s.key]);
        const val = Number.isFinite(raw) ? raw : 0;
        const bw = Math.max(val > 0 ? 3 : 0, (val / maxVal) * plotW);
        const by = gy + si * (barRowH + barGap);
        svg.append(
          svgEl("rect", {
            x: labelW,
            y: by,
            width: plotW,
            height: barRowH,
            fill: "var(--bg-subtle, rgba(255,255,255,0.04))",
          })
        );
        if (bw > 0) {
          svg.append(
            svgEl("rect", {
              x: labelW,
              y: by,
              width: bw.toFixed(1),
              height: barRowH,
              fill: TONE_COLOR[s.tone] || TONE_COLOR.accent,
            })
          );
        }
        svg.append(
          svgEl(
            "text",
            {
              x: labelW + plotW + 10,
              y: by + barRowH - 3,
              fill: s.tone === "accent" ? TONE_COLOR.accent : "var(--ink, #f2f2ef)",
              "font-size": "11.5",
              "font-family": "var(--font-mono, monospace)",
            },
            fmtMetric(val, unit)
          )
        );
      });
    });

    body = el("div", { class: "cd-chart-svg-wrap" }, svg);
  }

  return el(
    "figure",
    { class: "cd-chart-box" },
    head,
    legend,
    body,
    footnote ? el("figcaption", { class: "cd-chart-foot" }, footnote) : null
  );
}

/** Format compact benchmark metrics strip for forum threads. */
export function renderBenchCard(bench, lang = "zh-Hant") {
  if (!bench || typeof bench !== "object") return null;
  const cells = [];
  if (bench.model) cells.push([lang === "en" ? "MODEL" : "模型", bench.model]);
  if (bench.tool) cells.push([lang === "en" ? "TOOL" : "工具", bench.tool]);
  if (bench.ttft_ms != null) cells.push(["TTFT", `${bench.ttft_ms} ms`]);
  if (bench.tps != null) cells.push(["SPEED", `${bench.tps} tok/s`]);
  if (bench.cache_hit_pct != null) cells.push([lang === "en" ? "CACHE HIT" : "快取命中", `${bench.cache_hit_pct}%`]);
  if (bench.window) cells.push([lang === "en" ? "WINDOW" : "時段", bench.window]);
  if (!cells.length) return null;
  return el(
    "div",
    { class: "cd-bench-card" },
    el(
      "div",
      { class: "cd-bench-grid" },
      cells.map(([k, v]) => el("div", { class: "cd-bench-cell" }, el("span", { class: "cd-bench-k" }, k), el("strong", { class: "cd-bench-v" }, v)))
    ),
    bench.notes ? el("p", { class: "cd-bench-note" }, bench.notes) : null
  );
}
