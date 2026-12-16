-- Migration 0021: Track applied_from_date for incentive rule recalculation scope
ALTER TABLE company_incentive_rules
  ADD COLUMN IF NOT EXISTS applied_from_date DATE;
