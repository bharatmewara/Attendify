-- Migration 0017: Company Weekly Off Rules & Declared Week-Off / Working-Day Overrides

CREATE TABLE IF NOT EXISTS company_weekoff_rules (
  id              SERIAL PRIMARY KEY,
  company_id      INTEGER NOT NULL UNIQUE REFERENCES companies(id) ON DELETE CASCADE,
  weekly_off_days JSONB NOT NULL DEFAULT '["Sunday"]'::jsonb,
  saturday_policy VARCHAR(30) NOT NULL DEFAULT 'all_working',
  created_by      INTEGER REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_saturday_policy CHECK (
    saturday_policy IN ('all_working', 'all_off', '2nd_and_4th_off', '1st_and_3rd_off')
  )
);

CREATE TABLE IF NOT EXISTS company_weekoff_overrides (
  id            SERIAL PRIMARY KEY,
  company_id    INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  override_date DATE NOT NULL,
  day_type      VARCHAR(20) NOT NULL DEFAULT 'week_off',
  title         VARCHAR(150),
  notes         TEXT,
  created_by    INTEGER REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, override_date),
  CONSTRAINT chk_weekoff_override_type CHECK (day_type IN ('week_off', 'working_day'))
);

CREATE INDEX IF NOT EXISTS idx_weekoff_overrides_comp_date
  ON company_weekoff_overrides (company_id, override_date);
