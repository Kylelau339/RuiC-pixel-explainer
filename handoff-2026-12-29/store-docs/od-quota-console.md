---
cursor:
  subagentId: "bc-bb68b5fb-8d9b-55d8-b3f2-7c0eceb16de7"
---

# Connecting an OpenDesign account for live quota

Live quota reads are off by default. Before turning them on, decide that an OpenDesign account credential may be stored on the VPS. The credential can access that account's workspace and billing data, and revoking it on OpenDesign's side is unconfirmed.

## Turn the feature on once

The normal admin-console deployment already includes everything needed.

1. Set `CD_OD_QUOTA=1` in `/opt/cachedeep/secrets/admin-console.env`.
2. Run `docker compose up -d --force-recreate` in `/opt/cachedeep/admin-console`.

## Connect one account

1. Sign in to the admin console as an owner and open 上游.
2. Click 連接 OpenDesign on that account's card, then 開始登入, and enter your two-factor code.
3. Click 開啟 OpenDesign 登入頁, sign in to the matching OpenDesign account, and approve the code shown in the console within 15 minutes.
4. Return to the console. If the account has one workspace, it connects automatically. If it has several, choose one and click 連接此工作區.
5. Confirm that the card shows 即時讀數 and that the percentage, tier, and reset time match OpenDesign.

If the console warns that the workspace is already connected to another account, you have probably signed in to the wrong OpenDesign account.

## Maintenance

- Replace an expired login: open the account's 詳情 and click 重新登入.
- Stop reading one account: open 詳情 and click 中斷連接. The stored credential is deleted.
- Turn the feature off: set `CD_OD_QUOTA=0` and run `docker compose up -d --force-recreate`.

## Server fallback

If the console flow cannot be used, store a credential from the VPS shell:

```sh
docker exec -it cachedeep-admin node --disable-warning=ExperimentalWarning bin/od-quota.js login plus-1
```

Then choose it under 使用伺服器上已保存的憑證 in the connect dialog. `list`, `check`, `workspace`, and `remove` manage these profiles.

Credentials are encrypted in the `cachedeep-od-quota` Docker volume with a key derived from `CD_ADMIN_SECRET_KEY`. If that key changes, connect the accounts again.
