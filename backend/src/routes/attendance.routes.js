import express from 'express';
import { query } from '../db.js';
import { authenticate, authorize, requireCompanyContext, tenantIsolation } from '../middleware/auth.middleware.js';
import { logAudit } from '../utils/audit.js';
import { enforceOfficePunchIpForEmployee, isCompanyIpAllowedByPolicy } from '../middleware/networkPolicy.js';
import { getClientIp } from '../utils/network.js';
import { autoMarkAbsent } from '../utils/attendanceHelper.js';
import { sendEmail } from '../utils/email.js';
import {
  calculateNetWorkingHours as getNetHours,
  resolveAttendanceStatusFromShift,
  evaluateEarlyLeavePolicy,
  evaluateOvertimeFromHours,
  evaluateEarlyPunchOutRequirement,
  shouldNotifyAdminOnEarlyPunchOut,
} from '../utils/shiftAttendancePolicy.js';
import {
  getAttendanceSummaryService,
  getDayWiseGroupedAttendanceService,
  autoMarkAbsentService,
} from '../services/attendanceCalculationService.js';
import { loadCompanyWeekoffConfig, evaluateDateWeekoff } from '../utils/weekoffHelper.js';

const router = express.Router();
const ATTENDANCE_TZ_OFFSET = process.env.ATTENDANCE_TZ_OFFSET || '+05:30';

const normalizeRecipients = (raw) =>
  String(raw || '')
    .split(/[,\n;]+/)
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);

const getCompanyAdminEmails = async (companyId) => {
  const recipients = new Set();

  const companyResult = await query(
    `SELECT email, notification_emails
     FROM companies
     WHERE id = $1::int
     LIMIT 1`,
    [companyId],
  );
  const company = companyResult.rows[0] || {};
  normalizeRecipients(company.email).forEach((email) => recipients.add(email));
  normalizeRecipients(company.notification_emails).forEach((email) => recipients.add(email));

  const adminResult = await query(
    `SELECT email
     FROM users
     WHERE company_id = $1
       AND role IN ('company_admin', 'super_admin')
       AND is_active = true`,
    [companyId],
  );
  adminResult.rows.forEach((row) => normalizeRecipients(row.email).forEach((email) => recipients.add(email)));

  return Array.from(recipients).join(',');
};

