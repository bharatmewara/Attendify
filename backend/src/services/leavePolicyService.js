/**
 * Leave & Sandwich Policy Calculation Service — Attendify HRMS
 *
 * Implements:
 * - Standard Indian Leave Categories (CL, SL, EL, ML, PL, BL, MRL, CO, LWP)
 * - Sandwich Rule evaluation (configurable per leave type / company policy)
 * - Working day & holiday awareness
 * - LWP balance-free application support & backdated/advance leave enforcement
 */

import { query } from '../db.js';
import { loadCompanyWeekoffConfig, evaluateDateWeekoff } from '../utils/weekoffHelper.js';

export const STANDARD_LEAVE_TYPES = [
  { name: 'Casual Leave', code: 'CL', days_per_year: 12, is_paid: true, carry_forward: false, accrual_frequency: 'yearly', sandwich_policy_enabled: false },
  { name: 'Sick Leave', code: 'SL', days_per_year: 10, is_paid: true, carry_forward: false, accrual_frequency: 'yearly', sandwich_policy_enabled: false },
  { name: 'Earned Leave', code: 'EL', days_per_year: 15, is_paid: true, carry_forward: true, max_carry_forward_days: 30, max_accumulation: 45, encashment_enabled: true, accrual_frequency: 'monthly', sandwich_policy_enabled: false },
  { name: 'Maternity Leave', code: 'ML', days_per_year: 182, is_paid: true, carry_forward: false, requires_document: true, accrual_frequency: 'none', sandwich_policy_enabled: false },
  { name: 'Paternity Leave', code: 'PL', days_per_year: 15, is_paid: true, carry_forward: false, accrual_frequency: 'none', sandwich_policy_enabled: false },
  { name: 'Bereavement Leave', code: 'BL', days_per_year: 5, is_paid: true, carry_forward: false, accrual_frequency: 'none', sandwich_policy_enabled: false },
  { name: 'Marriage Leave', code: 'MRL', days_per_year: 5, is_paid: true, carry_forward: false, accrual_frequency: 'none', sandwich_policy_enabled: false },
  { name: 'Comp Off', code: 'CO', days_per_year: 0, is_paid: true, carry_forward: false, accrual_frequency: 'none', sandwich_policy_enabled: false },
  { name: 'Leave Without Pay', code: 'LWP', days_per_year: 0, is_paid: false, carry_forward: false, accrual_frequency: 'none', sandwich_policy_enabled: false },
];

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function toDateKey(d) {
  const dt = new Date(d);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseDateUtc(dateStr) {
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function isNonWorkingDay(dateObj, workingDaysList = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], holidaySet = new Set()) {
  const key = toDateKey(dateObj);
  if (holidaySet.has(key)) return true;
  if (!Array.isArray(workingDaysList) || workingDaysList.length === 0) return false;
  const dayName = DAY_NAMES[dateObj.getUTCDay()];
  const dayNum = dateObj.getUTCDay();
  return !workingDaysList.some(
    (w) => String(w).toLowerCase() === dayName.toLowerCase() || Number(w) === dayNum,
  );
}

/**
 * Pure Sandwich Policy Calculator.
 *
 * Example:
 *  Friday Leave + Sat/Sun Weekly Off + Monday Leave:
 *   - If sandwichEnabled = true  -> chargedDays = 4, sandwichDays = 2
 *   - If sandwichEnabled = false -> chargedDays = 2, sandwichDays = 0
 *
 * @param {Object} params
 * @returns {{ totalCalendarDays: number, workingLeaveDays: number, sandwichDays: number, chargedDays: number, sandwichedDates: string[] }}
 */
export function calculateLeaveCharge({
  startDate,
  endDate,
  workingDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
  holidayDates = [],
  sandwichEnabled = false,
  adjacentApprovedLeaveDates = [],
}) {
  const start = parseDateUtc(startDate);
  const end = parseDateUtc(endDate);
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) {
    return { totalCalendarDays: 0, workingLeaveDays: 0, sandwichDays: 0, chargedDays: 0, sandwichedDates: [] };
  }

  const holidaySet = new Set((holidayDates || []).map((d) => String(d).slice(0, 10)));
  const allDates = [];
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    allDates.push(new Date(d));
  }

  let workingLeaveDays = 0;
  const offDatesInsideRange = [];

  for (const d of allDates) {
    if (isNonWorkingDay(d, workingDays, holidaySet)) {
      offDatesInsideRange.push(toDateKey(d));
    } else {
      workingLeaveDays += 1;
    }
  }

  if (!sandwichEnabled) {
    return {
      totalCalendarDays: allDates.length,
      workingLeaveDays,
      sandwichDays: 0,
      chargedDays: workingLeaveDays,
      sandwichedDates: [],
    };
  }

  // Case A: Single contiguous span covers off-days between first & last working leave day
  const sandwiched = new Set(offDatesInsideRange);

  // Case B: Separate leave request adjacent to another approved leave across off-days
  // e.g. Existing approved leave on Friday, new leave applied for Monday -> Sat & Sun sandwiched!
  if (adjacentApprovedLeaveDates && adjacentApprovedLeaveDates.length > 0) {
    const existingSet = new Set(adjacentApprovedLeaveDates.map((d) => String(d).slice(0, 10)));

    // Scan backwards up to 5 days from startDate for non-working days bridging to an existing leave
    const backBridge = [];
    for (let i = 1; i <= 5; i++) {
      const probe = new Date(start);
      probe.setUTCDate(probe.getUTCDate() - i);
      const probeKey = toDateKey(probe);
      if (existingSet.has(probeKey)) {
        backBridge.forEach((k) => sandwiched.add(k));
        break;
      }
      if (isNonWorkingDay(probe, workingDays, holidaySet)) {
        backBridge.push(probeKey);
      } else {
        break;
      }
    }

    // Scan forwards up to 5 days from endDate
    const fwdBridge = [];
    for (let i = 1; i <= 5; i++) {
      const probe = new Date(end);
      probe.setUTCDate(probe.getUTCDate() + i);
      const probeKey = toDateKey(probe);
      if (existingSet.has(probeKey)) {
        fwdBridge.forEach((k) => sandwiched.add(k));
        break;
      }
      if (isNonWorkingDay(probe, workingDays, holidaySet)) {
        fwdBridge.push(probeKey);
      } else {
        break;
      }
    }
  }

  const sandwichDays = sandwiched.size;
  return {
    totalCalendarDays: allDates.length,
    workingLeaveDays,
    sandwichDays,
    chargedDays: workingLeaveDays + sandwichDays,
    sandwichedDates: Array.from(sandwiched).sort(),
  };
}

