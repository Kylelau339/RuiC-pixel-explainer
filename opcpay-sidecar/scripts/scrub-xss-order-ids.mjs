#!/usr/bin/env node
/**
 * Neutralize poisoned redeemCode / note / idempotencyKey in orders.json
 * and malicious intent keys — do NOT delete finance rows.
 *
 * Usage:
 *   node scripts/scrub-xss-order-ids.mjs /path/to/orders.json [/path/to/intents.json]
 *   CD_PAY_DATA_DIR=/data node scripts/scrub-xss-order-ids.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const SAFE = /^[A-Za-z0-9_-]{1,64}$/;
const XSSISH = /[<>]|onload|onerror|javascript:|<svg|<img|<script/i;

function scrubToken(value, prefix = "scrubbed") {
  const s = String(value ?? "");
  if (SAFE.test(s)) return { value: s, scrubbed: false };
  const digest = createHash("sha256").update(s).digest("hex").slice(0, 16);
  return { value: `${prefix}_${digest}`.slice(0, 64), scrubbed: true };
}

function needsScrub(s) {
  const t = String(s ?? "");
  return !t ? false : XSSISH.test(t) || !SAFE.test(t);
}

function writeAtomic(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}

function scrubOrders(ordersPath) {
  const raw = JSON.parse(fs.readFileSync(ordersPath, "utf8"));
  const orders = Array.isArray(raw.orders) ? raw.orders : [];
  let changed = 0;
  for (const o of orders) {
    let touch = false;
    const prev = {
      redeemCode: o.redeemCode,
      note: o.note,
      idempotencyKey: o.idempotencyKey,
      id: o.id,
    };

    if (o.redeemCode != null && needsScrub(o.redeemCode)) {
      const { value } = scrubToken(o.redeemCode, "xsscode");
      o.redeemCodeOriginalSha256 = createHash("sha256")
        .update(String(o.redeemCode))
        .digest("hex");
      o.redeemCode = value;
      o.sanitizedAt = new Date().toISOString();
      o.sanitizedReason = "xss_order_id";
      touch = true;
    }

    if (o.note != null && XSSISH.test(String(o.note))) {
      const code = o.redeemCode && SAFE.test(String(o.redeemCode)) ? o.redeemCode : null;
      o.note = code ? `兌換碼 ${code}` : "兌換碼 [sanitized]";
      touch = true;
    }

    if (o.idempotencyKey != null && XSSISH.test(String(o.idempotencyKey))) {
      // Keep redeem:user: prefix shape when present
      const m = String(o.idempotencyKey).match(/^(redeem:[^:]+:)([\s\S]+)$/i);
      if (m) {
        const { value } = scrubToken(m[2], "xsscode");
        o.idempotencyKey = `${m[1]}${value}`.slice(0, 200);
      } else {
        o.idempotencyKey = scrubToken(o.idempotencyKey, "xsskey").value;
      }
      touch = true;
    }

    if (o.id != null && XSSISH.test(String(o.id))) {
      o.id = scrubToken(o.id, "ord").value;
      touch = true;
    }

    if (touch) {
      o.sanitizedFrom = prev;
      changed += 1;
    }
  }
  if (changed) {
    writeAtomic(ordersPath, {
      ...raw,
      orders,
      updatedAt: new Date().toISOString(),
      scrubbedAt: new Date().toISOString(),
      scrubbedCount: changed,
    });
  }
  return { path: ordersPath, total: orders.length, changed };
}

function scrubIntents(intentsPath) {
  if (!fs.existsSync(intentsPath)) return { path: intentsPath, total: 0, changed: 0 };
  const raw = JSON.parse(fs.readFileSync(intentsPath, "utf8"));
  const intents = raw.intents && typeof raw.intents === "object" ? raw.intents : {};
  const next = {};
  let changed = 0;
  for (const [k, v] of Object.entries(intents)) {
    const sep = k.indexOf("::");
    const userId = sep >= 0 ? k.slice(0, sep) : "";
    const keyPart = sep >= 0 ? k.slice(sep + 2) : k;
    let newKeyPart = keyPart;
    let row = v && typeof v === "object" ? { ...v } : v;
    // Only rewrite XSS-ish keys — never rename long/legitimate tokens that fail SAFE.
    if (XSSISH.test(keyPart)) {
      newKeyPart = scrubToken(keyPart, "xsskey").value;
      if (row && typeof row === "object") {
        row.idempotencyKey = newKeyPart;
        row.sanitizedAt = new Date().toISOString();
        row.sanitizedReason = "xss_intent_key";
      }
      changed += 1;
    } else if (
      row &&
      typeof row === "object" &&
      row.idempotencyKey &&
      XSSISH.test(String(row.idempotencyKey))
    ) {
      row.idempotencyKey = scrubToken(row.idempotencyKey, "xsskey").value;
      row.sanitizedAt = new Date().toISOString();
      changed += 1;
    }
    const nk = userId ? `${userId}::${newKeyPart}` : newKeyPart;
    next[nk] = row;
  }
  if (changed) {
    writeAtomic(intentsPath, {
      ...raw,
      intents: next,
      updatedAt: new Date().toISOString(),
      scrubbedAt: new Date().toISOString(),
      scrubbedCount: changed,
    });
  }
  return { path: intentsPath, total: Object.keys(intents).length, changed };
}

const dataDir = process.env.CD_PAY_DATA_DIR || "";
const ordersArg =
  process.argv[2] ||
  (dataDir ? path.join(dataDir, "orders.json") : "");
const intentsArg =
  process.argv[3] ||
  (dataDir ? path.join(dataDir, "intents.json") : "");

if (!ordersArg) {
  console.error("Usage: scrub-xss-order-ids.mjs <orders.json> [intents.json]");
  process.exit(2);
}

const backup = `${ordersArg}.bak-xssscrub-${Date.now()}`;
fs.copyFileSync(ordersArg, backup);
const o = scrubOrders(ordersArg);
let i = { changed: 0, total: 0, path: intentsArg };
if (intentsArg && fs.existsSync(intentsArg)) {
  fs.copyFileSync(intentsArg, `${intentsArg}.bak-xssscrub-${Date.now()}`);
  i = scrubIntents(intentsArg);
}

console.log(
  JSON.stringify(
    {
      ok: true,
      backup,
      orders: o,
      intents: i,
    },
    null,
    2
  )
);
