-- Migration 0011: Attendance HL (Half Leave) applied flag and late threshold
ALTER TABLE attendance_records
  ADD COLUMN IF NOT EXISTS hl_applied BOOLEAN DEFAULT FALSE;

ALTER TABLE shifts
  ADD COLUMN IF NOT EXISTS late_threshold_for_hl_minutes INTEGER;
