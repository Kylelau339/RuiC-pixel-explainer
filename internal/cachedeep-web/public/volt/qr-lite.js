/**
 * Offline QR helper (no CDN) — wraps qrcode-generator for Alipay purchase entries.
 * Mainland-safe: does not call external QR APIs.
 */
import qrcode from "./qrcode-generator.js";

/**
 * @param {string} text
 * @param {{ cell?: number, margin?: number }} [opts]
 * @returns {string} data URL (GIF)
 */
export function qrDataUrl(text, opts = {}) {
  const payload = String(text || "").trim();
  if (!payload) return "";
  const cell = opts.cell ?? 4;
  const margin = opts.margin ?? 2;
  const qr = qrcode(0, "M");
  qr.addData(payload);
  qr.make();
  return qr.createDataURL(cell, margin);
}
