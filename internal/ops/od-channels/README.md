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

## OpenDesign upstream ids (API-266)

Public / New API ability names stay `deepseek-v4.1-flash` and internal
`deepseek-v4.1-flash-eco`. Channel `model_mapping` sends:

| New API request model | OpenDesign upstream |
|-----------------------|---------------------|
| `deepseek-v4.1-flash` | `deepseek-v4.1-flash-1214` |
| `deepseek-v4.1-flash-eco` | `CD_OD_ECO_UPSTREAM_MODEL` (default legacy `deepseek-v4.1-flash-eco`; optional `deepseek-v4.1-flash-eco-1214`) |

The 2026-12-21 OpenDesign price table still lists both eco ids. Do not switch
eco until the live channel id is confirmed. The apply script writes mapping
only on channels whose `base_url` host contains `open-design`, and merges into
any existing mapping keys. Dry-run first:

```bash
# print mapping only
python3 internal/ops/od-channels/od-upstream-models.py --print-mapping

# inspect live DB without writing
sudo internal/ops/od-channels/apply-od-model-mapping.sh --dry-run

# write mapping (still no key print). Restart New API separately unless
# CD_OD_MAPPING_RESTART=1
sudo CD_OD_ECO_UPSTREAM_MODEL=deepseek-v4.1-flash-eco \
  internal/ops/od-channels/apply-od-model-mapping.sh --apply
```

Health reaper probes OpenDesign channels with `deepseek-v4.1-flash-1214`.
Other channel hosts keep `deepseek-v4.1-flash`.
