-- Migration 0012: Attendance Module Overhaul (HR One style, On Duty support, Regularization types, and Status updates)

-- 1. Update status check constraint on attendance_records to support 'on_duty'
ALTER TABLE attendance_records DROP CONSTRAINT IF EXISTS attendance_records_status_check;
ALTER TABLE attendance_records ADD CONSTRAINT attendance_records_status_check 
  CHECK (status IN ('present', 'absent', 'half_day', 'on_leave', 'on_duty', 'holiday', 'weekend', 'weekly_off'));

-- 2. Add extended fields to attendance_regularization_requests for AR types and On Duty (OD) workflows
ALTER TABLE attendance_regularization_requests 
  ADD COLUMN IF NOT EXISTS request_type VARCHAR(50) DEFAULT 'attendance_correction';

ALTER TABLE attendance_regularization_requests 
  ADD COLUMN IF NOT EXISTS od_location TEXT;

ALTER TABLE attendance_regularization_requests 
  ADD COLUMN IF NOT EXISTS od_purpose TEXT;

ALTER TABLE attendance_regularization_requests 
  ADD COLUMN IF NOT EXISTS is_half_day BOOLEAN DEFAULT FALSE;

ALTER TABLE attendance_regularization_requests 
  ADD COLUMN IF NOT EXISTS admin_remarks TEXT;

-- 3. Create index for faster querying by request_type
CREATE INDEX IF NOT EXISTS idx_attendance_regularization_type ON attendance_regularization_requests(request_type);
