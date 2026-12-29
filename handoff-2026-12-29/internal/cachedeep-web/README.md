# cachedeep-web

Next.js App Router frontend for CacheDeep (`output: 'export'` → Caddy).

## Build

```bash
npm install
npm run build   # ports frontend-template → public/ + emits out/
```

Deploy `out/` to VPS `/opt/cachedeep/frontend-next-<id>` and atomically symlink `/opt/cachedeep/frontend-live` (Caddy mounts that path as `/srv`).

Legacy `*.html` URLs redirect via stubs in `public/`.
