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

# ★ 一鍵加第 N 帳（寫 secret → add → failover priority → RetryTimes≥N-1）
# 建議互動／stdin，避免 key 進 shell history；永不印 key
sudo /opt/cachedeep/scripts/od-channel-add-from-key.sh 5
# 或: printf '%s' "$KEY" | sudo /opt/cachedeep/scripts/od-channel-add-from-key.sh 5

# 低階：已有 od-inference-N.env 時只跑 add（backs up DB first）
sudo /opt/cachedeep/scripts/od-channel-add.sh 2

# key-free snapshot for Admin detectors (cron */5)
sudo /opt/cachedeep/scripts/od-channels-status.json.sh
# → /opt/cachedeep/config/upstream-channels-status.json

# re-enable auto-disabled channels once upstream chat works again (cron */10)
sudo /opt/cachedeep/scripts/od-channel-health-reaper.sh
```

VPS copies under `/opt/cachedeep/scripts/` are authoritative for ops.
