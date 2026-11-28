-- Invite Ladder DDL (frozen API-200 / Agent 1)
-- Target: Postgres-compatible. Phase 1 may mirror as JSON/SQLite with same fields & constraints.
-- No production deploy from this freeze.

BEGIN;

CREATE TABLE IF NOT EXISTS invite_code (
  id                BIGSERIAL PRIMARY KEY,
  code              TEXT NOT NULL,
  owner_user_id     TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  status            TEXT NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active', 'revoked', 'exhausted')),
  entropy_version   INT NOT NULL DEFAULT 1,
  CONSTRAINT invite_code_code_uq UNIQUE (code)
);

CREATE INDEX IF NOT EXISTS invite_code_owner_idx ON invite_code (owner_user_id);

CREATE TABLE IF NOT EXISTS invite_relation (
  id                BIGSERIAL PRIMARY KEY,
  invitee_id        TEXT NOT NULL,
  inviter_id        TEXT NOT NULL,
  code_id           BIGINT NOT NULL REFERENCES invite_code (id),
  bound_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  bind_source       TEXT NOT NULL
                      CHECK (bind_source IN ('register', 'bind_api', 'admin')),
  status            TEXT NOT NULL DEFAULT 'active'
                      CHECK (status IN ('pending_risk', 'active', 'revoked')),
  CONSTRAINT invite_relation_invitee_uq UNIQUE (invitee_id),
  CONSTRAINT invite_relation_no_self CHECK (invitee_id <> inviter_id)
);

CREATE INDEX IF NOT EXISTS invite_relation_inviter_idx
  ON invite_relation (inviter_id, status);

CREATE TABLE IF NOT EXISTS qualification_event (
  id                    BIGSERIAL PRIMARY KEY,
  invitee_id            TEXT NOT NULL,
  inviter_id            TEXT NOT NULL,
  order_id              TEXT NOT NULL,
  paid_deep_at_event    NUMERIC(18, 4) NOT NULL,
  at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  status                TEXT NOT NULL DEFAULT 'qualified'
                          CHECK (status IN ('qualified', 'frozen', 'revoked')),
  relation_id           BIGINT REFERENCES invite_relation (id),
  CONSTRAINT qualification_event_invitee_uq UNIQUE (invitee_id)
);

CREATE INDEX IF NOT EXISTS qualification_event_inviter_status_idx
  ON qualification_event (inviter_id, status);

CREATE INDEX IF NOT EXISTS qualification_event_order_idx
  ON qualification_event (order_id);

CREATE TABLE IF NOT EXISTS reward_ledger (
  id                    BIGSERIAL PRIMARY KEY,
  user_id               TEXT NOT NULL,
  amount_deep           NUMERIC(18, 4) NOT NULL CHECK (amount_deep > 0),
  reason                TEXT NOT NULL
                          CHECK (reason IN (
                            'invite_success_inviter',
                            'invite_success_invitee',
                            'invite_tier_3',
                            'invite_tier_5',
                            'invite_tier_10',
                            'invite_compensate'
                          )),
  relation_id           BIGINT REFERENCES invite_relation (id),
  qualification_id      BIGINT REFERENCES qualification_event (id),
  idempotency_key       TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending', 'posted', 'failed', 'frozen', 'reversed')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT reward_ledger_idem_uq UNIQUE (idempotency_key)
);

CREATE INDEX IF NOT EXISTS reward_ledger_user_idx ON reward_ledger (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS reward_ledger_status_idx ON reward_ledger (status);

CREATE TABLE IF NOT EXISTS tier_progress (
  inviter_id            TEXT PRIMARY KEY,
  success_count         INT NOT NULL DEFAULT 0 CHECK (success_count >= 0),
  tier_3_at             TIMESTAMPTZ,
  tier_5_at             TIMESTAMPTZ,
  tier_10_at            TIMESTAMPTZ,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Lifetime-once semantics: timestamps stay set even if success_count later drops.

CREATE TABLE IF NOT EXISTS idempotency_key (
  key                   TEXT PRIMARY KEY,
  namespace             TEXT NOT NULL,
  response_hash         TEXT,
  request_hash          TEXT,
  status                TEXT NOT NULL DEFAULT 'claimed'
                          CHECK (status IN ('claimed', 'completed')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at          TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idempotency_key_ns_idx ON idempotency_key (namespace, created_at DESC);

CREATE TABLE IF NOT EXISTS outbox_event (
  id                    BIGSERIAL PRIMARY KEY,
  type                  TEXT NOT NULL,
  payload               JSONB NOT NULL,
  status                TEXT NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending', 'done', 'dead')),
  attempts              INT NOT NULL DEFAULT 0,
  next_run_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS outbox_event_poll_idx
  ON outbox_event (status, next_run_at)
  WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS risk_decision (
  id                    BIGSERIAL PRIMARY KEY,
  subject               TEXT NOT NULL,
  action                TEXT NOT NULL
                          CHECK (action IN ('bind', 'qualify', 'payout', 'revoke')),
  score                 NUMERIC(8, 4),
  reasons               JSONB NOT NULL DEFAULT '[]'::jsonb,
  decision              TEXT NOT NULL
                          CHECK (decision IN ('allow', 'deny', 'delay', 'review')),
  at                    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS risk_decision_subject_idx ON risk_decision (subject, at DESC);

CREATE TABLE IF NOT EXISTS audit_log (
  id                    BIGSERIAL PRIMARY KEY,
  actor                 TEXT NOT NULL,
  action                TEXT NOT NULL,
  target                TEXT NOT NULL,
  before                JSONB,
  after                 JSONB,
  at                    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_log_target_idx ON audit_log (target, at DESC);

-- Program config (single-row logical document; Phase 1 may be invite-program.json)
CREATE TABLE IF NOT EXISTS invite_program_config (
  id                    INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  success_min_deep      INT NOT NULL DEFAULT 30,
  per_friend_inviter_deep INT NOT NULL DEFAULT 5,
  per_friend_invitee_deep INT NOT NULL DEFAULT 5,
  tier_3_deep           INT NOT NULL DEFAULT 10,
  tier_5_deep           INT NOT NULL DEFAULT 20,
  tier_10_deep          INT NOT NULL DEFAULT 50,
  hit_card_enabled      BOOLEAN NOT NULL DEFAULT FALSE, -- Kyle lock D3
  rewards_enabled       BOOLEAN NOT NULL DEFAULT TRUE,
  daily_success_cap_per_inviter INT NOT NULL DEFAULT 5,
  organic_first_topup_bonus_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO invite_program_config (id) VALUES (1)
  ON CONFLICT (id) DO NOTHING;

COMMIT;
)
