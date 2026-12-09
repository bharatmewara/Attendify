-- Migration 0015: Store employee reason when punching out before shift minimum working hours

ALTER TABLE attendance_records
  ADD COLUMN IF NOT EXISTS early_punch_out_reason TEXT;

COMMENT ON COLUMN attendance_records.early_punch_out_reason IS
  'Required reason provided by employee when punching out before configured shift min_hours_full_day.';
