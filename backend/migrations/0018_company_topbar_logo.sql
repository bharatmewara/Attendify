-- Migration 0018: Add wide topbar logo column to companies
ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS topbar_logo TEXT;
