/**
 * Back-compat re-exports — prefer order-id-validate.js.
 */
export {
  ORDER_ID_SAFE_RE as SAFE_TOKEN_RE,
  isSafeOrderToken as isSafeToken,
  requireSafeOrderToken as requireSafeToken,
  scrubOrderToken as scrubToken,
  isSafeOrderToken,
  requireSafeOrderToken,
  scrubOrderToken,
  ORDER_ID_SAFE_RE,
} from "./order-id-validate.js";
