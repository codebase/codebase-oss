-- PolyVibe Credit System Schema
-- Run: psql polyvibe_credits -f schema.sql

-- Plans/tiers
CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price_cents INT NOT NULL,
  any_model_builds INT NOT NULL,
  cheap_builds INT NOT NULL,
  monthly_credits INT NOT NULL
);

-- Seed plans
INSERT INTO plans (id, name, price_cents, any_model_builds, cheap_builds, monthly_credits) VALUES
  ('free',       'Free',       0,    3,   15, 200),
  ('agent_pass', 'Agent Pass', 500,  30,  50, 1500),
  ('starter',    'Starter',    1200, 100, 100, 4000),
  ('builder',    'Builder',    2500, 300, 200, 10000),
  ('pro',        'Pro',        4900, -1,  0,   25000)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  price_cents = EXCLUDED.price_cents,
  any_model_builds = EXCLUDED.any_model_builds,
  cheap_builds = EXCLUDED.cheap_builds,
  monthly_credits = EXCLUDED.monthly_credits;

-- User credit accounts
CREATE TABLE IF NOT EXISTS user_credits (
  user_id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL DEFAULT 'free' REFERENCES plans(id),
  credits_remaining INT NOT NULL DEFAULT 200,
  any_builds_remaining INT NOT NULL DEFAULT 3,
  cheap_builds_remaining INT NOT NULL DEFAULT 15,
  period_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  period_end TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 days'),
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- Usage log (append-only ledger)
CREATE TABLE IF NOT EXISTS usage_log (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  model TEXT NOT NULL,
  provider TEXT NOT NULL,
  input_tokens INT NOT NULL,
  output_tokens INT NOT NULL,
  cost_microdollars INT NOT NULL,
  credits_charged INT NOT NULL,
  build_type TEXT NOT NULL,
  is_cheap_model BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_usage_user ON usage_log(user_id);
CREATE INDEX IF NOT EXISTS idx_usage_session ON usage_log(session_id);
CREATE INDEX IF NOT EXISTS idx_usage_created ON usage_log(created_at);

-- Model pricing (source of truth for credit calculation)
CREATE TABLE IF NOT EXISTS model_pricing (
  model_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  input_cost_per_mtok NUMERIC(10,4) NOT NULL,
  output_cost_per_mtok NUMERIC(10,4) NOT NULL,
  is_cheap BOOLEAN NOT NULL DEFAULT false,
  is_free BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- Seed model pricing
INSERT INTO model_pricing (model_id, provider, input_cost_per_mtok, output_cost_per_mtok, is_cheap, is_free) VALUES
  -- Free
  ('glm-4.7-flash',          'zhipu',     0.15,   0.60,   true,  false),
  -- Cheap
  ('gpt-4.1-nano',           'openai',    0.10,   0.40,   true,  false),
  ('openai/gpt-oss-120b',    'groq',      0.15,   0.60,   true,  false),
  ('MiniMax-M2.5',           'minimax',   0.30,   1.20,   true,  false),
  ('gpt-4.1-mini',           'openai',    0.40,   1.60,   true,  false),
  -- Medium
  ('gemini-3-flash-preview', 'google',    0.50,   3.00,   false, false),
  ('glm-4.7',                'zhipu',     0.60,   2.20,   false, false),
  ('MiniMax-M2.5-highspeed', 'minimax',   0.60,   2.40,   false, false),
  ('o4-mini',                'openai',    1.10,   4.40,   false, false),
  ('claude-haiku-4-5',       'anthropic', 1.00,   5.00,   false, false),
  -- Expensive
  ('gpt-5',                  'openai',    1.25,   10.00,  false, false),
  ('gpt-5.1',                'openai',    1.25,   10.00,  false, false),
  ('gpt-4.1',                'openai',    2.00,   8.00,   false, false),
  ('o3',                     'openai',    2.00,   8.00,   false, false),
  ('gemini-3-pro-preview',   'google',    2.00,   12.00,  false, false),
  ('gpt-5.2-codex',          'openai',    1.75,   14.00,  false, false),
  ('claude-sonnet-4-5',      'anthropic', 3.00,   15.00,  false, false),
  ('claude-opus-4-6',        'anthropic', 5.00,   25.00,  false, false)
ON CONFLICT (model_id) DO UPDATE SET
  provider = EXCLUDED.provider,
  input_cost_per_mtok = EXCLUDED.input_cost_per_mtok,
  output_cost_per_mtok = EXCLUDED.output_cost_per_mtok,
  is_cheap = EXCLUDED.is_cheap,
  is_free = EXCLUDED.is_free,
  updated_at = now();

-- Published projects (gallery)
CREATE TABLE IF NOT EXISTS published_projects (
  id TEXT PRIMARY KEY,                    -- reuses project uniqueId
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  original_prompt TEXT NOT NULL DEFAULT '',
  tags TEXT[] NOT NULL DEFAULT '{}',
  model TEXT,
  provider TEXT,
  source_project_dir TEXT NOT NULL,       -- path to original mutable project
  snapshot_dir TEXT NOT NULL,             -- path to frozen gallery copy
  is_published BOOLEAN NOT NULL DEFAULT true,
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  unpublished_at TIMESTAMPTZ,
  view_count INT NOT NULL DEFAULT 0,
  fork_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pub_active ON published_projects(is_published, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_pub_user ON published_projects(user_id);

-- Anonymous free turns (10 agent turns before auth required)
CREATE TABLE IF NOT EXISTS anonymous_turns (
  identifier TEXT PRIMARY KEY,
  turns_used INTEGER NOT NULL DEFAULT 0,
  first_used TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_anon_turns_last_used ON anonymous_turns(last_used);
