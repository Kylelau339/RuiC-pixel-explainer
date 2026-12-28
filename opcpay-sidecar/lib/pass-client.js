/**
 * Second OPCPay client for the 通行證 count project.
 * Constructed only with `opcpay_pass_api_key`. Never reads `opcpay_api_key`.
 */
import { opcpay } from "opcpay";
import { passApiKey, passConfigured } from "./pass-config.js";

let cached = null;
let cachedKey = "";

export function createPassClient() {
  const apiKey = passApiKey();
  if (!apiKey) return null;
  if (cached && cachedKey === apiKey) return cached;
  cached = new opcpay({ apiKey });
  cachedKey = apiKey;
  return cached;
}

export function passClientReady() {
  return passConfigured();
}
