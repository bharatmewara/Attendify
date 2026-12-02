import express from 'express';
import { query } from '../db.js';
import { authenticate, authorize, ROLE_GROUPS, requireCompanyContext, tenantIsolation } from '../middleware/auth.middleware.js';
import { validateShiftThresholds } from '../utils/shiftAttendancePolicy.js';

const router = express.Router();
const normalizeOptionalTime = (value) => {
  const normalized = String(value ?? '').trim();
  return normalized || null;
};

// Get all shifts
router.get('/', authenticate, tenantIsolation, async (req, res) => {
  try {
    const result = await query(
      'SELECT * FROM shifts WHERE ($1::int IS NULL OR company_id = $1) AND is_active = true ORDER BY name',
      [req.companyId]
    );
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Create shift
router.post('/', authenticate, authorize(...ROLE_GROUPS.HR_POLICY_EDITORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const {
    name, start_time, end_time, working_days, grace_period_minutes,
    late_penalty_per_minute = 0, early_leave_penalty_per_minute = 0,
    min_hours_full_day = 8.0, min_hours_half_day = 4.0, max_punch_in_time,
    late_threshold_for_hl_minutes,
    min_hours_absent = 4.0, break_duration_minutes = 0,
    shift_type = 'fixed',
    weekly_off_days = ['Saturday', 'Sunday'],
    overtime_eligible = false,
    overtime_threshold_hours = 8.0,
    overtime_approval_required = true,
    late_rule_config = {},
    early_leave_rule_config = {},
  } = req.body;

  const thresholdError = validateShiftThresholds({
    start_time,
    end_time,
    shift_type,
    min_hours_full_day,
    min_hours_half_day,
    min_hours_absent,
    break_duration_minutes,
  });
  if (thresholdError) {
    return res.status(400).json({ message: thresholdError });
  }

  try {
    const result = await query(
      `INSERT INTO shifts (
        company_id, name, start_time, end_time, working_days, grace_period_minutes,
        late_penalty_per_minute, early_leave_penalty_per_minute,
        min_hours_full_day, min_hours_half_day, max_punch_in_time,
        late_threshold_for_hl_minutes, min_hours_absent, break_duration_minutes,
        shift_type, weekly_off_days, overtime_eligible, overtime_threshold_hours,
        overtime_approval_required, late_rule_config, early_leave_rule_config
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
      RETURNING *`,
      [
        req.companyId, name, start_time, end_time, JSON.stringify(working_days || []), Number(grace_period_minutes || 0),
        Number(late_penalty_per_minute || 0), Number(early_leave_penalty_per_minute || 0),
        Number(min_hours_full_day || 8.0), Number(min_hours_half_day || 4.0), normalizeOptionalTime(max_punch_in_time),
        late_threshold_for_hl_minutes ? Number(late_threshold_for_hl_minutes) : null,
        Number(min_hours_absent), Number(break_duration_minutes ?? 0),
        shift_type || 'fixed',
        JSON.stringify(weekly_off_days || []),
        Boolean(overtime_eligible),
        Number(overtime_threshold_hours || min_hours_full_day || 8.0),
        overtime_approval_required !== false,
        JSON.stringify(late_rule_config || {}),
        JSON.stringify(early_leave_rule_config || {}),
      ]
    );

    res.status(201).json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Update shift
router.put('/:id', authenticate, authorize(...ROLE_GROUPS.HR_POLICY_EDITORS), tenantIsolation, async (req, res) => {
  const { id } = req.params;
  const {
    name, start_time, end_time, working_days, grace_period_minutes,
    late_penalty_per_minute = 0, early_leave_penalty_per_minute = 0, is_active = true,
    min_hours_full_day = 8.0, min_hours_half_day = 4.0, max_punch_in_time,
    late_threshold_for_hl_minutes,
    min_hours_absent = 4.0, break_duration_minutes = 0,
    shift_type = 'fixed',
    weekly_off_days = ['Saturday', 'Sunday'],
    overtime_eligible = false,
    overtime_threshold_hours = 8.0,
    overtime_approval_required = true,
    late_rule_config = {},
    early_leave_rule_config = {},
  } = req.body;

  const thresholdError = validateShiftThresholds({
    start_time,
    end_time,
    shift_type,
    min_hours_full_day,
    min_hours_half_day,
    min_hours_absent,
    break_duration_minutes,
  });
  if (thresholdError) {
    return res.status(400).json({ message: thresholdError });
  }

  try {
    const result = await query(
      `UPDATE shifts
       SET name = $1, start_time = $2, end_time = $3, working_days = $4, grace_period_minutes = $5,
           late_penalty_per_minute = $6, early_leave_penalty_per_minute = $7, is_active = $8,
           min_hours_full_day = $9, min_hours_half_day = $10, max_punch_in_time = $11,
           late_threshold_for_hl_minutes = $12, min_hours_absent = $13, break_duration_minutes = $14,
           shift_type = $15, weekly_off_days = $16, overtime_eligible = $17, overtime_threshold_hours = $18,
           overtime_approval_required = $19, late_rule_config = $20, early_leave_rule_config = $21
       WHERE id = $22::int AND ($23::int IS NULL OR company_id = $23::int)
       RETURNING *`,
      [
        name, start_time, end_time, JSON.stringify(working_days || []), Number(grace_period_minutes || 0),
        Number(late_penalty_per_minute || 0), Number(early_leave_penalty_per_minute || 0), Boolean(is_active),
        Number(min_hours_full_day), Number(min_hours_half_day), normalizeOptionalTime(max_punch_in_time),
        late_threshold_for_hl_minutes !== undefined ? (late_threshold_for_hl_minutes ? Number(late_threshold_for_hl_minutes) : null) : null,
        Number(min_hours_absent), Number(break_duration_minutes ?? 0),
        shift_type || 'fixed',
        JSON.stringify(weekly_off_days || []),
        Boolean(overtime_eligible),
        Number(overtime_threshold_hours || min_hours_full_day || 8.0),
        overtime_approval_required !== false,
        JSON.stringify(late_rule_config || {}),
        JSON.stringify(early_leave_rule_config || {}),
        id, req.companyId
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Shift not found' });
    }

    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Assign shift to employee
router.post('/assign', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, async (req, res) => {
  const { employee_id, shift_id, effective_from, effective_to } = req.body;

  try {
    // End previous shift assignment
    await query(
      'UPDATE employee_shifts SET effective_to = $1 WHERE employee_id = $2 AND effective_to IS NULL',
      [effective_from, employee_id]
    );

    const result = await query(
      `INSERT INTO employee_shifts (employee_id, shift_id, effective_from, effective_to)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [employee_id, shift_id, effective_from, normalizeOptionalTime(effective_to)]
    );

    res.status(201).json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Get employee shift
router.get('/employee/:employeeId', authenticate, tenantIsolation, async (req, res) => {
  try {
    const result = await query(
      `SELECT es.*, s.name, s.start_time, s.end_time, s.working_days, s.grace_period_minutes
       FROM employee_shifts es
       JOIN shifts s ON es.shift_id = s.id
       WHERE es.employee_id = $1 AND (es.effective_to IS NULL OR es.effective_to >= CURRENT_DATE)
       ORDER BY es.effective_from DESC
       LIMIT 1`,
      [req.params.employeeId]
    );

    res.json(result.rows[0] || null);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Delete shift
router.delete('/:id', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, async (req, res) => {
  try {
    const result = await query(
      'DELETE FROM shifts WHERE id = $1 AND ($2::int IS NULL OR company_id = $2) RETURNING id',
      [req.params.id, req.companyId]
    );
    if (result.rows.length === 0) return res.status(404).json({ message: 'Shift not found' });
    res.json({ message: 'Shift deleted' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

export default router;
