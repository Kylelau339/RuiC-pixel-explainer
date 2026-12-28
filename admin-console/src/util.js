import fs from "node:fs";
import { randomBytes } from "node:crypto";

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message || code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const bad = (code, message) => new HttpError(400, code, message);

export function id(prefix) {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

export function num(v, fallback = 0) {
  const n = Number(v);
  return v !== null && v !== "" && Number.isFinite(n) ? n : fallback;
}

export function round(v, digits = 4) {
  const f = 10 ** digits;
  return Math.round((Number(v) || 0) * f) / f;
}

export function str(v, max = 200) {
  return String(v ?? "").trim().slice(0, max);
}

export function iso(v) {
  if (v == null || v === "") return null;
  const d = typeof v === "number" ? new Date(v < 1e12 ? v * 1000 : v) : new Date(v);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

export function parseJson(text, fallback = {}) {
  if (text && typeof text === "object") return text;
  try {
    return text ? JSON.parse(text) : fallback;
  } catch {
    return fallback;
  }
}

const fileCache = new Map();

/** Read a JSON file owned by another service. Never writes. */
export function readJsonFile(file, fallback = null) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return fallback;
  }
  const key = `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
  const hit = fileCache.get(file);
  if (hit && hit.key === key) return hit.value;
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    fileCache.set(file, { key, value });
    return value;
  } catch {
    return hit ? hit.value : fallback;
  }
}

export function fileExists(file) {
  return fs.existsSync(file);
}

export function tailLines(file, maxBytes = 64 * 1024) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
  } catch {
    return null;
  }
  try {
    const stat = fs.fstatSync(fd);
    const len = Math.min(stat.size, maxBytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, stat.size - len);
    const lines = buf.toString("utf8").split("\n").filter(Boolean);
    if (len < stat.size) lines.shift();
    return { lines, modifiedAt: stat.mtime.toISOString(), size: stat.size };
  } finally {
    fs.closeSync(fd);
  }
}

export function redact(text) {
  return String(text ?? "")
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, "sk-***")
    .replace(/\bnap_[A-Za-z0-9_-]{8,}/g, "nap_***")
    .replace(/\bvela_ctrl_[A-Za-z0-9_-]{8,}/g, "vela_ctrl_***")
    .replace(/((?:control|runtime)Key["'=:\s]+)[^\s"',}]+/gi, "$1***")
    .replace(/\bre_[A-Za-z0-9_]{8,}/g, "re_***")
    .replace(/\b(?:sk|rk|whsec)_(?:live_|test_)?[A-Za-z0-9]{8,}/g, "***")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1***")
    .replace(/((?:api[_-]?key|token|secret|password)["'=:\s]+)[A-Za-z0-9._-]{12,}/gi, "$1***");
}

const OFFSET = 8 * 3600;

/** Hong Kong calendar day key for a unix-second timestamp. */
export function dayKey(sec) {
  return new Date((sec + OFFSET) * 1000).toISOString().slice(0, 10);
}

export function startOfDay(sec) {
  return Math.floor((sec + OFFSET) / 86400) * 86400 - OFFSET;
}

export function rangeWindow(range, nowSec = Math.floor(Date.now() / 1000)) {
  const today = startOfDay(nowSec);
  const map = {
    today: today,
    "24h": nowSec - 86400,
    "7d": today - 6 * 86400,
    "30d": today - 29 * 86400,
    mtd: Date.parse(`${dayKey(nowSec).slice(0, 7)}-01T00:00:00+08:00`) / 1000,
    all: 0,
  };
  const key = Object.hasOwn(map, range) ? range : "7d";
  return { range: key, start: map[key], end: nowSec + 1 };
}

export function userIdOf(v) {
  const n = Number(String(v ?? "").replace(/^cd_uid_/, ""));
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function ttlCache(ms) {
  const map = new Map();
  return {
    get(key, fn) {
      const hit = map.get(key);
      if (hit && hit.until > Date.now()) return hit.value;
      const value = fn();
      map.set(key, { value, until: Date.now() + ms });
      if (map.size > 200) map.delete(map.keys().next().value);
      return value;
    },
    clear() {
      map.clear();
    },
  };
}

/** Incremental reader for append-only JSONL files. */
export function jsonlReader(file, onRow) {
  let offset = 0, ino = null, rows = [];
  return () => {
    let stat;
    try { stat = fs.statSync(file); } catch { offset = 0; rows = []; return rows; }
    if (stat.ino !== ino || stat.size < offset) { offset = 0; rows = []; ino = stat.ino; }
    if (stat.size === offset) return rows;
    const fd = fs.openSync(file, "r");
    try {
      const buf = Buffer.alloc(stat.size - offset);
      fs.readSync(fd, buf, 0, buf.length, offset);
      const end = buf.lastIndexOf(10);
      if (end < 0) return rows;
      offset += end + 1;
      for (const line of buf.subarray(0, end).toString("utf8").split("\n")) {
        if (!line) continue;
        let row;
        try { row = JSON.parse(line); } catch { continue; }
        if (onRow) onRow(row); else rows.push(row);
      }
    } finally { fs.closeSync(fd); }
    return rows;
  };
}

export function csv(columns, rows) {
  const cell = (v) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s) && typeof v !== "number") s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\ufeff" + [columns.map(([h]) => cell(h)).join(","), ...rows.map((r) => columns.map(([, f]) => cell(typeof f === "function" ? f(r) : r[f])).join(","))].join("\r\n");
}
