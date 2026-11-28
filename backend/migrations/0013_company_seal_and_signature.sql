-- Migration 0013: Add company seal and authorized signature to companies table
ALTER TABLE companies ADD COLUMN IF NOT EXISTS company_seal_url TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS authorized_signature_url TEXT;
