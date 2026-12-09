-- Migration 0019: Store optional per-assignment custom salary component breakdown
ALTER TABLE employee_salary_assignments
  ADD COLUMN IF NOT EXISTS component_overrides JSONB DEFAULT '[]'::jsonb;