const getDateKeyInOffset = (date = new Date(), offset = ATTENDANCE_TZ_OFFSET) => {
  const match = String(offset).trim().match(/^([+-])(\d{2}):(\d{2})$/);
  if (!match) {
    return date.toISOString().split('T')[0];
  }

  const [, sign, hh, mm] = match;
  const offsetMinutes = (Number(hh) * 60 + Number(mm)) * (sign === '+' ? 1 : -1);
  const shifted = new Date(date.getTime() + (offsetMinutes * 60 * 1000));
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const normalizeWorkDate = (value) => {
  if (!value) return null;
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  const raw = String(value).trim();
  const isoMatch = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  return raw;
};

const combineDateTime = (workDate, time) => {
  if (!workDate || !time) return null;
  const normalizedDate = normalizeWorkDate(workDate);
  const normalizedTime = String(time).trim().replace(/\.\d+$/, '');
  const timeParts = normalizedTime.split(':');
  const hh = String(timeParts[0] || '00').padStart(2, '0');
  const mi = String(timeParts[1] || '00').padStart(2, '0');
  const ss = String(timeParts[2] || '00').padStart(2, '0');
  const dateTimeStr = `${normalizedDate}T${hh}:${mi}:${ss}${ATTENDANCE_TZ_OFFSET}`;
  const date = new Date(dateTimeStr);
  return isNaN(date.getTime()) ? null : date;
};

const getShiftForWorkDate = async (employeeId, workDate, companyId = null) => {
  const result = await query(
    `SELECT s.*
     FROM employee_shifts es
     JOIN shifts s ON es.shift_id = s.id
     WHERE es.employee_id = $1::int
       AND es.effective_from <= $2::date
       AND (es.effective_to IS NULL OR es.effective_to >= $2::date)
     ORDER BY es.effective_from DESC
     LIMIT 1`,
    [employeeId, workDate],
  );

  if (result.rows[0]) return result.rows[0];
  if (!companyId) return null;

  const fallback = await query(
    `SELECT *
     FROM shifts
     WHERE company_id = $1::int
       AND is_active = TRUE
     ORDER BY id DESC
     LIMIT 1`,
    [companyId],
  );

  return fallback.rows[0] || null;
};

const isDateEarlyRelease = async (companyId, workDate) => {
  try {
    const res = await query(
      `SELECT id, release_date, reason FROM company_early_releases
       WHERE company_id = $1::int AND release_date = $2::date
       LIMIT 1`,
      [companyId, workDate],
    );
    return res.rows[0] || null;
  } catch (err) {
    return null;
  }
};

const syncApprovedRegularizations = async (companyId, employeeId, startDate, endDate) => {
  const params = [companyId, startDate, endDate];
  let employeeFilterSql = '';

  if (employeeId) {
    params.push(employeeId);
    employeeFilterSql = ` AND arr.employee_id = $4::int`;
  }

  const requestsResult = await query(
    `SELECT arr.*
     FROM attendance_regularization_requests arr
     WHERE ($1::int IS NULL OR arr.company_id = $1::int)
       AND arr.status = 'approved'
       AND arr.work_date >= $2::date
       AND arr.work_date <= $3::date
       ${employeeFilterSql}
     ORDER BY arr.work_date ASC, arr.id ASC`,
    params,
  );

  for (const regularization of requestsResult.rows) {
    const normalizedWorkDate = normalizeWorkDate(regularization.work_date);
    const punchInAt = regularization.punch_in_time ? combineDateTime(normalizedWorkDate, regularization.punch_in_time) : null;
    let punchOutAt = regularization.punch_out_time ? combineDateTime(normalizedWorkDate, regularization.punch_out_time) : null;
    if (punchInAt && punchOutAt && punchOutAt <= punchInAt) {
      punchOutAt = new Date(punchOutAt.getTime() + 24 * 60 * 60 * 1000);
    }
    const shift = await getShiftForWorkDate(regularization.employee_id, normalizedWorkDate, regularization.company_id);
    const totalHours = getNetHours(punchInAt, punchOutAt, shift);
    const earlyReleaseEntry = await isDateEarlyRelease(regularization.company_id, normalizedWorkDate);

    let resolvedStatus = resolveAttendanceStatusFromShift(shift, totalHours, Boolean(earlyReleaseEntry));
    let erNote = `Attendance AR approved: ${regularization.reason}`;

    if (regularization.request_type === 'on_duty') {
      resolvedStatus = regularization.is_half_day ? 'half_day' : 'on_duty';
      erNote = `On Duty (OD) approved: ${regularization.od_purpose || regularization.reason || 'Client Visit'}${regularization.od_location ? ` at ${regularization.od_location}` : ''}`;
    }

    await query(
      `INSERT INTO attendance_records (
         employee_id, company_id, work_date, punch_in_time, punch_out_time, total_hours, status, source, notes, approved_by
       ) VALUES ($1::int, $2::int, $3::date, $4::timestamptz, $5::timestamptz, $6::decimal, $7::varchar(50), 'web', $8::text, $9::int)
       ON CONFLICT (employee_id, work_date)
       DO UPDATE SET
         punch_in_time = COALESCE(EXCLUDED.punch_in_time, attendance_records.punch_in_time),
         punch_out_time = COALESCE(EXCLUDED.punch_out_time, attendance_records.punch_out_time),
         total_hours = COALESCE(EXCLUDED.total_hours, attendance_records.total_hours),
         status = CASE
           WHEN attendance_records.status = 'on_leave' THEN attendance_records.status
           ELSE EXCLUDED.status
         END,
         source = EXCLUDED.source,
         notes = EXCLUDED.notes,
         approved_by = COALESCE(EXCLUDED.approved_by, attendance_records.approved_by),
         updated_at = NOW()`,
      [
        regularization.employee_id,
        regularization.company_id,
        normalizedWorkDate,
        punchInAt,
        punchOutAt,
        totalHours,
        resolvedStatus,
        erNote,
        regularization.approved_by,
      ],
    );
  }
};

async function isHolidayOrLeaveOrWeeklyOff(companyId, employeeId, dateStr, shift) {
  try {
    const holidayRes = await query(
      `SELECT id FROM holidays WHERE company_id = $1::int AND holiday_date = $2::date LIMIT 1`,
      [companyId, dateStr],
    );
    if (holidayRes.rows.length > 0) return true;

    const leaveRes = await query(
      `SELECT id FROM leave_requests
       WHERE company_id = $1::int
         AND employee_id = $2::int
         AND status = 'approved'
         AND $3::date BETWEEN start_date AND end_date
       LIMIT 1`,
      [companyId, employeeId, dateStr],
    );
    if (leaveRes.rows.length > 0) return true;

    const weekoffCfg = await loadCompanyWeekoffConfig(companyId, dateStr, dateStr);
    const woEval = evaluateDateWeekoff({
      dateStr,
      rule: weekoffCfg.rule,
      overridesMap: weekoffCfg.overridesMap,
      shift,
    });
    if (woEval.isDeclaredWorking) return false;
    if (woEval.isWeeklyOff) return true;
  } catch (err) {
    console.error('isHolidayOrLeaveOrWeeklyOff error:', err.message);
  }
  return false;
}

// Punch in
router.post('/punch-in', authenticate, tenantIsolation, enforceOfficePunchIpForEmployee, async (req, res) => {
  const { location } = req.body;
  
  try {
    const empResult = await query(
      `SELECT e.id, e.first_name, e.last_name, e.employee_code, u.email
       FROM employees e
       JOIN users u ON u.id = e.user_id
       WHERE e.user_id = $1`,
      [req.user.id],
    );
    if (empResult.rows.length === 0) {
      return res.status(404).json({ message: 'Employee profile not found' });
    }
    const employeeProfile = empResult.rows[0];
    const employeeId = employeeProfile.id;

    const today = getDateKeyInOffset(new Date());
    
    // Check if already punched in
    const existing = await query(
      'SELECT * FROM attendance_records WHERE employee_id = $1 AND work_date = $2',
      [employeeId, today]
    );

    if (existing.rows.length > 0 && existing.rows[0].punch_in_time) {
      return res.status(400).json({ message: 'Already punched in today' });
    }

    // Get employee shift & check if admin already declared today as early release
    const [shift, earlyReleaseEntry] = await Promise.all([
      getShiftForWorkDate(employeeId, today, req.companyId),
      isDateEarlyRelease(req.companyId, today),
    ]);
    const isEarlyRelease = Boolean(earlyReleaseEntry);
    const punchInTime = new Date();
    let lateMinutes = 0;
    let status = 'present';
    let hlApplied = false;

    if (shift && String(shift.shift_type || 'fixed') !== 'flexible') {
      const [hours, minutes] = shift.start_time.split(':');
      const shiftStart = new Date();
      shiftStart.setHours(parseInt(hours, 10), parseInt(minutes, 10), 0, 0);
      const latePolicyCfg = shift.late_rule_config && shift.late_rule_config.grace_minutes !== undefined
        ? Number(shift.late_rule_config.grace_minutes)
        : Number(shift.grace_period_minutes || 0);
      const graceTime = new Date(shiftStart.getTime() + latePolicyCfg * 60000);

      // Check-in within grace: present, 0 late minutes
      if (punchInTime <= graceTime) {
        lateMinutes = 0;
        status = 'present';
        hlApplied = false;
      } else {
        // Check-in past grace: calculate lateness strictly from shift start
        lateMinutes = Math.floor((punchInTime - shiftStart) / 60000);

        let thresholdCrossed = false;

        // Max Punch-in Time Check
        if (shift.max_punch_in_time) {
          const [maxH, maxM] = shift.max_punch_in_time.split(':');
          const maxPunchIn = new Date();
          maxPunchIn.setHours(parseInt(maxH, 10), parseInt(maxM, 10), 0, 0);
          if (punchInTime > maxPunchIn) {
            thresholdCrossed = true;
          }
        }

        // Late threshold for HL in minutes
        const hlThreshold = Number(shift.late_threshold_for_hl_minutes || 0);
        if (hlThreshold > 0 && lateMinutes >= hlThreshold) {
          thresholdCrossed = true;
        }

        if (thresholdCrossed && !isEarlyRelease) {
          const isOffOrLeave = await isHolidayOrLeaveOrWeeklyOff(req.companyId, employeeId, today, shift);
          if (!isOffOrLeave) {
            status = 'half_day';
            hlApplied = true;
          }
        }
      }
    }

    const result = await query(
      `INSERT INTO attendance_records (
         employee_id, company_id, work_date, punch_in_time, late_minutes, status, hl_applied, is_early_release, source, punch_in_location
       )
       VALUES ($1::int, $2::int, $3::date, $4::timestamptz, $5::int, $6, $7::boolean, $8::boolean, 'web', $9::text)
       ON CONFLICT (employee_id, work_date) 
       DO UPDATE SET
         punch_in_time = EXCLUDED.punch_in_time,
         late_minutes = EXCLUDED.late_minutes,
         punch_in_location = EXCLUDED.punch_in_location,
         status = EXCLUDED.status,
         hl_applied = EXCLUDED.hl_applied,
         is_early_release = EXCLUDED.is_early_release
       RETURNING *`,
      [employeeId, req.companyId, today, punchInTime, lateMinutes, status, hlApplied, isEarlyRelease, location]
    );

    await logAudit({
      companyId: req.companyId,
      userId: req.user.id,
      action: 'PUNCH_IN',
      entityType: 'attendance',
      entityId: result.rows[0].id,
      ipAddress: req.ip,
    });

    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Punch out
router.post('/punch-out', authenticate, tenantIsolation, enforceOfficePunchIpForEmployee, async (req, res) => {
  const { location, early_punch_out_reason, reason } = req.body;
  
  try {
    const empResult = await query(
      `SELECT e.id, e.first_name, e.last_name, e.employee_code, u.email
       FROM employees e
       JOIN users u ON u.id = e.user_id
       WHERE e.user_id = $1`,
      [req.user.id],
    );
    if (empResult.rows.length === 0) {
      return res.status(404).json({ message: 'Employee profile not found' });
    }
    const employeeProfile = empResult.rows[0];
    const employeeId = employeeProfile.id;

    const today = getDateKeyInOffset(new Date());
    
    const existing = await query(
      'SELECT * FROM attendance_records WHERE employee_id = $1 AND work_date = $2',
      [employeeId, today]
    );

    if (existing.rows.length === 0 || !existing.rows[0].punch_in_time) {
      return res.status(400).json({ message: 'Please punch in first' });
    }

    if (existing.rows[0].punch_out_time) {
      return res.status(400).json({ message: 'Already punched out today' });
    }

    const punchOutTime = new Date();
    const punchInTime = new Date(existing.rows[0].punch_in_time);
    const shift = await getShiftForWorkDate(employeeId, today, req.companyId);
    const totalHours = getNetHours(punchInTime, punchOutTime, shift);

    // Check early leave in company timezone (supports overnight shift end time cleanly on UTC or local servers)
    let earlyLeaveMinutes = 0;
    if (shift && String(shift.shift_type || 'fixed') !== 'flexible') {
      const scheduledStart = combineDateTime(today, shift.start_time);
      let scheduledEnd = combineDateTime(today, shift.end_time);
      if (scheduledStart && scheduledEnd && scheduledEnd <= scheduledStart) {
        scheduledEnd = new Date(scheduledEnd.getTime() + 24 * 60 * 60 * 1000);
      }
      if (scheduledEnd && punchOutTime < scheduledEnd) {
        earlyLeaveMinutes = Math.floor((scheduledEnd.getTime() - punchOutTime.getTime()) / 60000);
      }
    }

    // Check if admin declared today as early release OR if existing record has is_early_release
    const earlyReleaseEntry = await isDateEarlyRelease(req.companyId, today);
    const isEarlyRelease = Boolean(earlyReleaseEntry || existing.rows[0].is_early_release);

    // Require reason when punching out before shift minimum working hours (unless admin granted early release)
    const earlyPunchOutCheck = evaluateEarlyPunchOutRequirement({
      shift,
      totalHours,
      isEarlyRelease,
      reason: early_punch_out_reason ?? reason,
    });
    if (!earlyPunchOutCheck.valid) {
      return res.status(400).json({
        code: 'EARLY_PUNCH_OUT_REASON_REQUIRED',
        requires_reason: true,
        worked_hours: earlyPunchOutCheck.workedHours,
        min_required_hours: earlyPunchOutCheck.minRequiredHours,
        message: earlyPunchOutCheck.errorMessage,
      });
    }

    // Determine status based on hours rules (waives half-day if early release approved)
    let finalStatus = resolveAttendanceStatusFromShift(shift, totalHours, isEarlyRelease);

    // Evaluate early leaving policy (early exit mark / half day)
    const earlyEval = evaluateEarlyLeavePolicy({
      earlyLeaveMinutes,
      isEarlyRelease,
      shift,
    });
    const isEarlyExit = Boolean(earlyEval.earlyExitMark);
    if (!isEarlyRelease && earlyEval.triggerHalfDay && finalStatus === 'present') {
      finalStatus = 'half_day';
    }

    // Compute overtime minutes from shift threshold
    const overtimeMinutes = evaluateOvertimeFromHours({
      totalHours,
      shift,
      overtimeApproved: Boolean(existing.rows[0].overtime_approved),
    });

    // INVARIANT: Punch-out must NEVER silently revert an applied HL/Half-Day back to Present, UNLESS it's an approved early release!
    let hlApplied = Boolean(existing.rows[0].hl_applied);
    if (!isEarlyRelease && (existing.rows[0].status === 'half_day' || hlApplied)) {
      if (finalStatus !== 'absent') {
        finalStatus = 'half_day';
      }
      hlApplied = true;
    } else if (isEarlyRelease) {
      finalStatus = 'present';
      hlApplied = false;
    }

    const result = await query(
      `UPDATE attendance_records
       SET punch_out_time = $1::timestamptz,
           total_hours = $2::decimal,
           early_leave_minutes = $3::int,
           is_early_exit = $4::boolean,
           overtime_minutes = $5::int,
           punch_out_location = $6::text,
           status = $7,
           hl_applied = $8::boolean,
           is_early_release = $9::boolean,
           early_punch_out_reason = COALESCE($10::text, early_punch_out_reason),
           updated_at = NOW()
       WHERE employee_id = $11::int AND work_date = $12::date
       RETURNING *`,
      [punchOutTime, totalHours, earlyLeaveMinutes, isEarlyExit, overtimeMinutes, location, finalStatus, hlApplied, isEarlyRelease, earlyPunchOutCheck.cleanReason, employeeId, today]
    );

    await logAudit({
      companyId: req.companyId,
      userId: req.user.id,
      action: 'PUNCH_OUT',
      entityType: 'attendance',
      entityId: result.rows[0].id,
      newValues: earlyPunchOutCheck.cleanReason ? { early_punch_out_reason: earlyPunchOutCheck.cleanReason } : null,
      ipAddress: req.ip,
    });

    // Notify company admin by email ONLY when the employee left early (not on time / not on Early Release day)
    const notifyEarlyLeave = shouldNotifyAdminOnEarlyPunchOut({
      isEarlyRelease,
      earlyLeaveMinutes,
      earlyEval,
      earlyPunchOutReason: earlyPunchOutCheck.cleanReason,
    });

    if (notifyEarlyLeave) {
      try {
        const adminEmails = await getCompanyAdminEmails(req.companyId);
        if (adminEmails) {
          const empName = [employeeProfile.first_name, employeeProfile.last_name].filter(Boolean).join(' ') || employeeProfile.email || `Employee #${employeeId}`;
          const empCodeLabel = employeeProfile.employee_code ? ` (${employeeProfile.employee_code})` : '';
          const shiftLabel = shift?.name ? `${shift.name} (${String(shift.start_time || '').slice(0, 5)}–${String(shift.end_time || '').slice(0, 5)})` : 'Assigned Shift';
          const workedStr = totalHours != null ? `${Number(totalHours).toFixed(2)} hrs` : '—';
          const earlyMinsStr = earlyLeaveMinutes > 0 ? `${earlyLeaveMinutes} min(s) before shift end` : 'Below shift minimum hours';
          const statusLabel = finalStatus === 'half_day' ? 'Half Day' : String(finalStatus || 'present');

          await sendEmail({
            to: adminEmails,
            subject: `Early Punch-Out Alert: ${empName}${empCodeLabel} (${today})`,
            text: [
              `Employee Left Early Alert`,
              ``,
              `Employee: ${empName}${empCodeLabel}`,
              `Email: ${employeeProfile.email || 'N/A'}`,
              `Date: ${today}`,
              `Shift: ${shiftLabel}`,
              `Punch In: ${punchInTime.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}`,
              `Punch Out: ${punchOutTime.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}`,
              `Net Hours Worked: ${workedStr}`,
              `Early Exit Details: ${earlyMinsStr}`,
              `Marked Status: ${statusLabel}`,
              `Reason: ${earlyPunchOutCheck.cleanReason || 'Not provided'}`,
              `Location: ${location || 'N/A'}`,
            ].join('\n'),
            companyId: req.companyId,
          });
        }
      } catch (emailErr) {
        console.error('Early punch-out admin email alert failed:', emailErr.message);
      }
    }

    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

const getTodayAttendanceStatus = async (req, res) => {
  try {
    const empResult = await query('SELECT id FROM employees WHERE user_id = $1', [req.user.id]);
    if (empResult.rows.length === 0) {
      return res.status(404).json({ message: 'Employee profile not found' });
    }

    const today = getDateKeyInOffset(new Date());
    const result = await query(
      'SELECT * FROM attendance_records WHERE employee_id = $1 AND work_date = $2',
      [empResult.rows[0].id, today]
    );
    
    const record = result.rows[0] || null;
    let is_punch_allowed = true;
    if (req.user.role === 'employee') {
      const ip = getClientIp(req);
      is_punch_allowed = await isCompanyIpAllowedByPolicy(req.companyId, ip, 'punch_allowed');
    }

    const [shift, earlyReleaseEntry, weekoffCfg] = await Promise.all([
      getShiftForWorkDate(empResult.rows[0].id, today, req.companyId),
      isDateEarlyRelease(req.companyId, today),
      loadCompanyWeekoffConfig(req.companyId, today, today),
    ]);
    const weekoffInfo = evaluateDateWeekoff({
      dateStr: today,
      rule: weekoffCfg.rule,
      overridesMap: weekoffCfg.overridesMap,
      shift,
    });
    const isEarlyReleaseDay = Boolean(earlyReleaseEntry || record?.is_early_release);
    let expected_hours = 9;
    if (shift && shift.start_time && shift.end_time) {
      const [sh, sm] = shift.start_time.split(':');
      const [eh, em] = shift.end_time.split(':');
      const startMinutes = parseInt(sh) * 60 + parseInt(sm);
      const endMinutes = parseInt(eh) * 60 + parseInt(em);
      let diff = endMinutes - startMinutes;
      if (diff < 0) diff += 24 * 60; // handle overnight shifts
      expected_hours = diff / 60;
    }

    res.json({
      ...record,
      shift,
      expected_hours,
      min_hours_full_day: Number(shift?.min_hours_full_day ?? 8),
      break_duration_minutes: Number(shift?.break_duration_minutes ?? 0),
      is_early_release_day: isEarlyReleaseDay,
      early_release_reason: earlyReleaseEntry?.reason || (record?.is_early_release ? 'Early release approved by admin' : null),
      punch_out_required: !isEarlyReleaseDay,
      weekoff_info: weekoffInfo,
      is_punch_allowed
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Get today's attendance status
router.get('/today', authenticate, tenantIsolation, getTodayAttendanceStatus);
// Backward-compatible alias used by some frontend builds
router.get('/today-status', authenticate, tenantIsolation, getTodayAttendanceStatus);

// Get attendance records
router.get('/records', authenticate, tenantIsolation, async (req, res) => {
  const { start_date, end_date, employee_id, status, active_only, search } = req.query;
  const activeOnly = active_only === 'true' || active_only === '1';

  try {
    // Automatically mark absent for missing days in the past within this range
    if (start_date && end_date) {
      let targetEmpId = employee_id;
      if (req.user.role === 'employee') {
        const empResult = await query('SELECT id FROM employees WHERE user_id = $1', [req.user.id]);
        targetEmpId = empResult.rows[0]?.id;
      }
      await autoMarkAbsent(req.companyId, targetEmpId, start_date, end_date);
      await syncApprovedRegularizations(req.companyId, targetEmpId, start_date, end_date);
    }

    let queryText = `
      SELECT
        ar.*,
        CASE
          WHEN (COALESCE(ar.is_early_release, FALSE) OR cer.id IS NOT NULL) AND ar.punch_in_time IS NOT NULL THEN 'present'
          ELSE ar.status
        END AS status,
        CASE
          WHEN (COALESCE(ar.is_early_release, FALSE) OR cer.id IS NOT NULL) AND ar.punch_in_time IS NOT NULL THEN FALSE
          ELSE ar.hl_applied
        END AS hl_applied,
        (COALESCE(ar.is_early_release, FALSE) OR cer.id IS NOT NULL) AS is_early_release,
        cer.reason AS early_release_reason,
        e.first_name, e.last_name, e.employee_code
      FROM attendance_records ar
      JOIN employees e ON ar.employee_id = e.id
      LEFT JOIN users u ON e.user_id = u.id
      LEFT JOIN company_early_releases cer ON cer.company_id = ar.company_id AND cer.release_date = ar.work_date
      WHERE ($1::int IS NULL OR ar.company_id = $1)
    `;
    const params = [req.companyId];

    if (activeOnly && req.user.role !== 'employee') {
      queryText += ` AND e.deleted_at IS NULL AND e.status = 'active' AND COALESCE(u.is_active, TRUE) = TRUE`;
    }

    if (req.user.role === 'employee') {
      const empResult = await query('SELECT id FROM employees WHERE user_id = $1', [req.user.id]);
      queryText += ` AND ar.employee_id = $2`;
      params.push(empResult.rows[0].id);
    } else if (employee_id) {
      queryText += ` AND ar.employee_id = $${params.length + 1}`;
      params.push(employee_id);
    }

    if (search) {
      params.push(String(search).trim());
      queryText += ` AND (
        e.first_name ILIKE '%' || $${params.length} || '%'
        OR e.last_name ILIKE '%' || $${params.length} || '%'
        OR e.employee_code ILIKE '%' || $${params.length} || '%'
      )`;
    }

    if (start_date) {
      queryText += ` AND ar.work_date >= $${params.length + 1}`;
      params.push(start_date);
    }

    if (end_date) {
      queryText += ` AND ar.work_date <= $${params.length + 1}`;
      params.push(end_date);
    }

    if (status) {
      queryText += ` AND ar.status = $${params.length + 1}`;
      params.push(status);
    }

    queryText += ' ORDER BY ar.work_date DESC, e.first_name';

    const result = await query(queryText, params);
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Mark absent (admin only)
router.post('/mark-absent', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, async (req, res) => {
  const { work_date, employee_id } = req.body;

  try {
    if (!req.companyId) {
      return res.status(400).json({ message: 'company_id is required for mark-absent' });
    }
    const count = await autoMarkAbsentService({
      companyId: req.companyId,
      employeeId: employee_id || null,
      startDate: work_date,
      endDate: work_date,
    });

    res.json({ message: 'Absent marked successfully', count });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Day-wise grouped attendance for Admin panel
router.get('/daily-grouped', authenticate, tenantIsolation, async (req, res) => {
  try {
    const {
      start_date,
      end_date,
      month,
      year,
      employee_id,
      department_id,
      search,
      status,
      active_only,
      page,
      limit,
    } = req.query;

    const result = await getDayWiseGroupedAttendanceService({
      companyId: req.companyId,
      startDate: start_date,
      endDate: end_date,
      month,
      year,
      employeeId: employee_id ? Number(employee_id) : null,
      departmentId: department_id,
      search,
      status,
      activeOnly: active_only === 'true' || active_only === '1',
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 31,
    });

    res.json(result);
  } catch (error) {
    console.error('Error fetching daily-grouped attendance:', error);
    res.status(500).json({ message: error.message });
  }
});

// Get attendance summary
router.get('/summary', authenticate, tenantIsolation, async (req, res) => {
  try {
    const { date, start_date, end_date, month, year, department_id, employee_id, active_only } = req.query;

    let targetEmpId = employee_id ? Number(employee_id) : null;
    if (req.user.role === 'employee') {
      const empResult = await query('SELECT id FROM employees WHERE user_id = $1', [req.user.id]);
      targetEmpId = empResult.rows[0]?.id || null;
    }

    // Determine target date: If date is explicitly passed or no parameters were given, default to today
    const resolvedDate = date || (req.query.date_from || req.query.date_to ? null : (month || year || start_date ? null : 'today'));

    const summary = await getAttendanceSummaryService({
      companyId: req.companyId,
      date: resolvedDate,
      startDate: start_date || req.query.date_from,
      endDate: end_date || req.query.date_to,
      month,
      year,
      departmentId: department_id,
      employeeId: targetEmpId,
      activeOnly: active_only === 'true' || active_only === '1',
    });

    res.json(summary);
  } catch (error) {
    console.error('Error fetching attendance summary:', error);
    res.status(500).json({ message: error.message });
  }
});

// Get attendance regularization requests
router.get('/regularization-requests', authenticate, tenantIsolation, async (req, res) => {
  try {
    let queryText = `
      SELECT 
        arr.*, 
        e.first_name, 
        e.last_name, 
        e.employee_code,
        ar.punch_in_time AS original_punch_in,
        ar.punch_out_time AS original_punch_out,
        ar.status AS original_status,
        ar.total_hours AS original_total_hours
      FROM attendance_regularization_requests arr
      JOIN employees e ON arr.employee_id = e.id
      LEFT JOIN attendance_records ar ON ar.employee_id = arr.employee_id AND ar.work_date = arr.work_date
      WHERE ($1::int IS NULL OR arr.company_id = $1)
    `;
    const params = [req.companyId];

    if (req.user.role === 'employee') {
      const empResult = await query('SELECT id FROM employees WHERE user_id = $1', [req.user.id]);
      if (empResult.rows.length === 0) {
        return res.status(404).json({ message: 'Employee profile not found' });
      }
      queryText += ` AND arr.employee_id = $2`;
      params.push(empResult.rows[0].id);
    }

    queryText += ' ORDER BY arr.created_at DESC';

    const result = await query(queryText, params);
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Create attendance regularization request
router.post('/regularization-requests', authenticate, authorize('employee'), tenantIsolation, async (req, res) => {
  const {
    work_date,
    punch_in_time,
    punch_out_time,
    reason,
    request_type = 'attendance_correction',
    od_location = null,
    od_purpose = null,
    is_half_day = false,
  } = req.body;

  try {
    const finalReason = reason || od_purpose || (request_type === 'on_duty' ? 'On Duty Visit' : null);
    if (!work_date || !finalReason) {
      return res.status(400).json({ message: 'work_date and reason/purpose are required' });
    }

    const today = getDateKeyInOffset(new Date());
    if (work_date > today && request_type !== 'on_duty') {
      return res.status(400).json({ message: 'Attendance regularization can only be raised for past or current dates' });
    }

    if (punch_in_time && punch_out_time && combineDateTime(work_date, punch_out_time) <= combineDateTime(work_date, punch_in_time)) {
      return res.status(400).json({ message: 'punch_out_time must be later than punch_in_time' });
    }

    const empResult = await query('SELECT id FROM employees WHERE user_id = $1', [req.user.id]);
    if (empResult.rows.length === 0) {
      return res.status(404).json({ message: 'Employee profile not found' });
    }

    const employeeId = empResult.rows[0].id;
    const duplicateCheck = await query(
      `SELECT id
       FROM attendance_regularization_requests
       WHERE employee_id = $1 AND work_date = $2 AND status = 'pending'
       LIMIT 1`,
      [employeeId, work_date],
    );

    if (duplicateCheck.rows.length > 0) {
      return res.status(400).json({ message: 'A pending request already exists for this date' });
    }

    const result = await query(
      `INSERT INTO attendance_regularization_requests (
         employee_id, company_id, work_date, punch_in_time, punch_out_time, reason, request_type, od_location, od_purpose, is_half_day
       ) VALUES ($1::int, $2::int, $3::date, $4::time, $5::time, $6::text, $7::varchar(50), $8::text, $9::text, $10::boolean)
       RETURNING *`,
      [
        employeeId,
        req.companyId,
        work_date,
        punch_in_time || null,
        punch_out_time || null,
        finalReason,
        request_type || 'attendance_correction',
        od_location || null,
        od_purpose || null,
        Boolean(is_half_day),
      ],
    );

    await logAudit({
      companyId: req.companyId,
      userId: req.user.id,
      action: request_type === 'on_duty' ? 'CREATE_ON_DUTY_REQUEST' : 'CREATE_ATTENDANCE_ER',
      entityType: 'attendance_regularization',
      entityId: result.rows[0].id,
      newValues: result.rows[0],
      ipAddress: req.ip,
    });

    try {
      const employeeProfile = await query(
        `SELECT e.first_name, e.last_name, u.email
         FROM employees e
         JOIN users u ON u.id = e.user_id
         WHERE e.id = $1 AND e.company_id = $2`,
        [employeeId, req.companyId],
      );
      const employee = employeeProfile.rows[0];

      const adminEmails = await getCompanyAdminEmails(req.companyId);

      const reqTypeLabel = request_type === 'on_duty' ? 'On Duty (OD)' : 'Attendance Regularization (AR)';
      if (employee?.email) {
        await sendEmail({
          to: employee.email,
          subject: `${reqTypeLabel} request submitted for ${work_date}`,
          text: `Hi ${employee.first_name},\n\nYour ${reqTypeLabel} request has been submitted.\n\nWork Date: ${work_date}\nType: ${reqTypeLabel}\nPunch In: ${punch_in_time || 'Not provided'}\nPunch Out: ${punch_out_time || 'Not provided'}\nReason/Purpose: ${finalReason}\nStatus: Pending`,
          companyId: req.companyId,
        });
      }

      if (adminEmails && employee) {
        await sendEmail({
          to: adminEmails,
          subject: `${reqTypeLabel} request: ${employee.first_name} ${employee.last_name}`,
          text: `A new ${reqTypeLabel} request has been submitted.\n\nEmployee: ${employee.first_name} ${employee.last_name} (${employee.email})\nWork Date: ${work_date}\nType: ${reqTypeLabel}\nPunch In: ${punch_in_time || 'Not provided'}\nPunch Out: ${punch_out_time || 'Not provided'}\nReason/Purpose: ${finalReason}`,
          companyId: req.companyId,
        });
      }
    } catch (emailError) {
      console.error('ER/OD request email send failed', emailError);
    }

    res.status(201).json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Approve or reject attendance regularization request
router.put('/regularization-requests/:id', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, async (req, res) => {
  const { status, rejection_reason, admin_remarks } = req.body;

  try {
    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ message: 'status must be approved or rejected' });
    }

    const requestResult = await query(
      `SELECT *
       FROM attendance_regularization_requests
       WHERE id = $1 AND ($2::int IS NULL OR company_id = $2)`,
      [req.params.id, req.companyId],
    );

    if (requestResult.rows.length === 0) {
      return res.status(404).json({ message: 'Request not found' });
    }

    const regularization = requestResult.rows[0];
    if (!regularization.work_date) {
      return res.status(400).json({ message: 'Invalid work_date in request' });
    }
    const normalizedWorkDate = normalizeWorkDate(regularization.work_date);
    if (regularization.status !== 'pending') {
      return res.status(400).json({ message: 'Only pending requests can be updated' });
    }

    if (status === 'rejected' && !rejection_reason && !admin_remarks) {
      return res.status(400).json({ message: 'rejection_reason is required when rejecting a request' });
    }

    if (status === 'approved') {
      const punchInAt = regularization.punch_in_time ? combineDateTime(normalizedWorkDate, regularization.punch_in_time) : null;
      let punchOutAt = regularization.punch_out_time ? combineDateTime(normalizedWorkDate, regularization.punch_out_time) : null;
      if (punchInAt && punchOutAt && punchOutAt <= punchInAt) {
        punchOutAt = new Date(punchOutAt.getTime() + 24 * 60 * 60 * 1000);
      }
      const shift = await getShiftForWorkDate(regularization.employee_id, normalizedWorkDate, regularization.company_id);
      const totalHours = getNetHours(punchInAt, punchOutAt, shift);
      const earlyReleaseEntry = await isDateEarlyRelease(regularization.company_id, normalizedWorkDate);
      const isEarlyRelease = Boolean(earlyReleaseEntry);

      let resolvedStatus = resolveAttendanceStatusFromShift(shift, totalHours, isEarlyRelease);
      let erNote = `Attendance AR approved: ${regularization.reason}`;

      if (regularization.request_type === 'on_duty') {
        resolvedStatus = regularization.is_half_day ? 'half_day' : 'on_duty';
        erNote = `On Duty (OD) approved: ${regularization.od_purpose || regularization.reason || 'Client Visit'}${regularization.od_location ? ` at ${regularization.od_location}` : ''}`;
      }

      await query(
        `INSERT INTO attendance_records (
           employee_id, company_id, work_date, punch_in_time, punch_out_time, total_hours, status, source, notes, approved_by
         ) VALUES ($1::int, $2::int, $3::date, $4::timestamptz, $5::timestamptz, $6::decimal, $7::varchar(50), 'web', $8::text, $9::int)
         ON CONFLICT (employee_id, work_date)
         DO UPDATE SET
           punch_in_time = COALESCE(EXCLUDED.punch_in_time, attendance_records.punch_in_time),
           punch_out_time = COALESCE(EXCLUDED.punch_out_time, attendance_records.punch_out_time),
           total_hours = COALESCE(EXCLUDED.total_hours, attendance_records.total_hours),
           status = CASE
             WHEN attendance_records.status = 'on_leave' THEN attendance_records.status
             ELSE EXCLUDED.status
           END,
           source = EXCLUDED.source,
           notes = EXCLUDED.notes,
           approved_by = EXCLUDED.approved_by,
           updated_at = NOW()`,
        [
          regularization.employee_id,
          regularization.company_id,
          normalizedWorkDate,
          punchInAt,
          punchOutAt,
          totalHours,
          resolvedStatus,
          erNote,
          req.user.id,
        ],
      );
    }

    const finalRejectionReason = rejection_reason || (status === 'rejected' ? admin_remarks : null);
    const updateResult = await query(
      `UPDATE attendance_regularization_requests
       SET status = $1,
           rejection_reason = $2,
           admin_remarks = $3,
           approved_by = $4,
           approved_at = NOW(),
           updated_at = NOW()
       WHERE id = $5
       RETURNING *`,
      [status, finalRejectionReason, admin_remarks || null, req.user.id, req.params.id],
    );

    await logAudit({
      companyId: req.companyId,
      userId: req.user.id,
      action: status === 'approved' ? 'APPROVE_ATTENDANCE_REQUEST' : 'REJECT_ATTENDANCE_REQUEST',
      entityType: 'attendance_regularization',
      entityId: Number(req.params.id),
      newValues: updateResult.rows[0],
      ipAddress: req.ip,
    });

    try {
      const employeeResult = await query(
        `SELECT e.first_name, e.last_name, u.email
         FROM employees e
         JOIN users u ON u.id = e.user_id
         WHERE e.id = $1 AND e.company_id = $2`,
        [regularization.employee_id, req.companyId],
      );
      const employee = employeeResult.rows[0];
      const adminEmails = await getCompanyAdminEmails(req.companyId);
      const emailSubject = `ER request ${status}: ${employee?.first_name || ''} ${employee?.last_name || ''}`.trim();
      const employeeMessage = `Hi ${employee?.first_name || 'Employee'},\n\nYour attendance regularization request for ${normalizedWorkDate} has been ${status}.${status === 'rejected' ? `\nReason: ${rejection_reason}` : ''}\n\nPunch In: ${regularization.punch_in_time || 'Not provided'}\nPunch Out: ${regularization.punch_out_time || 'Not provided'}\nRequest Reason: ${regularization.reason}`;
      const adminMessage = `Attendance regularization request has been ${status}.\n\nEmployee: ${employee?.first_name || 'N/A'} ${employee?.last_name || ''} (${employee?.email || 'N/A'})\nWork Date: ${normalizedWorkDate}\nPunch In: ${regularization.punch_in_time || 'Not provided'}\nPunch Out: ${regularization.punch_out_time || 'Not provided'}\nRequest Reason: ${regularization.reason}${status === 'rejected' ? `\nRejection Reason: ${rejection_reason}` : ''}`;

      const mailJobs = [];
      if (employee?.email) {
        mailJobs.push(sendEmail({
          to: employee.email,
          subject: emailSubject,
          text: employeeMessage,
          companyId: req.companyId,
        }));
      }
      if (adminEmails) {
        mailJobs.push(sendEmail({
          to: adminEmails,
          subject: emailSubject,
          text: adminMessage,
          companyId: req.companyId,
        }));
      }
      if (mailJobs.length) {
        const results = await Promise.allSettled(mailJobs);
        const failed = results.find((r) => r.status === 'rejected');
        if (failed) {
          console.error('ER status email send failed', failed.reason);
        }
      }
    } catch (emailError) {
      console.error('ER approval/rejection email send failed', emailError);
    }

    res.json(updateResult.rows[0]);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// ─── Early Release Endpoints (Company Admin Feature) ─────────────────────────

const cleanEarlyReleaseNotes = (notes) => {
  if (!notes) return null;
  const cleaned = String(notes)
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part && part !== 'Early release approved by admin')
    .join('; ');
  return cleaned || null;
};

const reEvaluateRecordAfterEarlyReleaseRevoke = async (rec, companyId) => {
  const workDateKey = normalizeWorkDate(rec.work_date);
  const shift = await getShiftForWorkDate(rec.employee_id, workDateKey, companyId);

  let earlyLeaveMinutes = Number(rec.early_leave_minutes || 0);
  let isEarlyExit = Boolean(rec.is_early_exit);
  let earlyTriggerHalfDay = false;

  if (rec.punch_in_time && rec.punch_out_time && shift?.end_time) {
    let scheduledEnd = combineDateTime(workDateKey, shift.end_time);
    const punchInAt = new Date(rec.punch_in_time);
    const punchOutAt = new Date(rec.punch_out_time);
    if (scheduledEnd && shift.start_time) {
      const scheduledStart = combineDateTime(workDateKey, shift.start_time);
      if (scheduledStart && scheduledEnd <= scheduledStart) {
        scheduledEnd = new Date(scheduledEnd.getTime() + 24 * 60 * 60 * 1000);
      }
    }
    if (scheduledEnd && punchOutAt < scheduledEnd) {
      earlyLeaveMinutes = Math.max(0, Math.round((scheduledEnd - punchOutAt) / 60000));
    } else {
      earlyLeaveMinutes = 0;
    }
    const earlyEval = evaluateEarlyLeavePolicy({
      earlyLeaveMinutes,
      isEarlyRelease: false,
      shift,
    });
    isEarlyExit = Boolean(earlyEval.earlyExitMark);
    earlyTriggerHalfDay = Boolean(earlyEval.triggerHalfDay);
    if (punchInAt && punchOutAt <= punchInAt) {
      earlyLeaveMinutes = 0;
    }
  }

  let newStatus = resolveAttendanceStatusFromShift(shift, rec.total_hours, false, {
    hasPunchIn: Boolean(rec.punch_in_time),
    hasPunchOut: Boolean(rec.punch_out_time),
  });

  if (earlyTriggerHalfDay && newStatus === 'present') {
    newStatus = 'half_day';
  }

  const lateMinutes = Number(rec.late_minutes || 0);
  const halfDayLateThreshold = Number(shift?.half_day_late_threshold || 0);
  if (halfDayLateThreshold > 0 && lateMinutes > halfDayLateThreshold && newStatus === 'present') {
    newStatus = 'half_day';
  }

  const hlApplied = newStatus === 'half_day';
  const cleanedNotes = cleanEarlyReleaseNotes(rec.notes);

  const updated = await query(
    `UPDATE attendance_records
     SET is_early_release = FALSE,
         status = $1,
         hl_applied = $2::boolean,
         early_leave_minutes = $3::int,
         is_early_exit = $4::boolean,
         notes = $5,
         updated_at = NOW()
     WHERE id = $6::int AND company_id = $7::int
     RETURNING *`,
    [newStatus, hlApplied, earlyLeaveMinutes, isEarlyExit, cleanedNotes, rec.id, companyId],
  );
  return updated.rows[0];
};

// Get all early releases for company (readable by both admins & employees)
router.get(
  '/early-releases',
  authenticate,
  tenantIsolation,
  requireCompanyContext,
  async (req, res) => {
    try {
      const result = await query(
        `SELECT er.id, er.company_id, TO_CHAR(er.release_date, 'YYYY-MM-DD') AS release_date,
                er.reason, er.created_by, er.created_at, er.updated_at,
                COALESCE(NULLIF(TRIM(CONCAT(e.first_name, ' ', e.last_name)), ''), u.email) AS created_by_name
         FROM company_early_releases er
         LEFT JOIN users u ON u.id = er.created_by
         LEFT JOIN employees e ON e.user_id = u.id AND e.company_id = er.company_id
         WHERE er.company_id = $1::int
         ORDER BY er.release_date DESC`,
        [req.companyId],
      );
      res.json(result.rows);
    } catch (error) {
      console.error('Fetch early releases failed', error);
      res.status(500).json({ message: error.message });
    }
  },
);

// Declare or update an early release date
router.post(
  '/early-releases',
  authenticate,
  authorize('company_admin', 'super_admin'),
  tenantIsolation,
  requireCompanyContext,
  async (req, res) => {
    try {
      const { release_date, reason } = req.body;
      const targetDate = release_date ? release_date.split('T')[0] : getDateKeyInOffset(new Date());

      const erResult = await query(
        `INSERT INTO company_early_releases (company_id, release_date, reason, created_by, created_at, updated_at)
         VALUES ($1::int, $2::date, $3, $4::int, NOW(), NOW())
         ON CONFLICT (company_id, release_date)
         DO UPDATE SET
           reason = EXCLUDED.reason,
           updated_at = NOW()
         RETURNING *`,
        [req.companyId, targetDate, reason || 'Early release approved by admin', req.user.id],
      );

      // Reconcile all attendance records on this date:
      // Any employee who punched in (present, half_day, early leave, or even unpunched-out) is credited as full-day Present!
      const updateResult = await query(
        `UPDATE attendance_records
         SET status = 'present',
             is_early_release = TRUE,
             hl_applied = FALSE,
             early_leave_minutes = 0,
             is_early_exit = FALSE,
             notes = CASE
               WHEN notes IS NULL OR notes = '' THEN 'Early release approved by admin'
               WHEN notes NOT LIKE '%Early release approved by admin%' THEN notes || '; Early release approved by admin'
               ELSE notes
             END,
             updated_at = NOW()
         WHERE company_id = $1::int
           AND work_date = $2::date
           AND punch_in_time IS NOT NULL
         RETURNING id`,
        [req.companyId, targetDate],
      );

      return res.status(201).json({
        message: `Early release approved for ${targetDate}. Reconciled ${updateResult.rowCount} employee record(s) from Half Day to Present.`,
        early_release: erResult.rows[0],
        reconciled_count: updateResult.rowCount,
      });
    } catch (error) {
      console.error('Create early release failed', error);
      res.status(500).json({ message: error.message });
    }
  },
);

// Delete / Revoke an early release date
router.delete(
  '/early-releases/:date',
  authenticate,
  authorize('company_admin', 'super_admin'),
  tenantIsolation,
  requireCompanyContext,
  async (req, res) => {
    try {
      const targetDate = normalizeWorkDate(req.params.date);
      if (!targetDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
        return res.status(400).json({ message: 'Valid release date (YYYY-MM-DD) is required' });
      }

      const deleted = await query(
        `DELETE FROM company_early_releases
         WHERE company_id = $1::int AND release_date = $2::date
         RETURNING id`,
        [req.companyId, targetDate],
      );

      // Re-evaluate affected records on that date
      const affected = await query(
        `SELECT *
         FROM attendance_records
         WHERE company_id = $1::int AND work_date = $2::date AND is_early_release = TRUE`,
        [req.companyId, targetDate],
      );

      for (const rec of affected.rows) {
        await reEvaluateRecordAfterEarlyReleaseRevoke(rec, req.companyId);
      }

      if (deleted.rowCount === 0 && affected.rowCount === 0) {
        return res.status(404).json({ message: `No early release found for ${targetDate}` });
      }

      res.json({
        message: `Early release revoked for ${targetDate}. Re-evaluated ${affected.rowCount} record(s).`,
        revoked_date: targetDate,
        re_evaluated_count: affected.rowCount,
      });
    } catch (error) {
      console.error('Revoke early release failed', error);
      res.status(500).json({ message: error.message });
    }
  },
);

// Per-record toggle: Admin can grant or revoke early release for an individual employee record
router.put(
  '/records/:id/early-release',
  authenticate,
  authorize('company_admin', 'super_admin'),
  tenantIsolation,
  requireCompanyContext,
  async (req, res) => {
    try {
      const recordId = Number(req.params.id);
      const { is_early_release } = req.body;

      const current = await query(
        'SELECT * FROM attendance_records WHERE id = $1::int AND company_id = $2::int',
        [recordId, req.companyId],
      );
      if (!current.rows.length) {
        return res.status(404).json({ message: 'Attendance record not found' });
      }

      const rec = current.rows[0];
      const isEarly = Boolean(is_early_release);

      if (!isEarly) {
        const updatedRecord = await reEvaluateRecordAfterEarlyReleaseRevoke(rec, req.companyId);
        return res.json({
          message: 'Early release revoked. Record re-evaluated.',
          record: updatedRecord,
        });
      }

      const newStatus = rec.punch_in_time ? 'present' : rec.status;
      const result = await query(
        `UPDATE attendance_records
         SET is_early_release = TRUE,
             status = $1,
             hl_applied = FALSE,
             early_leave_minutes = 0,
             is_early_exit = FALSE,
             notes = CASE
               WHEN notes IS NULL OR notes = '' THEN 'Early release approved by admin'
               WHEN notes NOT LIKE '%Early release approved by admin%' THEN notes || '; Early release approved by admin'
               ELSE notes
             END,
             updated_at = NOW()
         WHERE id = $2::int AND company_id = $3::int
         RETURNING *`,
        [newStatus, recordId, req.companyId],
      );

      return res.json({
        message: 'Early release granted. Record updated to Full Day Present.',
        record: result.rows[0],
      });
    } catch (error) {
      console.error('Toggle record early release failed', error);
      return res.status(500).json({ message: error.message });
    }
  },
);

export default router;

