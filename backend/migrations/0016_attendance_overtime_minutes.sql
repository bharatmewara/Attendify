-- Migration 0016: Add overtime_minutes column to attendance_records

ALTER TABLE attendance_records
  ADD COLUMN IF NOT EXISTS overtime_minutes INTEGER NOT NULL DEFAULT 0;

COMMENT ON COLUMN attendance_records.overtime_minutes IS
  'Approved overtime minutes earned for this attendance record based on shift overtime threshold.';
