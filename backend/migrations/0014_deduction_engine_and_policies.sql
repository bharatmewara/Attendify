-- Migration 0014: Complete Salary Deduction Engine, Policy Control,
-- Shift-Based Attendance Rules, Leave/LWP/Sandwich Integration,
-- Loans & Advances, Statutory Settings (PF/ESI/PT/TDS), and Transparent Deduction Ledger.

-- 1. Expand supported HRMS roles cleanly (preserving all existing roles)
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN (
    'super_admin',
    'company_admin',
    'hr_manager',
    'hr_admin',
    'payroll_admin',
    'finance',
    'manager',
    'auditor',
    'employee'
  ));

-- 2. Shift-based Attendance & Penalty Configuration
ALTER TABLE shifts
  ADD COLUMN IF NOT EXISTS shift_type VARCHAR(24) NOT NULL DEFAULT 'fixed',
  ADD COLUMN IF NOT EXISTS weekly_off_days JSONB NOT NULL DEFAULT '["Saturday","Sunday"]',
  ADD COLUMN IF NOT EXISTS overtime_eligible BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS overtime_threshold_hours NUMERIC(5,2) NOT NULL DEFAULT 8.0,
  ADD COLUMN IF NOT EXISTS overtime_approval_required BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS late_rule_config JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS early_leave_rule_config JSONB NOT NULL DEFAULT '{}';

ALTER TABLE shifts DROP CONSTRAINT IF EXISTS shifts_shift_type_check;
ALTER TABLE shifts ADD CONSTRAINT shifts_shift_type_check
  CHECK (shift_type IN ('fixed', 'flexible', 'overnight', 'rotational'));

-- Ensure attendance_records has complete audit & early-exit columns
ALTER TABLE attendance_records
  ADD COLUMN IF NOT EXISTS early_leave_minutes INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_early_exit BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS overtime_approved BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS policy_notes TEXT;

-- 3. Leave Types & Requests (Accrual, Encashment, Advance, Backdated, Sandwich)
ALTER TABLE leave_types
  ADD COLUMN IF NOT EXISTS accrual_frequency VARCHAR(24) NOT NULL DEFAULT 'yearly',
  ADD COLUMN IF NOT EXISTS max_accumulation NUMERIC(6,2),
  ADD COLUMN IF NOT EXISTS encashment_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS allow_advance_leave BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS allow_backdated_leave BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS sandwich_policy_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS requires_approval BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE leave_requests
  ADD COLUMN IF NOT EXISTS sandwich_days NUMERIC(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS charged_days NUMERIC(5,2);

-- 4. Extended Company Payroll & Attendance Deduction Rules
ALTER TABLE payroll_settings
  ADD COLUMN IF NOT EXISTS lwp_salary_basis VARCHAR(32) NOT NULL DEFAULT 'gross',
  ADD COLUMN IF NOT EXISTS lwp_divisor_type VARCHAR(32) NOT NULL DEFAULT 'working_days',
  ADD COLUMN IF NOT EXISTS lwp_custom_divisor INTEGER NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS lwp_fixed_daily_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS absent_deduction_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS absent_deduction_basis VARCHAR(32) NOT NULL DEFAULT 'gross',
  ADD COLUMN IF NOT EXISTS absent_requires_approval BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS absent_max_monthly_amount NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS half_day_deduction_pct NUMERIC(6,2) NOT NULL DEFAULT 50.00,
  ADD COLUMN IF NOT EXISTS half_day_deduction_basis VARCHAR(32) NOT NULL DEFAULT 'gross',
  ADD COLUMN IF NOT EXISTS half_day_auto_apply BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS half_day_requires_approval BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS half_day_max_monthly_count INTEGER,
  ADD COLUMN IF NOT EXISTS unauthorized_absence_policy JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS late_policy_config JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS early_leave_policy_config JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS sandwich_policy_enabled BOOLEAN NOT NULL DEFAULT FALSE;

-- 5. Enhance deduction_policies for all 11 calculation types & full targeting
ALTER TABLE deduction_policies DROP CONSTRAINT IF EXISTS deduction_policies_calculation_type_check;
ALTER TABLE deduction_policies ADD CONSTRAINT deduction_policies_calculation_type_check
  CHECK (calculation_type IN (
    'fixed',
    'percentage_basic',
    'percentage_gross',
    'percentage_eligible',
    'per_day',
    'per_hour',
    'half_day',
    'full_day',
    'per_occurrence',
    'emi',
    'formula'
  ));

ALTER TABLE deduction_policies
  ADD COLUMN IF NOT EXISTS designation_ids INTEGER[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS employee_group VARCHAR(64),
  ADD COLUMN IF NOT EXISTS formula_expression TEXT,
  ADD COLUMN IF NOT EXISTS eligible_component_codes TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS statutory_type VARCHAR(24),
  ADD COLUMN IF NOT EXISTS statutory_config JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS rule_config JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS one_time_applied_cycle_id INTEGER REFERENCES payroll_cycles(id);

-- 6. Employee Loans & Repayments
CREATE TABLE IF NOT EXISTS employee_loans (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  loan_reference VARCHAR(60),
  loan_type VARCHAR(60) NOT NULL DEFAULT 'personal',
  principal_amount NUMERIC(14,2) NOT NULL CHECK (principal_amount > 0),
  interest_rate NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (interest_rate >= 0),
  total_repayable NUMERIC(14,2) NOT NULL CHECK (total_repayable > 0),
  emi_amount NUMERIC(14,2) NOT NULL CHECK (emi_amount > 0),
  emi_count INTEGER NOT NULL CHECK (emi_count > 0),
  paid_emis INTEGER NOT NULL DEFAULT 0,
  outstanding_balance NUMERIC(14,2) NOT NULL CHECK (outstanding_balance >= 0),
  loan_start_date DATE NOT NULL,
  recovery_start_month INTEGER NOT NULL CHECK (recovery_start_month BETWEEN 1 AND 12),
  recovery_start_year INTEGER NOT NULL,
  recovery_end_month INTEGER,
  recovery_end_year INTEGER,
  status VARCHAR(24) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'closed', 'cancelled')),
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employee_loans_company_emp ON employee_loans(company_id, employee_id, status);

CREATE TABLE IF NOT EXISTS loan_repayments (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  loan_id INTEGER NOT NULL REFERENCES employee_loans(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  cycle_id INTEGER REFERENCES payroll_cycles(id) ON DELETE SET NULL,
  run_item_id INTEGER REFERENCES payroll_run_items(id) ON DELETE SET NULL,
  repayment_month INTEGER,
  repayment_year INTEGER,
  amount NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  repayment_type VARCHAR(24) NOT NULL DEFAULT 'payroll_emi'
    CHECK (repayment_type IN ('payroll_emi', 'early_closure', 'manual_payment')),
  status VARCHAR(24) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'deducted', 'reversed')),
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_loan_repayment_per_cycle
  ON loan_repayments(loan_id, cycle_id)
  WHERE cycle_id IS NOT NULL AND status <> 'reversed';

-- 7. Salary Advances & Recoveries
CREATE TABLE IF NOT EXISTS salary_advances (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  advance_reference VARCHAR(60),
  advance_amount NUMERIC(14,2) NOT NULL CHECK (advance_amount > 0),
  approval_date DATE NOT NULL,
  recovery_schedule VARCHAR(24) NOT NULL DEFAULT 'single'
    CHECK (recovery_schedule IN ('single', 'installments')),
  installment_amount NUMERIC(14,2) NOT NULL CHECK (installment_amount > 0),
  outstanding_amount NUMERIC(14,2) NOT NULL CHECK (outstanding_amount >= 0),
  recovery_start_month INTEGER NOT NULL CHECK (recovery_start_month BETWEEN 1 AND 12),
  recovery_start_year INTEGER NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'recovered', 'cancelled')),
  notes TEXT,
  approved_by INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_salary_advances_company_emp ON salary_advances(company_id, employee_id, status);

