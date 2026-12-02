-- Configurable deduction policies and explicit attendance thresholds.
ALTER TABLE shifts DROP CONSTRAINT IF EXISTS shifts_attendance_thresholds_valid;
ALTER TABLE shifts
  ADD COLUMN IF NOT EXISTS min_hours_absent NUMERIC(5,2) NOT NULL DEFAULT 4,
  ADD COLUMN IF NOT EXISTS break_duration_minutes INTEGER NOT NULL DEFAULT 0;

UPDATE shifts SET min_hours_absent = min_hours_half_day WHERE min_hours_absent = 0;

ALTER TABLE shifts
  ADD CONSTRAINT shifts_attendance_thresholds_valid
  CHECK (min_hours_full_day >= min_hours_half_day
    AND min_hours_full_day >= min_hours_absent
    AND min_hours_absent >= 0
    AND break_duration_minutes >= 0) NOT VALID;

CREATE TABLE IF NOT EXISTS deduction_policies (
  id BIGSERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  description TEXT,
  category VARCHAR(24) NOT NULL CHECK (category IN ('attendance','leave','statutory','loan','advance','other')),
  calculation_type VARCHAR(24) NOT NULL CHECK (calculation_type IN ('fixed','percentage_basic','percentage_gross','per_day','per_hour','half_day','full_day','per_occurrence','emi')),
  calculation_value NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (calculation_value >= 0),
  effective_from DATE NOT NULL,
  effective_to DATE,
  max_monthly_amount NUMERIC(14,2),
  frequency VARCHAR(16) NOT NULL DEFAULT 'monthly' CHECK (frequency IN ('monthly','per_event','one_time')),
  automatic BOOLEAN NOT NULL DEFAULT TRUE,
  approval_required BOOLEAN NOT NULL DEFAULT FALSE,
  employee_ids INTEGER[] NOT NULL DEFAULT '{}',
  department_ids INTEGER[] NOT NULL DEFAULT '{}',
  priority INTEGER NOT NULL DEFAULT 100,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CHECK (max_monthly_amount IS NULL OR max_monthly_amount >= 0)
);

CREATE INDEX IF NOT EXISTS idx_deduction_policies_company_active
  ON deduction_policies(company_id, is_active, effective_from, priority);

CREATE TABLE IF NOT EXISTS deduction_policy_audit (
  id BIGSERIAL PRIMARY KEY,
  policy_id BIGINT NOT NULL REFERENCES deduction_policies(id),
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  actor_id INTEGER REFERENCES users(id),
  action VARCHAR(24) NOT NULL,
  before_values JSONB,
  after_values JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
