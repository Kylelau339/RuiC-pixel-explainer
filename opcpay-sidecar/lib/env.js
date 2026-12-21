/**
 * Load /opt/cachedeep/secrets/*.env (OPCPay + session + Stripe).
 * Never log secret values.
 */
import fs from "node:fs";
import path from "node:path";

const DEFAULT_SECRETS = "/opt/cachedeep/secrets/opcpay.env";
const SESSION_SECRETS = "/opt/cachedeep/secrets/opcpay-session.env";
const STRIPE_SECRETS = "/opt/cachedeep/secrets/stripe.env";
const PASS_SECRETS = "/opt/cachedeep/secrets/opcpay-pass.env";

/**
 * Parse KEY=VALUE lines into process.env (does not overwrite existing).
 * @param {string} filePath
 */
export function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const text = fs.readFileSync(filePath, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] == null || process.env[key] === "") {
      process.env[key] = val;
    }
  }
  return true;
}

export function bootEnv() {
  const opcPath = process.env.OPCPAY_ENV_FILE || DEFAULT_SECRETS;
  const sessionPath = process.env.OPCPAY_SESSION_ENV_FILE || SESSION_SECRETS;
  const stripePath = process.env.STRIPE_ENV_FILE || STRIPE_SECRETS;
  const passPath = process.env.OPCPAY_PASS_ENV_FILE || PASS_SECRETS;
  const loadedOpc = loadEnvFile(opcPath);
  loadEnvFile(sessionPath);
  const loadedStripe = loadEnvFile(stripePath);
  const loadedPass = loadEnvFile(passPath);

  const hasKey = Boolean(process.env.opcpay_api_key);
  const hasPassKey = Boolean(String(process.env.opcpay_pass_api_key || "").trim());
  const hasSession = Boolean(process.env.CD_PAY_SESSION_SECRET);
  const hasStripeSecret = Boolean(process.env.STRIPE_SECRET_KEY?.trim());
  const hasStripeWebhook = Boolean(process.env.STRIPE_WEBHOOK_SECRET?.trim());

  return {
    opcPath,
    sessionPath,
    stripePath,
    passPath,
    loadedOpc,
    loadedStripe,
    loadedPass,
    hasKey,
    hasPassKey,
    hasSession,
    hasStripeSecret,
    hasStripeWebhook,
    stripeConfigured: hasStripeSecret && hasStripeWebhook,
    // names only — never values
    secretNamesPresent: Object.keys(process.env).filter((k) =>
      /^(opcpay_api_key|opcpay_pass_api_key|CD_PAY_SESSION_SECRET|STRIPE_SECRET_KEY|STRIPE_PUBLISHABLE_KEY|STRIPE_WEBHOOK_SECRET)$/.test(
        k
      )
    ),
  };
}

export function dataDir() {
  return (
    process.env.CD_PAY_DATA_DIR ||
    path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "data")
  );
}
