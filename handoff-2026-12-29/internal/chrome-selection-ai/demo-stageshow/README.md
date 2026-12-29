# Stageshow demo — CacheDeep 划词

Source of truth for authoring/filming lives in the Project skill:

`skills/stageshow/examples/cachedeep-selection/`

This folder is a ship mirror of the example (import path assumes kit at `../../kit` when run inside the skill tree).

## Film

```bash
cd skills/stageshow
npm install
npm run dev
node scripts/film.mjs "http://127.0.0.1:5179/?capture=cachedeep-selection" --gate --out shots/loop.png
```

Artifacts: `media/extension/selection-stageshow-*.png`
