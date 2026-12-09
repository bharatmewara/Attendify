/**
 * Authoritative Shift-Based Attendance & Policy Evaluation Utilities
 *
 * Supports:
 *  - Configurable full-day, half-day, and absent thresholds
 *  - Break duration deduction (net working hours)
 *  - Fixed, flexible, overnight, and rotational shifts
 *  - Incomplete punch protection (missing punch-in/out never silently finalized)
 *  - Configurable late-coming and early-leaving rules
 *  - Overtime calculation & approval gate
 */

export function parseShiftTimeToMinutes(timeStr) {
  if (!timeStr) return null;
  const parts = String(timeStr).trim().split(':');
  if (parts.length < 2) return null;
  const hh = Number(parts[0]);
  const mm = Number(parts[1]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  return hh * 60 + mm;
}

export function getScheduledShiftDurationMinutes(shift) {
  if (!shift || !shift.start_time || !shift.end_time) return null;
  const startMin = parseShiftTimeToMinutes(shift.start_time);
  const endMin = parseShiftTimeToMinutes(shift.end_time);
  if (startMin === null || endMin === null) return null;
  let diff = endMin - startMin;
  if (diff <= 0) diff += 24 * 60; // overnight shift spans midnight
  return diff;
}

export function validateShiftThresholds(data) {
  const full = Number(data.min_hours_full_day ?? 8);
  const half = Number(data.min_hours_half_day ?? 4);
  const absent = Number(data.min_hours_absent ?? half);
  const breakMins = Number(data.break_duration_minutes ?? 0);

  if (![full, half, absent, breakMins].every(Number.isFinite)) {
    return 'Working hour thresholds and break duration must be valid numbers.';
  }
  if (full < half) {
    return 'Minimum Full Day Hours must be greater than or equal to Minimum Half Day Hours.';
  }
  if (half < 0 || absent < 0 || breakMins < 0) {
    return 'Thresholds and break duration cannot be negative.';
  }
  if (absent > half) {
    return 'Absent Below Hours cannot exceed Minimum Half Day Hours.';
  }
  if (full < absent) {
    return 'Minimum Full Day Hours must be greater than or equal to Absent Below Hours.';
  }

  const schedMins = getScheduledShiftDurationMinutes(data);
  if (schedMins !== null && String(data.shift_type || 'fixed') !== 'flexible') {
    if (breakMins >= schedMins) {
      return 'Break duration must be less than total scheduled shift duration.';
    }
    const maxNetHours = (schedMins - breakMins) / 60;
    if (full > maxNetHours + 0.01) {
      return `Minimum Full Day Hours (${full}h) exceeds net available shift hours (${maxNetHours.toFixed(2)}h after break).`;
    }
  }
  return null;
}

export function resolveAttendanceStatusFromShift(shift, totalHours, isEarlyRelease = false, options = {}) {
  if (isEarlyRelease) return 'present';
  const { hasPunchIn = true, hasPunchOut = true } = options;

  // Missing punch-out protection: do not finalize into absent prematurely
  if (hasPunchIn && !hasPunchOut && (totalHours === null || totalHours === undefined || totalHours === '')) {
    return options.fallbackStatus || 'present';
  }

  if (!shift || totalHours === null || totalHours === undefined || totalHours === '') return 'present';
  const hours = Number(totalHours);
  if (!Number.isFinite(hours)) return 'present';

  const halfDayThreshold = Number(shift.min_hours_half_day ?? 4);
  const absentThreshold = Math.max(Number(shift.min_hours_absent ?? 0), halfDayThreshold);
  const fullDayThreshold = Number(shift.min_hours_full_day ?? 8);

  if (hours < absentThreshold) return 'absent';
  if (hours < fullDayThreshold) return 'half_day';
  return 'present';
}

export function calculateNetWorkingHours(punchIn, punchOut, shift) {
  if (!punchIn || !punchOut) return null;
  let startMs = new Date(punchIn).getTime();
  let endMs = new Date(punchOut).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;

  // Handle overnight crossover if timestamps landed on same calendar date (e.g. AR/OD cross-midnight)
  if (endMs < startMs) {
    endMs += 24 * 60 * 60 * 1000;
  }

  const elapsedMinutes = Math.max(0, (endMs - startMs) / 60000);
  const breakMinutes = Math.min(elapsedMinutes, Math.max(0, Number(shift?.break_duration_minutes || 0)));
  return ((elapsedMinutes - breakMinutes) / 60).toFixed(2);
}

/**
 * Evaluate Late Arrival Policy (per-shift or company-wide)
 *
 * Supports:
 * - grace_minutes / permitted_late_count
 * - warning_threshold / half_day_threshold / leave_deduction_threshold / salary_deduction_threshold
 * - deduction_mode ('per_minute', 'fixed', 'percentage_daily')
 */
export function evaluateLatePolicy({
  lateMinutes = 0,
  occurrenceIndex = 1,
  dailyRate = 0,
  shift = null,
  companyLatePolicy = null,
}) {
  const shiftRule = shift?.late_rule_config && Object.keys(shift.late_rule_config).length > 0
    ? shift.late_rule_config
    : null;
  const activeRule = shiftRule?.enabled ? shiftRule : (companyLatePolicy?.enabled ? companyLatePolicy : null);

  if (String(shift?.shift_type || 'fixed') === 'flexible') {
    return { action: 'none', penaltyAmount: 0, triggerHalfDay: false, triggerLeaveDeduction: false, explanation: 'Flexible shift — lateness waived' };
  }

  if (!activeRule) {
    // Fallback to shift.late_penalty_per_minute if configured
    const perMin = Number(shift?.late_penalty_per_minute || 0);
    if (perMin > 0 && lateMinutes > 0) {
      const penaltyAmount = Math.round(perMin * lateMinutes * 100) / 100;
      return {
        action: 'salary_deduction',
        penaltyAmount,
        triggerHalfDay: false,
        triggerLeaveDeduction: false,
        explanation: `${lateMinutes} late mins × ₹${perMin.toFixed(2)}/min`,
      };
    }
    return { action: 'none', penaltyAmount: 0, triggerHalfDay: false, triggerLeaveDeduction: false, explanation: '' };
  }

  const permitted = Number(activeRule.permitted_late_count ?? 0);
  if (occurrenceIndex <= permitted) {
    return {
      action: 'permitted',
      penaltyAmount: 0,
      triggerHalfDay: false,
      triggerLeaveDeduction: false,
      explanation: `Occurrence #${occurrenceIndex} within ${permitted} permitted late arrivals`,
    };
  }

  const salaryThreshold = Number(activeRule.salary_deduction_threshold || 0);
  const leaveThreshold = Number(activeRule.leave_deduction_threshold || 0);
  const halfDayThreshold = Number(activeRule.half_day_threshold || 0);
  const warningThreshold = Number(activeRule.warning_threshold || 0);

  if (salaryThreshold > 0 && occurrenceIndex >= salaryThreshold) {
    const mode = activeRule.deduction_mode || 'fixed';
    const val = Number(activeRule.deduction_value || 0);
    let penaltyAmount = 0;
    let explanation = '';
    if (mode === 'per_minute') {
      penaltyAmount = Math.round(val * lateMinutes * 100) / 100;
      explanation = `Late #${occurrenceIndex} (>=${salaryThreshold}): ${lateMinutes} mins × ₹${val}/min`;
    } else if (mode === 'percentage_daily') {
      penaltyAmount = Math.round((dailyRate * val / 100) * 100) / 100;
      explanation = `Late #${occurrenceIndex} (>=${salaryThreshold}): ${val}% of daily rate ₹${dailyRate.toFixed(2)}`;
    } else {
      penaltyAmount = Math.round(val * 100) / 100;
      explanation = `Late #${occurrenceIndex} (>=${salaryThreshold}): Fixed penalty ₹${val}`;
    }
    return { action: 'salary_deduction', penaltyAmount, triggerHalfDay: false, triggerLeaveDeduction: false, explanation };
  }

  if (leaveThreshold > 0 && occurrenceIndex >= leaveThreshold) {
    return {
      action: 'leave_deduction',
      penaltyAmount: 0,
      triggerHalfDay: false,
      triggerLeaveDeduction: true,
      explanation: `Late #${occurrenceIndex} reached leave deduction threshold (${leaveThreshold})`,
    };
  }

  if (halfDayThreshold > 0 && occurrenceIndex >= halfDayThreshold) {
    return {
      action: 'half_day',
      penaltyAmount: 0,
      triggerHalfDay: true,
      triggerLeaveDeduction: false,
      explanation: `Late #${occurrenceIndex} reached half-day threshold (${halfDayThreshold})`,
    };
  }

  if (warningThreshold > 0 && occurrenceIndex >= warningThreshold) {
    return {
      action: 'warning',
      penaltyAmount: 0,
      triggerHalfDay: false,
      triggerLeaveDeduction: false,
      explanation: `Late #${occurrenceIndex} warning issued`,
    };
  }

  return { action: 'none', penaltyAmount: 0, triggerHalfDay: false, triggerLeaveDeduction: false, explanation: '' };
}

/**
 * Evaluate Early Leaving Policy
 */
export function evaluateEarlyLeavePolicy({
  earlyLeaveMinutes = 0,
  isEarlyRelease = false,
  dailyRate = 0,
  shift = null,
  companyEarlyPolicy = null,
}) {
  if (isEarlyRelease || earlyLeaveMinutes <= 0) {
    return { action: 'none', earlyExitMark: false, triggerHalfDay: false, penaltyAmount: 0, explanation: isEarlyRelease ? 'Approved early release' : '' };
  }

  const shiftRule = shift?.early_leave_rule_config && Object.keys(shift.early_leave_rule_config).length > 0
    ? shift.early_leave_rule_config
    : null;
  const activeRule = shiftRule?.enabled ? shiftRule : (companyEarlyPolicy?.enabled ? companyEarlyPolicy : null);

  if (!activeRule) {
    const perMin = Number(shift?.early_leave_penalty_per_minute || 0);
    if (perMin > 0) {
      const penaltyAmount = Math.round(perMin * earlyLeaveMinutes * 100) / 100;
      return {
        action: 'salary_deduction',
        earlyExitMark: true,
        triggerHalfDay: false,
        penaltyAmount,
        explanation: `${earlyLeaveMinutes} early leave mins × ₹${perMin.toFixed(2)}/min`,
      };
    }
    return { action: 'none', earlyExitMark: false, triggerHalfDay: false, penaltyAmount: 0, explanation: '' };
  }

  const allowedMinutes = Number(activeRule.allowed_early_minutes ?? 0);
  if (earlyLeaveMinutes <= allowedMinutes) {
    return { action: 'ignore', earlyExitMark: false, triggerHalfDay: false, penaltyAmount: 0, explanation: `Within allowed ${allowedMinutes}m early buffer` };
  }

  const halfDayMinutes = Number(activeRule.half_day_threshold_minutes || 0);
  const salaryMinutes = Number(activeRule.salary_deduction_threshold || 0);
  const markMinutes = Number(activeRule.early_exit_mark_threshold || allowedMinutes);

  if (halfDayMinutes > 0 && earlyLeaveMinutes > halfDayMinutes) {
    return {
      action: 'half_day',
      earlyExitMark: true,
      triggerHalfDay: true,
      penaltyAmount: 0,
      explanation: `Left ${earlyLeaveMinutes}m early (> ${halfDayMinutes}m half-day threshold)`,
    };
  }

  if (salaryMinutes > 0 && earlyLeaveMinutes >= salaryMinutes) {
    const mode = activeRule.deduction_mode || 'fixed';
    const val = Number(activeRule.deduction_value || 0);
    let penaltyAmount = 0;
    if (mode === 'per_minute') penaltyAmount = Math.round(val * earlyLeaveMinutes * 100) / 100;
    else if (mode === 'percentage_daily') penaltyAmount = Math.round((dailyRate * val / 100) * 100) / 100;
    else penaltyAmount = Math.round(val * 100) / 100;

    return {
      action: 'salary_deduction',
      earlyExitMark: true,
      triggerHalfDay: false,
      penaltyAmount,
      explanation: `Left ${earlyLeaveMinutes}m early (>= ${salaryMinutes}m threshold)`,
    };
  }

  if (earlyLeaveMinutes > markMinutes) {
    return {
      action: 'early_exit',
      earlyExitMark: true,
      triggerHalfDay: false,
      penaltyAmount: 0,
      explanation: `Early exit marked (${earlyLeaveMinutes}m > ${markMinutes}m)`,
    };
  }

  return { action: 'none', earlyExitMark: false, triggerHalfDay: false, penaltyAmount: 0, explanation: '' };
}

/**
 * Evaluate Overtime Minutes from Net Working Hours & Shift Eligibility
 */
export function evaluateOvertimeFromHours({ totalHours, shift, overtimeApproved = false }) {
  if (!shift || !shift.overtime_eligible) return 0;
  if (shift.overtime_approval_required && !overtimeApproved) return 0;
  const threshold = Number(shift.overtime_threshold_hours || shift.min_hours_full_day || 8);
  const hours = Number(totalHours || 0);
  if (!Number.isFinite(hours) || hours <= threshold) return 0;
  return Math.round((hours - threshold) * 60);
}

/**
 * Evaluate whether punching out requires an early-punch-out reason
 * (when net worked hours are below configured shift minimum full-day hours
 * and day/record is not an admin-approved early release).
 */
export function evaluateEarlyPunchOutRequirement({
  shift = null,
  totalHours = 0,
  isEarlyRelease = false,
  reason = '',
}) {
  const rawMin = Number(shift?.min_hours_full_day ?? 8);
  const minRequiredHours = Number.isFinite(rawMin) ? rawMin : 8;
  const workedHours = Number(totalHours ?? 0);
  const cleanReason = String(reason ?? '').trim();

  if (isEarlyRelease || minRequiredHours <= 0) {
    return {
      requiresReason: false,
      valid: true,
      workedHours,
      minRequiredHours: Math.max(0, minRequiredHours),
      cleanReason: cleanReason || null,
      errorMessage: null,
    };
  }

  const isBeforeMinHours = Number.isFinite(workedHours) && workedHours < minRequiredHours;
  if (!isBeforeMinHours) {
    return {
      requiresReason: false,
      valid: true,
      workedHours,
      minRequiredHours,
      cleanReason: cleanReason || null,
      errorMessage: null,
    };
  }

  if (cleanReason.length < 3) {
    return {
      requiresReason: true,
      valid: false,
      workedHours,
      minRequiredHours,
      cleanReason: null,
      errorMessage:
        cleanReason.length === 0
          ? `You have worked ${workedHours.toFixed(2)} hrs, which is below shift minimum of ${minRequiredHours.toFixed(2)} hrs. Please provide a reason for punching out early.`
          : 'Please provide a valid reason (at least 3 characters) for punching out before shift minimum hours.',
    };
  }

  return {
    requiresReason: true,
    valid: true,
    workedHours,
    minRequiredHours,
    cleanReason,
    errorMessage: null,
  };
}

/**
 * Determine whether an admin email alert should be sent when an employee punches out early.
 * Returns true ONLY when the employee left before shift end (beyond any allowed buffer)
 * or before completing minimum full-day hours, and NOT on an admin-approved Early Release day.
 */
export function shouldNotifyAdminOnEarlyPunchOut({
  isEarlyRelease = false,
  earlyLeaveMinutes = 0,
  earlyEval = null,
  earlyPunchOutReason = null,
} = {}) {
  if (isEarlyRelease) return false;
  if (earlyPunchOutReason && String(earlyPunchOutReason).trim().length > 0) return true;
  if (earlyEval?.earlyExitMark || earlyEval?.triggerHalfDay) return true;
  if (Number(earlyLeaveMinutes || 0) > 0 && earlyEval?.action !== 'ignore') return true;
  return false;
}
