# OD / multi-upstream channel ops (API-153 · API-235)

Add Nth upstream New API channel by cloning live channel 1 settings (today OD; shape is provider-agnostic).

**Secrets never belong in git/chat.** On VPS only:

```
/opt/cachedeep/secrets/od-inference-2.env   # chmod 600
OD_INFERENCE_KEY=sk-…
# optional:
# OD_CHANNEL_NAME=OD Go Plus #2
# OD_PRIORITY=0
# OD_WEIGHT=0
# OD_TAG=od-plus-2
```

```bash
# status (no secrets printed)
sudo /opt/cachedeep/scripts/od-channel-status.sh

# add channel N from od-inference-N.env (backs up DB first)
sudo /opt/cachedeep/scripts/od-channel-add.sh 2

# key-free snapshot for Admin detectors (cron */5)
sudo /opt/cachedeep/scripts/od-channels-status.json.sh
# → /opt/cachedeep/config/upstream-channels-status.json

# re-enable auto-disabled channels once upstream chat works again (cron */10)
sudo /opt/cachedeep/scripts/od-channel-health-reaper.sh
```

VPS copies under `/opt/cachedeep/scripts/` are authoritative for ops.

## Kimi

`enable-kimi-model.py` creates a Kimi-only `cd-kimi-<id>` clone of each source channel for the public `kimi-k3.2-flash` model. The status snapshot lists these clones under `kimi_channels`, and the reaper probes them with the Kimi upstream model. New accounts get a clone automatically. See `docs/kimi-public-model.md` for the deploy order.
