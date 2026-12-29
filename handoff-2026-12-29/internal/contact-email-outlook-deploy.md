---
cursor:
  subagentId: "bc-03c45a84-7fcd-529c-aa75-a9dce652a986"
---

# Contact email → CacheDeep@outlook.com

## Store / frontend updates

| Path | Change |
|------|--------|
| `/cursor/stores/self/internal/frontend-template/privacy.html` | `mailto` + display → `CacheDeep@outlook.com` |
| `/cursor/stores/self/preferences.md` | Official contact = Outlook.com; Zoho/`official@` paused |
| `/cursor/stores/self/docs/vps-live.md` | Human contact = Outlook.com; Zoho deferred |
| `/cursor/stores/self/docs/email-official.md` | Top note + Notes: human contact Outlook.com; Zoho deferred |

**Checked, no contact email to change:** `index.html` footer/cookies, `volt/dictionaries.js` (`privacy.contact.p` is intro text only; address lives in HTML mailto), `console.html`.

## Live deploy

- **SSH key missing:** `/cursor/stores/self/internal/ssh/cachedeep-cursor-cloud` (and any `*ssh*` / private-key file under the store) was **not present**. `ssh root@83.229.125.201` → `Permission denied (publickey,password)`. Origin `/opt/cachedeep/frontend` not updated via SCP.
- **Fallback (so live matches):** Cloudflare Worker `cachedeep-privacy-contact` serves updated `privacy.html` on routes:
  - `cachedeep.com/privacy.html`
  - `www.cachedeep.com/privacy.html`
- Cache purge for those URLs succeeded.

## Live verify (2026-11-15)

`https://cachedeep.com/privacy.html` — Cloudflare email obfuscation decodes to **`CacheDeep@outlook.com`** (not `official@cachedeep.com`).

## Follow-up for coordinator

1. Place VPS SSH private key at `internal/ssh/cachedeep-cursor-cloud` (or document real path).
2. `scp` store `privacy.html` → `root@83.229.125.201:/opt/cachedeep/frontend/privacy.html`.
3. After origin matches, remove Worker + routes (optional cleanup).