/**
 * Resolve full leave charge using company holidays, shift weekly working days, and existing approved leaves.
 */
export async function resolveCompanyLeaveCharge({ companyId, employeeId, leaveType, startDate, endDate }) {
  const [holidaysRes, shiftRes, settingsRes, adjLeavesRes, weekoffCfg] = await Promise.all([
    query(
      `SELECT holiday_date FROM holidays
       WHERE company_id = $1::int
         AND holiday_date BETWEEN ($2::date - 7) AND ($3::date + 7)`,
      [companyId, startDate, endDate],
    ),
    query(
      `SELECT s.working_days
       FROM employee_shifts es
       JOIN shifts s ON s.id = es.shift_id
       WHERE es.employee_id = $1::int
         AND es.effective_from <= $2::date
         AND (es.effective_to IS NULL OR es.effective_to >= $2::date)
       ORDER BY es.effective_from DESC LIMIT 1`,
      [employeeId, startDate],
    ),
    query(
      `SELECT sandwich_policy_enabled FROM payroll_settings WHERE company_id = $1::int`,
      [companyId],
    ),
    query(
      `SELECT start_date, end_date FROM leave_requests
       WHERE employee_id = $1::int AND status = 'approved'
         AND end_date >= ($2::date - 7) AND start_date <= ($3::date + 7)`,
      [employeeId, startDate, endDate],
    ),
    loadCompanyWeekoffConfig(companyId),
  ]);

  let workingDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
  if (weekoffCfg?.rule?.hasExplicitRule) {
    const offSet = new Set((weekoffCfg.rule.weekly_off_days || []).map((d) => String(d).toLowerCase()));
    if (weekoffCfg.rule.saturday_policy === 'all_off') offSet.add('saturday');
    workingDays = DAY_NAMES.filter((d) => !offSet.has(d.toLowerCase()));
  } else if (shiftRes.rows[0]?.working_days) {
    const raw = shiftRes.rows[0].working_days;
    workingDays = Array.isArray(raw) ? raw : JSON.parse(raw || '[]');
  }

  const holidayDateSet = new Set(holidaysRes.rows.map((r) => toDateKey(r.holiday_date)));
  // Also factor company-declared week-offs / 2nd & 4th Saturdays across [start - 7, end + 7]
  const scanStart = parseDateUtc(startDate);
  scanStart.setUTCDate(scanStart.getUTCDate() - 7);
  const scanEnd = parseDateUtc(endDate);
  scanEnd.setUTCDate(scanEnd.getUTCDate() + 7);
  for (let d = new Date(scanStart); d <= scanEnd; d.setUTCDate(d.getUTCDate() + 1)) {
    const k = toDateKey(d);
    const wo = evaluateDateWeekoff({ dateStr: k, rule: weekoffCfg.rule, overridesMap: weekoffCfg.overridesMap });
    if (wo.isWeeklyOff) holidayDateSet.add(k);
    if (wo.isDeclaredWorking) holidayDateSet.delete(k);
  }
  const holidayDates = Array.from(holidayDateSet);
  const adjacentDates = [];
  for (const lr of adjLeavesRes.rows) {
    const s = parseDateUtc(toDateKey(lr.start_date));
    const e = parseDateUtc(toDateKey(lr.end_date));
    for (let d = new Date(s); d <= e; d.setUTCDate(d.getUTCDate() + 1)) {
      adjacentDates.push(toDateKey(d));
    }
  }

  // Only apply sandwich if leaveType or company policy explicitly enables it
  const sandwichEnabled = Boolean(
    leaveType?.sandwich_policy_enabled || settingsRes.rows[0]?.sandwich_policy_enabled,
  );

  return calculateLeaveCharge({
    startDate,
    endDate,
    workingDays,
    holidayDates,
    sandwichEnabled,
    adjacentApprovedLeaveDates: adjacentDates,
  });
}
