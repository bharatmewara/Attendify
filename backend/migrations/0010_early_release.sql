-- ====================================================================
-- Migration: 0010_early_release.sql
-- Description: Adds early release tracking to attendance records and
--              company-wide early release dates table.
-- ====================================================================

-- 1. Add is_early_release flag to attendance_records
ALTER TABLE attendance_records
ADD COLUMN IF NOT EXISTS is_early_release BOOLEAN DEFAULT FALSE;

-- 2. Create company_early_releases table for admin-declared early release days
CREATE TABLE IF NOT EXISTS company_early_releases (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  release_date DATE NOT NULL,
  reason TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(company_id, release_date)
);

CREATE INDEX IF NOT EXISTS idx_early_releases_comp_date ON company_early_releases(company_id, release_date);
