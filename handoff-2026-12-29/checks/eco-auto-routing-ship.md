---
cursor:
  subagentId: "bc-32244505-f9c6-5863-a688-777cdba21e79"
---

# Eco auto-routing ship

Deployed 2026-12-29, about 17:00–17:04 Asia/Taipei. Host `83.229.125.201`. Not merged. No secrets recorded.

PR: https://github.com/Kylelau339/RuiC-pixel-explainer/pull/57
Branch: `cursor/eco-auto-routing-1e79`
Head: `45047e47a80d09cfc188e5bb9805f93a826d962a`

## What changed

- Public models stay `deepseek-v4.1-flash` and `kimi-k3.2-flash`.
- Last-user scorer and `T_simple=75` are unchanged. Live code still had that rule.
- Easy text and image requests go to `deepseek-v4.1-flash-eco`.
- Complex requests (`score >= 75`) go to public Flash, which channels map to `deepseek-v4.1-flash-1214`.
- Long task: last user turn ≥ 2000 estimated tokens (`chars/4`, about 8000 characters). The old input signal tops out at 33 points, so a long plain last turn stayed under 75. History is still not counted.
- Kimi requests stay on `kimi-k3.2-flash-eco`.
- Eco failure retries once as public Flash, which maps to 1214.
- Channels 1, 2, 4, 5, and 6 now map only `deepseek-v4.1-flash` to `deepseek-v4.1-flash-1214`. Eco is no longer rewritten to 1214.
- Customer responses still scrub Eco and 1214 ids.
- The gateway had no empty-reply fix. A positive Eco `max_tokens` below 1024 is raised to 1024 on the Eco upstream call only.
- Pass plans no longer replace the auto-detected model. Live pass-engine `eco_served_by_1214` is false so Eco is costed at 0.27×.
- Backup: `/opt/cachedeep/backups/routing-eco-auto-20261229T090049Z`.
- Live `cachedeep-routing` and `cachedeep-admin` were healthy after the deploy. Admin default mapping no longer rewrites Eco to 1214.

## Live proof

Status-probe key used on the VPS. Key not recorded.

1. Easy text, 17:01 Asia/Taipei: HTTP 200, public model `deepseek-v4.1-flash`, reply `pong`. Route-mix pool `text_simple`, upstream `deepseek-v4.1-flash-eco`. New API consume log recorded `model_name` `deepseek-v4.1-flash-eco` with no rewrite to 1214. Log 97846.
2. Image, 17:03 Asia/Taipei: HTTP 200, public model `deepseek-v4.1-flash`, reply `The cross is white and the background is blue.` Route-mix pool `vision`, upstream `deepseek-v4.1-flash-eco`. New API consume log recorded unmapped `deepseek-v4.1-flash-eco`.
3. Complex, 17:02 Asia/Taipei: HTTP 200, score 76, route-mix upstream `deepseek-v4.1-flash`, New API upstream `deepseek-v4.1-flash-1214`. Log 97848. A later long request, last user 2483 tokens, also used 1214.
4. Kimi, 17:02 Asia/Taipei: HTTP 200, public model `kimi-k3.2-flash`, reply `pong`, upstream `kimi-k3.2-flash-eco`. Log 97849.
5. `GET /v1/models`: HTTP 200, only `deepseek-v4.1-flash` and `kimi-k3.2-flash`.

## Review fixes

Redeployed about 17:10 Asia/Taipei. Backup `/opt/cachedeep/backups/routing-eco-review-20261229T091014Z`. Routing container healthy. Head `a3571ed`.

- Fixed: pass settlement records the upstream model that was sent. Local pass test settles an easy request as Eco even when the plan model is Flash. The status-probe user is not on a pass, so this was not re-proven with a live pass key.
- Fixed: `/v1/responses` scores `input`. Live long Responses at 17:12 Asia/Taipei was looked up by New API as `deepseek-v4.1-flash`.
- Fixed: Eco fallback restores the client output limit. Local test: Eco attempt `max_tokens` 1024, Flash retry 64.
- Declined: live `pass-engine.json` already has `eco_served_by_1214` false, and the running sidecar effective Eco multiplier is 0.27.
- Fixed: `/v1/messages` `type: "image"` counts as vision. Live long Messages image request at 17:12 Asia/Taipei was looked up as `deepseek-v4.1-flash-eco`.

Chat re-proof after redeploy, 17:12 Asia/Taipei: image request HTTP 200, public model, reply `The cross is white and the background is blue.`, upstream Eco. Complex chat HTTP 200, score 76, upstream `deepseek-v4.1-flash-1214`. `/v1/models` still only the two public models.

`/v1/responses` and `/v1/messages` still return 503 to the customer. Channel settings list only `advanced_routes` `/v1/chat/completions`, so New API reports no available channel for those paths even after the proxy picks the right model. That channel route list was not changed. Chat completions remains the customer path.

## Responses scoring follow-up

Redeployed about 17:16 Asia/Taipei. Backup `/opt/cachedeep/backups/routing-eco-score-20261229T091633Z`. Head `45047e4`. Channel routes were not opened.

- Fixed: Responses scoring reads `max_output_tokens`. At 17:17 Asia/Taipei, a near-threshold prompt without that budget was looked up as Eco. The same prompt with `max_output_tokens: 2000` was looked up as public Flash.
- Fixed: a vision capability ask in Responses `instructions` routes to Eco. At 17:17 Asia/Taipei, a long input with that ask was looked up as `deepseek-v4.1-flash-eco`.

Chat re-proof at 17:17 Asia/Taipei: easy text HTTP 200, reply `pong`, Eco. Image HTTP 200, reply `The cross is white and the background is blue.`, Eco. `/v1/models` still only the two public models. Responses calls still returned 503.