CREATE TABLE IF NOT EXISTS advance_recoveries (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  advance_id INTEGER NOT NULL REFERENCES salary_advances(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  cycle_id INTEGER REFERENCES payroll_cycles(id) ON DELETE SET NULL,
  run_item_id INTEGER REFERENCES payroll_run_items(id) ON DELETE SET NULL,
  recovery_month INTEGER,
  recovery_year INTEGER,
  amount NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  status VARCHAR(24) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'deducted', 'reversed')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_advance_recovery_per_cycle
  ON advance_recoveries(advance_id, cycle_id)
  WHERE cycle_id IS NOT NULL AND status <> 'reversed';

-- 8. Indian Statutory Settings (PF, ESI, PT, TDS) & Employee Tax Declarations
CREATE TABLE IF NOT EXISTS company_statutory_settings (
  company_id INTEGER PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  pf_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  pf_employee_rate NUMERIC(5,2) NOT NULL DEFAULT 12.00 CHECK (pf_employee_rate BETWEEN 0 AND 25),
  pf_employer_rate NUMERIC(5,2) NOT NULL DEFAULT 12.00 CHECK (pf_employer_rate BETWEEN 0 AND 25),
  pf_wage_ceiling NUMERIC(12,2) NOT NULL DEFAULT 15000.00 CHECK (pf_wage_ceiling >= 0),
  pf_cap_at_ceiling BOOLEAN NOT NULL DEFAULT TRUE,
  pf_salary_basis VARCHAR(32) NOT NULL DEFAULT 'basic',
  pf_effective_from DATE NOT NULL DEFAULT '2024-04-01',

  esi_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  esi_employee_rate NUMERIC(5,2) NOT NULL DEFAULT 0.75 CHECK (esi_employee_rate BETWEEN 0 AND 10),
  esi_employer_rate NUMERIC(5,2) NOT NULL DEFAULT 3.25 CHECK (esi_employer_rate BETWEEN 0 AND 10),
  esi_wage_threshold NUMERIC(12,2) NOT NULL DEFAULT 21000.00 CHECK (esi_wage_threshold >= 0),
  esi_salary_basis VARCHAR(32) NOT NULL DEFAULT 'gross',
  esi_effective_from DATE NOT NULL DEFAULT '2024-04-01',

  pt_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  pt_state VARCHAR(64) NOT NULL DEFAULT 'Maharashtra',
  pt_slabs JSONB NOT NULL DEFAULT '[{"min":0,"max":7500,"tax":0},{"min":7501,"max":10000,"tax":175},{"min":10001,"max":null,"tax":200,"feb_tax":300}]',
  pt_effective_from DATE NOT NULL DEFAULT '2024-04-01',

  tds_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  tds_default_regime VARCHAR(16) NOT NULL DEFAULT 'new' CHECK (tds_default_regime IN ('new', 'old')),
  tds_standard_deduction_new NUMERIC(12,2) NOT NULL DEFAULT 75000.00,
  tds_standard_deduction_old NUMERIC(12,2) NOT NULL DEFAULT 50000.00,
  tds_cess_rate NUMERIC(5,2) NOT NULL DEFAULT 4.00,
  tds_effective_from DATE NOT NULL DEFAULT '2024-04-01',

  updated_by INTEGER REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS employee_tax_declarations (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  financial_year VARCHAR(16) NOT NULL,
  tax_regime VARCHAR(16) NOT NULL DEFAULT 'new' CHECK (tax_regime IN ('new', 'old')),
  section_80c NUMERIC(12,2) NOT NULL DEFAULT 0,
  section_80d NUMERIC(12,2) NOT NULL DEFAULT 0,
  hra_exemption NUMERIC(12,2) NOT NULL DEFAULT 0,
  other_exemptions NUMERIC(12,2) NOT NULL DEFAULT 0,
  previous_employer_income NUMERIC(12,2) NOT NULL DEFAULT 0,
  previous_tds_paid NUMERIC(12,2) NOT NULL DEFAULT 0,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by INTEGER REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (employee_id, financial_year)
);

-- 9. Payroll Lifecycle Statuses + Adjustments Before/After + Transparent Deduction Ledger
ALTER TABLE payroll_cycles DROP CONSTRAINT IF EXISTS payroll_cycles_status_check;
ALTER TABLE payroll_cycles ADD CONSTRAINT payroll_cycles_status_check
  CHECK (status IN ('draft', 'processing', 'calculated', 'pending_review', 'approved', 'published', 'paid', 'reversed', 'cancelled'));

ALTER TABLE payroll_run_items DROP CONSTRAINT IF EXISTS payroll_run_items_status_check;
ALTER TABLE payroll_run_items ADD CONSTRAINT payroll_run_items_status_check
  CHECK (status IN ('draft', 'calculated', 'pending_review', 'approved', 'published', 'paid', 'reversed', 'cancelled'));

ALTER TABLE payroll_run_items
  ADD COLUMN IF NOT EXISTS employer_contributions_snapshot JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS reconciliation_snapshot JSONB NOT NULL DEFAULT '{}';

ALTER TABLE payroll_adjustments
  ADD COLUMN IF NOT EXISTS category VARCHAR(32) DEFAULT 'other',
  ADD COLUMN IF NOT EXISTS before_value NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS after_value NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS approved_by INTEGER REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS approval_status VARCHAR(24) DEFAULT 'approved';

CREATE TABLE IF NOT EXISTS payroll_deduction_ledger (
  id BIGSERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  cycle_id INTEGER NOT NULL REFERENCES payroll_cycles(id) ON DELETE CASCADE,
  run_item_id INTEGER NOT NULL REFERENCES payroll_run_items(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  policy_id BIGINT REFERENCES deduction_policies(id) ON DELETE SET NULL,
  deduction_code VARCHAR(64) NOT NULL,
  deduction_name VARCHAR(150) NOT NULL,
  category VARCHAR(32) NOT NULL,
  calculation_type VARCHAR(32) NOT NULL,
  original_basis_amount NUMERIC(14,2) DEFAULT 0,
  rate_or_value NUMERIC(14,4) DEFAULT 0,
  units_or_occurrences NUMERIC(10,2) DEFAULT 0,
  divisor INTEGER,
  formula_text TEXT,
  explanation TEXT,
  calculated_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  max_limit NUMERIC(14,2),
  source_type VARCHAR(32) NOT NULL,
  source_id BIGINT,
  source_ref_key VARCHAR(120) NOT NULL,
  approval_status VARCHAR(24) DEFAULT 'approved',
  approved_by INTEGER REFERENCES users(id),
  is_employer_only BOOLEAN NOT NULL DEFAULT FALSE,
  payroll_month INTEGER NOT NULL,
  payroll_year INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_deduction_ledger_source
  ON payroll_deduction_ledger(run_item_id, source_ref_key);

CREATE INDEX IF NOT EXISTS idx_deduction_ledger_cycle_emp
  ON payroll_deduction_ledger(cycle_id, employee_id);
