/**
 * Centralized Deduction Policy & Breakdown Engine — Attendify HRMS
 *
 * Single authoritative source for ALL salary deductions:
 *  - Reconciled Attendance & Leave deductions (LWP, Absent, Half-Day, Late, Early, Unauthorized)
 *  - Duplicate-prevention by work_date and source_ref_key
 *  - All 11 Deduction Policy calculation types (incl. safe AST formulas via formulaParser)
 *  - Loan EMI & Salary Advance Recovery deductions (never exceeding outstanding balance)
 *  - Indian Statutory deductions (PF, ESI, PT, TDS) with employer contributions separated
 *  - Decimal-safe integer paise arithmetic
 */

import { parseFormula } from './formulaParser.js';
import { evaluateLatePolicy, evaluateEarlyLeavePolicy } from '../utils/shiftAttendancePolicy.js';
import { calculateStatutoryDeductions, toPaise, fromPaise, roundMoney } from './statutoryService.js';

/**
 * Resolve Salary Basis amount according to configured policy basis.
 */
export function resolveSalaryBasis({
  basisType = 'gross',
  grossSalary = 0,
  basicSalary = 0,
  eligibleComponentsTotal = 0,
  fixedAmount = 0,
}) {
  switch (basisType) {
    case 'basic':
      return roundMoney(basicSalary);
    case 'eligible_components':
      return roundMoney(eligibleComponentsTotal || grossSalary);
    case 'fixed':
      return roundMoney(fixedAmount);
    case 'gross':
    default:
      return roundMoney(grossSalary);
  }
}

/**
 * Resolve Divisor according to configured divisor rule.
 */
export function resolveDivisor({
  divisorType = 'working_days',
  workingDaysRule = 26,
  calendarDays = 30,
  customDivisor = 30,
}) {
  switch (divisorType) {
    case 'calendar_days':
      return Math.max(1, Number(calendarDays || 30));
    case 'fixed_30':
      return 30;
    case 'custom':
      return Math.max(1, Number(customDivisor || 30));
    case 'working_days':
    default:
      return Math.max(1, Number(workingDaysRule || 26));
  }
}

/**
 * Reconcile attendance records and approved leave dates to ensure
 * ZERO duplicate deductions for the same calendar date.
 *
 * Rules enforced:
 *  1. Approved LWP date takes precedence over `absent` or `half_day` on that same date.
 *  2. Approved Paid Leave date is NEVER charged as absent or LWP.
 *  3. Early Release (`is_early_release = true`) waives half-day & early-leaving penalties.
 *  4. Declared Company Holidays (`holidayDates` or `status === 'holiday'`) are ALWAYS
 *     treated as Full Day Present (`presentDays += 1`) with zero absent/half-day/late/early deductions.
 *  5. Late arrival converted into Half Day (`hl_applied = true` or late rule half_day)
 *     does NOT ALSO trigger a duplicate per-minute/per-occurrence late salary penalty on that date.
 */
export function reconcileAttendanceAndLeaveEvents({
  attendanceRecords = [],
  approvedLwpDates = [],
  approvedPaidLeaveDates = [],
  holidayDates = [],
  unpaidLeaveTotalDays = 0,
  shift = null,
  payrollSettings = {},
}) {
  const holidaySet = new Set((holidayDates || []).map((d) => String(d).slice(0, 10)).filter(Boolean));
  const paidLeaveSet = new Set(approvedPaidLeaveDates.map((d) => String(d).slice(0, 10)));
  const lwpSet = new Set(approvedLwpDates.map((d) => String(d).slice(0, 10)));

  let presentDays = 0;
  let holidayDays = 0;
  let onDutyDays = 0;
  let paidLeaveAttendanceDays = 0;
  let confirmedAbsentDays = 0;
  let halfDays = 0;
  let lateOccurrences = 0;
  let totalLateMinutes = 0;
  let earlyLeaveOccurrences = 0;
  let totalEarlyLeaveMinutes = 0;
  let totalOvertimeMinutes = 0;
  let totalCompletedHours = 0;

  const seenDates = new Set();
  const absentDates = [];
  const halfDayDates = [];
  const lateRecords = [];
  const earlyLeaveRecords = [];

  for (const rec of attendanceRecords) {
    const dateKey = String(rec.work_date).slice(0, 10);
    seenDates.add(dateKey);
    const status = String(rec.status || '').toLowerCase();
    totalCompletedHours += Number(rec.total_hours || 0);
    totalOvertimeMinutes += Number(rec.overtime_minutes || 0);

    // Declared company holiday (from `holidays` table or explicit `status = 'holiday'`) ->
    // ALWAYS treated as Full Day Present with zero absent / half-day / late / early deductions.
    if (holidaySet.has(dateKey) || status === 'holiday') {
      presentDays += 1;
      holidayDays += 1;
      continue;
    }

    // Date covered by approved LWP request -> counted strictly under LWP (never double counted as absent/half-day)
    if (lwpSet.has(dateKey)) {
      continue;
    }

    // Date covered by approved Paid Leave
    if (paidLeaveSet.has(dateKey) || status === 'on_leave') {
      paidLeaveAttendanceDays += 1;
      continue;
    }

    // Early release approved (with punch-in or status present) -> ALWAYS Full Day Present (zero half-day/absent/early-leave penalty)
    if (rec.is_early_release && (rec.punch_in_time || status === 'present' || status === 'half_day')) {
      presentDays += 1;
      continue;
    }

    if (status === 'present') {
      presentDays += 1;
    } else if (status === 'on_duty') {
      presentDays += 1;
      onDutyDays += 1;
    } else if (status === 'absent') {
      confirmedAbsentDays += 1;
      absentDates.push(dateKey);
    } else if (status === 'half_day') {
      halfDays += 1;
      halfDayDates.push({ date: dateKey, hl_applied: Boolean(rec.hl_applied), id: rec.id });
    }

    const lateMins = Number(rec.late_minutes || 0);
    if (lateMins > 0) {
      lateOccurrences += 1;
      // Avoid double penalty if already converted to half_day via hl_applied
      if (!(status === 'half_day' && rec.hl_applied)) {
        totalLateMinutes += lateMins;
        lateRecords.push({ id: rec.id, date: dateKey, late_minutes: lateMins, occurrence: lateOccurrences });
      }
    }

    const earlyMins = Number(rec.early_leave_minutes || 0);
    if (earlyMins > 0 && !rec.is_early_release) {
      earlyLeaveOccurrences += 1;
      totalEarlyLeaveMinutes += earlyMins;
      earlyLeaveRecords.push({ id: rec.id, date: dateKey, early_leave_minutes: earlyMins });
    }
  }

  // Credit declared company holidays that have no attendance_records row as Full Day Present
  for (const hDate of holidaySet) {
    if (!seenDates.has(hDate) && !paidLeaveSet.has(hDate) && !lwpSet.has(hDate)) {
      presentDays += 1;
      holidayDays += 1;
    }
  }

  // Fallback: if unpaidLeaveTotalDays passed (e.g. LWP approved days incl. sandwich) > lwpSet.size, use max
  const effectiveLwpDays = Math.max(Number(unpaidLeaveTotalDays || 0), lwpSet.size);

  return {
    presentDays,
    holidayDays,
    onDutyDays,
    paidLeaveDays: Math.max(paidLeaveAttendanceDays, paidLeaveSet.size),
    unpaidLeaveDays: effectiveLwpDays,
    confirmedAbsentDays,
    halfDays,
    lateOccurrences,
    totalLateMinutes,
    earlyLeaveOccurrences,
    totalEarlyLeaveMinutes,
    totalOvertimeMinutes,
    totalCompletedHours: roundMoney(totalCompletedHours),
    absentDates,
    halfDayDates,
    lateRecords,
    earlyLeaveRecords,
  };
}

/**
 * Evaluate a single Deduction Policy row against employee salary & attendance context.
 */
export function evaluateSingleDeductionPolicy({
  policy,
  employee = {},
  salaryContext = {},
  reconciled = {},
  dailyRate = 0,
}) {
  if (!policy || !policy.is_active) return null;

  const empIds = Array.isArray(policy.employee_ids) ? policy.employee_ids.map(Number) : [];
  if (empIds.length > 0 && !empIds.includes(Number(employee.id))) {
    return null;
  }

  const deptIds = Array.isArray(policy.department_ids) ? policy.department_ids.map(Number) : [];
  if (deptIds.length > 0 && !deptIds.includes(Number(employee.department_id))) {
    return null;
  }

  const desigIds = Array.isArray(policy.designation_ids) ? policy.designation_ids.map(Number) : [];
  if (desigIds.length > 0 && !desigIds.includes(Number(employee.designation_id))) {
    return null;
  }

  if (policy.employee_group && employee.employment_type && policy.employee_group !== employee.employment_type) {
    return null;
  }

  const basicSalary = Number(salaryContext.basicSalary || 0);
  const grossSalary = Number(salaryContext.grossSalary || 0);
  const eligibleSalary = Number(salaryContext.eligibleSalary || grossSalary);
  const val = Number(policy.calculation_value || 0);

  let rawAmount = 0;
  let units = 1;
  let basisAmount = grossSalary;
  let formulaText = '';

  switch (policy.calculation_type) {
    case 'fixed':
      rawAmount = val;
      basisAmount = val;
      formulaText = `Fixed amount ₹${roundMoney(val).toLocaleString('en-IN')}`;
      break;

    case 'percentage_basic':
      basisAmount = basicSalary;
      rawAmount = (basicSalary * val) / 100;
      formulaText = `${val}% of Basic Salary (₹${roundMoney(basicSalary).toLocaleString('en-IN')})`;
      break;

    case 'percentage_gross':
      basisAmount = grossSalary;
      rawAmount = (grossSalary * val) / 100;
      formulaText = `${val}% of Gross Salary (₹${roundMoney(grossSalary).toLocaleString('en-IN')})`;
      break;

    case 'percentage_eligible':
      basisAmount = eligibleSalary;
      rawAmount = (eligibleSalary * val) / 100;
      formulaText = `${val}% of Eligible Components (₹${roundMoney(eligibleSalary).toLocaleString('en-IN')})`;
      break;

    case 'per_day': {
      units = policy.category === 'leave'
        ? Number(reconciled.unpaidLeaveDays || 0)
        : Number(reconciled.confirmedAbsentDays || 0);
      const dayRate = val > 0 ? val : dailyRate;
      basisAmount = dayRate;
      rawAmount = dayRate * units;
      formulaText = `${units} day(s) × ₹${roundMoney(dayRate).toLocaleString('en-IN')}/day`;
      break;
    }

    case 'per_hour': {
      const hours = (Number(reconciled.totalLateMinutes || 0) + Number(reconciled.totalEarlyLeaveMinutes || 0)) / 60;
      units = roundMoney(hours);
      const hrRate = val > 0 ? val : (dailyRate / 8);
      basisAmount = hrRate;
      rawAmount = hrRate * hours;
      formulaText = `${units} hr(s) × ₹${roundMoney(hrRate).toLocaleString('en-IN')}/hr`;
      break;
    }

    case 'half_day': {
      units = Number(reconciled.halfDays || 0);
      const pct = val > 0 ? val : 50;
      basisAmount = dailyRate;
      rawAmount = dailyRate * (pct / 100) * units;
      formulaText = `${units} half day(s) × ${pct}% of ₹${roundMoney(dailyRate).toLocaleString('en-IN')}`;
      break;
    }

    case 'full_day': {
      units = Number(reconciled.confirmedAbsentDays || 0);
      basisAmount = dailyRate;
      rawAmount = dailyRate * units;
      formulaText = `${units} absent day(s) × ₹${roundMoney(dailyRate).toLocaleString('en-IN')}`;
      break;
    }

    case 'per_occurrence': {
      units = policy.category === 'attendance'
        ? Number(reconciled.lateOccurrences || 0)
        : 1;
      basisAmount = val;
      rawAmount = val * units;
      formulaText = `${units} occurrence(s) × ₹${roundMoney(val).toLocaleString('en-IN')}`;
      break;
    }

    case 'emi':
      basisAmount = val;
      rawAmount = val;
      formulaText = `Configured EMI ₹${roundMoney(val).toLocaleString('en-IN')}`;
      break;

    case 'formula': {
      const expr = policy.formula_expression || '0';
      rawAmount = parseFormula(expr, {
        basic: basicSalary,
        gross: grossSalary,
        eligible: eligibleSalary,
        daily_rate: dailyRate,
        present_days: reconciled.presentDays || 0,
        absent_days: reconciled.confirmedAbsentDays || 0,
        half_days: reconciled.halfDays || 0,
        lwp_days: reconciled.unpaidLeaveDays || 0,
        late_minutes: reconciled.totalLateMinutes || 0,
        value: val,
      });
      basisAmount = grossSalary;
      formulaText = `Formula: ${expr}`;
      break;
    }

    default:
      rawAmount = 0;
  }

  let finalAmount = roundMoney(Math.max(0, rawAmount));
  if (policy.max_monthly_amount !== null && policy.max_monthly_amount !== undefined) {
    const cap = Number(policy.max_monthly_amount);
    if (Number.isFinite(cap) && cap >= 0 && finalAmount > cap) {
      finalAmount = roundMoney(cap);
      formulaText += ` (capped at max ₹${cap.toLocaleString('en-IN')})`;
    }
  }

  if (finalAmount <= 0) return null;

  return {
    policy_id: policy.id,
    deduction_code: `POLICY_${policy.id}`,
    deduction_name: policy.name,
    category: policy.category || 'other',
    calculation_type: policy.calculation_type,
    original_basis_amount: roundMoney(basisAmount),
    rate_or_value: val,
    units_or_occurrences: units,
    formula_text: formulaText,
    explanation: policy.description || formulaText,
    calculated_amount: finalAmount,
    max_limit: policy.max_monthly_amount != null ? Number(policy.max_monthly_amount) : null,
    approval_status: policy.approval_required ? 'pending_approval' : 'approved',
    source_type: 'policy',
    source_id: policy.id,
    source_ref_key: `POLICY_${policy.id}`,
    is_employer_only: false,
  };
}

/**
 * Compute Complete Employee Deduction Breakdown (Pure + Transparent + Duplicate-Free)
 *
 * Used identically for:
 *  - Production Payroll Cycle Execution
 *  - Payroll Preview & What-If Policy Simulator
 *  - Deduction Rule Impact Preview
 */
export function calculateAllEmployeeDeductions({
  employee = {},
  salaryContext = {}, // { basicSalary, grossSalary, eligibleSalary, ctc }
  payrollSettings = {},
  statutorySettings = null,
  taxDeclaration = null,
  shift = null,
  reconciled = {},
  policies = [],
  activeLoans = [],
  activeAdvances = [],
  templateDeductions = [],
  calendarDays = 30,
  cycleMonth,
  cycleYear,
  periodStart,
}) {
  const ledger = [];
  const employerContributions = [];
  const usedKeys = new Set();

  const pushUnique = (item) => {
    if (!item || Number(item.calculated_amount || 0) <= 0) return;
    if (usedKeys.has(item.source_ref_key)) return; // Duplicate prevention invariant
    usedKeys.add(item.source_ref_key);
    ledger.push(item);
  };

  const basicSalary = Number(salaryContext.basicSalary || 0);
  const grossSalary = Number(salaryContext.grossSalary || 0);
  const eligibleSalary = Number(salaryContext.eligibleSalary || grossSalary);
  const workingDaysRule = Number(payrollSettings.working_days_rule || 26);

  // Determine default daily rate for Attendance/LWP
  const lwpBasisAmount = resolveSalaryBasis({
    basisType: payrollSettings.lwp_salary_basis || 'gross',
    grossSalary,
    basicSalary,
    eligibleComponentsTotal: eligibleSalary,
    fixedAmount: payrollSettings.lwp_fixed_daily_amount || 0,
  });
  const lwpDivisor = resolveDivisor({
    divisorType: payrollSettings.lwp_divisor_type || 'working_days',
    workingDaysRule,
    calendarDays,
    customDivisor: payrollSettings.lwp_custom_divisor || 30,
  });
  const lwpDailyRate = payrollSettings.lwp_salary_basis === 'fixed'
    ? Number(payrollSettings.lwp_fixed_daily_amount || 0)
    : roundMoney(lwpBasisAmount / lwpDivisor);

  // Track if admin created an explicit override policy for each built-in attendance category
  const automaticPolicies = (policies || []).filter((p) => p.is_active && p.automatic !== false && !p.approval_required);

  // 1. LWP Deduction
  const lwpDays = Number(reconciled.unpaidLeaveDays || 0);
  if (lwpDays > 0 && lwpDailyRate > 0) {
    const amount = roundMoney(lwpDays * lwpDailyRate);
    pushUnique({
      deduction_code: 'LWP',
      deduction_name: 'Leave Without Pay (LWP)',
      category: 'leave',
      calculation_type: 'per_day',
      original_basis_amount: lwpBasisAmount,
      rate_or_value: lwpDailyRate,
      units_or_occurrences: lwpDays,
      divisor: lwpDivisor,
      formula_text: `₹${lwpBasisAmount.toLocaleString('en-IN')} ÷ ${lwpDivisor} × ${lwpDays} day(s)`,
      explanation: `Per Day = ₹${lwpBasisAmount.toLocaleString('en-IN')} / ${lwpDivisor} = ₹${lwpDailyRate.toLocaleString('en-IN')}. LWP Deduction = ₹${lwpDailyRate.toLocaleString('en-IN')} × ${lwpDays} = ₹${amount.toLocaleString('en-IN')}.`,
      calculated_amount: amount,
      source_type: 'leave',
      source_ref_key: 'ATT_LWP',
      is_employer_only: false,
    });
  }

  // 2. Confirmed Full-Day Absence Deduction
  const absentDays = Number(reconciled.confirmedAbsentDays || 0);
  const absentEnabled = payrollSettings.absent_deduction_enabled !== false;
  if (absentEnabled && absentDays > 0) {
    const absBasis = resolveSalaryBasis({
      basisType: payrollSettings.absent_deduction_basis || payrollSettings.lwp_salary_basis || 'gross',
      grossSalary,
      basicSalary,
      eligibleComponentsTotal: eligibleSalary,
    });
    const absDailyRate = roundMoney(absBasis / lwpDivisor);
    let absentAmount = roundMoney(absentDays * absDailyRate);
    const maxAbs = payrollSettings.absent_max_monthly_amount != null ? Number(payrollSettings.absent_max_monthly_amount) : null;
    if (maxAbs !== null && absentAmount > maxAbs) {
      absentAmount = roundMoney(maxAbs);
    }
    pushUnique({
      deduction_code: 'ABSENT',
      deduction_name: 'Confirmed Absence Deduction',
      category: 'attendance',
      calculation_type: 'full_day',
      original_basis_amount: absBasis,
      rate_or_value: absDailyRate,
      units_or_occurrences: absentDays,
      divisor: lwpDivisor,
      formula_text: `₹${absBasis.toLocaleString('en-IN')} ÷ ${lwpDivisor} × ${absentDays} day(s)`,
      explanation: `${absentDays} confirmed absent day(s) × daily rate ₹${absDailyRate.toLocaleString('en-IN')}.`,
      calculated_amount: absentAmount,
      max_limit: maxAbs,
      source_type: 'attendance',
      source_ref_key: 'ATT_ABSENT',
      is_employer_only: false,
    });
  }

  // 3. Half-Day Deduction
  const explicitHalfDayPolicy = automaticPolicies.find((p) => p.category === 'attendance' && p.calculation_type === 'half_day');
  const halfDaysRaw = Number(reconciled.halfDays || 0);
  const halfDayCap = payrollSettings.half_day_max_monthly_count != null ? Number(payrollSettings.half_day_max_monthly_count) : null;
  const halfDaysApplied = halfDayCap !== null ? Math.min(halfDaysRaw, halfDayCap) : halfDaysRaw;

  if (explicitHalfDayPolicy) {
    const evalItem = evaluateSingleDeductionPolicy({
      policy: explicitHalfDayPolicy,
      employee,
      salaryContext: { basicSalary, grossSalary, eligibleSalary },
      reconciled: { ...reconciled, halfDays: halfDaysApplied },
      dailyRate: lwpDailyRate,
    });
    if (evalItem) {
      evalItem.source_ref_key = 'ATT_HALF_DAY';
      pushUnique(evalItem);
    }
  } else if (payrollSettings.half_day_auto_apply !== false && halfDaysApplied > 0) {
    const hdPct = Number(payrollSettings.half_day_deduction_pct ?? 50);
    const hdBasis = resolveSalaryBasis({
      basisType: payrollSettings.half_day_deduction_basis || 'gross',
      grossSalary,
      basicSalary,
      eligibleComponentsTotal: eligibleSalary,
    });
    const hdDailyRate = roundMoney(hdBasis / lwpDivisor);
    const perHalfDay = roundMoney(hdDailyRate * (hdPct / 100));
    const hdAmount = roundMoney(halfDaysApplied * perHalfDay);
    pushUnique({
      deduction_code: 'HALF_DAY',
      deduction_name: 'Half Day Deduction',
      category: 'attendance',
      calculation_type: 'half_day',
      original_basis_amount: hdBasis,
      rate_or_value: hdPct,
      units_or_occurrences: halfDaysApplied,
      divisor: lwpDivisor,
      formula_text: `${halfDaysApplied} half day(s) × ${hdPct}% × ₹${hdDailyRate.toLocaleString('en-IN')}/day`,
      explanation: `${halfDaysApplied} half day(s) @ ${hdPct}% of daily rate ₹${hdDailyRate.toLocaleString('en-IN')} = ₹${hdAmount.toLocaleString('en-IN')}.`,
      calculated_amount: hdAmount,
      source_type: 'attendance',
      source_ref_key: 'ATT_HALF_DAY',
      is_employer_only: false,
    });
  }

  // 4. Late Coming Policy / Penalty
  if (payrollSettings.late_penalty_enabled !== false && reconciled.lateRecords?.length > 0) {
    let totalLatePenalty = 0;
    const lateExplanations = [];
    let chargeableOccurrences = 0;

    for (const lr of reconciled.lateRecords) {
      const ev = evaluateLatePolicy({
        lateMinutes: lr.late_minutes,
        occurrenceIndex: lr.occurrence,
        dailyRate: lwpDailyRate,
        shift,
        companyLatePolicy: payrollSettings.late_policy_config,
      });
      if (ev.penaltyAmount > 0) {
        totalLatePenalty += ev.penaltyAmount;
        chargeableOccurrences += 1;
        lateExplanations.push(ev.explanation);
      } else if (ev.triggerHalfDay) {
        // Late escalated into Half Day -> add half-day deduction if not already marked half_day
        const hdAmount = roundMoney(lwpDailyRate * (Number(payrollSettings.half_day_deduction_pct ?? 50) / 100));
        if (hdAmount > 0) {
          pushUnique({
            deduction_code: 'LATE_HALF_DAY',
            deduction_name: 'Late Arrival Half-Day Escalation',
            category: 'attendance',
            calculation_type: 'half_day',
            original_basis_amount: lwpBasisAmount,
            rate_or_value: Number(payrollSettings.half_day_deduction_pct ?? 50),
            units_or_occurrences: 1,
            formula_text: ev.explanation,
            explanation: `${ev.explanation} on ${lr.date}`,
            calculated_amount: hdAmount,
            source_type: 'attendance',
            source_id: lr.id,
            source_ref_key: `ATT_LATE_HD_${lr.date}`,
            is_employer_only: false,
          });
        }
      }
    }

    if (totalLatePenalty > 0) {
      pushUnique({
        deduction_code: 'LATE_PENALTY',
        deduction_name: 'Late Coming Deduction',
        category: 'attendance',
        calculation_type: 'per_occurrence',
        original_basis_amount: lwpDailyRate,
        rate_or_value: roundMoney(totalLatePenalty / Math.max(1, chargeableOccurrences)),
        units_or_occurrences: chargeableOccurrences,
        formula_text: lateExplanations.slice(0, 2).join('; ') + (lateExplanations.length > 2 ? ` (+${lateExplanations.length - 2} more)` : ''),
        explanation: `${chargeableOccurrences} applicable late occurrence(s) totaling ${reconciled.totalLateMinutes} late mins.`,
        calculated_amount: roundMoney(totalLatePenalty),
        source_type: 'attendance',
        source_ref_key: 'ATT_LATE_PENALTY',
        is_employer_only: false,
      });
    }
  }

  // 5. Early Leaving Policy / Penalty
  if (reconciled.earlyLeaveRecords?.length > 0) {
    let totalEarlyPenalty = 0;
    const earlyNotes = [];
    for (const er of reconciled.earlyLeaveRecords) {
      const ev = evaluateEarlyLeavePolicy({
        earlyLeaveMinutes: er.early_leave_minutes,
        isEarlyRelease: false,
        dailyRate: lwpDailyRate,
        shift,
        companyEarlyPolicy: payrollSettings.early_leave_policy_config,
      });
      if (ev.penaltyAmount > 0) {
        totalEarlyPenalty += ev.penaltyAmount;
        earlyNotes.push(ev.explanation);
      }
    }
    if (totalEarlyPenalty > 0) {
      pushUnique({
        deduction_code: 'EARLY_PENALTY',
        deduction_name: 'Early Leaving Deduction',
        category: 'attendance',
        calculation_type: 'per_occurrence',
        original_basis_amount: lwpDailyRate,
        rate_or_value: roundMoney(totalEarlyPenalty / reconciled.earlyLeaveRecords.length),
        units_or_occurrences: reconciled.earlyLeaveRecords.length,
        formula_text: earlyNotes[0] || `${reconciled.totalEarlyLeaveMinutes} mins early`,
        explanation: `${reconciled.earlyLeaveRecords.length} early departure(s) totaling ${reconciled.totalEarlyLeaveMinutes} minutes.`,
        calculated_amount: roundMoney(totalEarlyPenalty),
        source_type: 'attendance',
        source_ref_key: 'ATT_EARLY_PENALTY',
        is_employer_only: false,
      });
    }
  }

  // 6. Unauthorized Absence Additional Penalty (if explicitly configured)
  const unauthCfg = payrollSettings.unauthorized_absence_policy || {};
  if (unauthCfg.enabled && absentDays > 0 && Number(unauthCfg.additional_penalty_amount || 0) > 0) {
    const perDayPenalty = Number(unauthCfg.additional_penalty_amount);
    let penaltyAmt = roundMoney(perDayPenalty * absentDays);
    if (unauthCfg.max_monthly_deduction != null) {
      penaltyAmt = Math.min(penaltyAmt, Number(unauthCfg.max_monthly_deduction));
    }
    pushUnique({
      deduction_code: 'UNAUTH_ABSENCE',
      deduction_name: 'Unauthorized Absence Penalty',
      category: 'attendance',
      calculation_type: 'per_occurrence',
      original_basis_amount: perDayPenalty,
      rate_or_value: perDayPenalty,
      units_or_occurrences: absentDays,
      formula_text: `${absentDays} day(s) × ₹${perDayPenalty.toLocaleString('en-IN')} penalty`,
      explanation: `Unauthorized absence policy applied for ${absentDays} confirmed absent day(s).`,
      calculated_amount: roundMoney(penaltyAmt),
      max_limit: unauthCfg.max_monthly_deduction != null ? Number(unauthCfg.max_monthly_deduction) : null,
      source_type: 'attendance',
      source_ref_key: 'ATT_UNAUTH_PENALTY',
      is_employer_only: false,
    });
  }

  // 7. Loan EMI Deductions (never exceeds outstanding_balance, paused/closed skipped)
  for (const loan of activeLoans || []) {
    if (loan.status !== 'active' || Number(loan.outstanding_balance || 0) <= 0) continue;
    const started = (Number(cycleYear) > Number(loan.recovery_start_year)) ||
      (Number(cycleYear) === Number(loan.recovery_start_year) && Number(cycleMonth) >= Number(loan.recovery_start_month));
    if (!started) continue;
    if (loan.recovery_end_year && loan.recovery_end_month) {
      const pastEnd = (Number(cycleYear) > Number(loan.recovery_end_year)) ||
        (Number(cycleYear) === Number(loan.recovery_end_year) && Number(cycleMonth) > Number(loan.recovery_end_month));
      if (pastEnd) continue;
    }

    const emiDue = roundMoney(Math.min(Number(loan.emi_amount || 0), Number(loan.outstanding_balance || 0)));
    if (emiDue > 0) {
      pushUnique({
        deduction_code: `LOAN_${loan.id}`,
        deduction_name: `Loan EMI Recovery (${loan.loan_reference || loan.loan_type})`,
        category: 'loan',
        calculation_type: 'emi',
        original_basis_amount: Number(loan.outstanding_balance),
        rate_or_value: Number(loan.emi_amount),
        units_or_occurrences: 1,
        formula_text: `EMI #${Number(loan.paid_emis || 0) + 1}/${loan.emi_count} (Bal: ₹${Number(loan.outstanding_balance).toLocaleString('en-IN')})`,
        explanation: `Loan EMI recovery against ${loan.loan_reference || `Loan #${loan.id}`}; remaining balance after deduction will be ₹${roundMoney(Number(loan.outstanding_balance) - emiDue).toLocaleString('en-IN')}.`,
        calculated_amount: emiDue,
        source_type: 'loan',
        source_id: loan.id,
        source_ref_key: `LOAN_${loan.id}`,
        is_employer_only: false,
      });
    }
  }

  // 8. Salary Advance Recoveries (never exceeds outstanding_amount)
  for (const adv of activeAdvances || []) {
    if (adv.status !== 'active' || Number(adv.outstanding_amount || 0) <= 0) continue;
    const started = (Number(cycleYear) > Number(adv.recovery_start_year)) ||
      (Number(cycleYear) === Number(adv.recovery_start_year) && Number(cycleMonth) >= Number(adv.recovery_start_month));
    if (!started) continue;

    const recDue = roundMoney(Math.min(Number(adv.installment_amount || adv.outstanding_amount || 0), Number(adv.outstanding_amount || 0)));
    if (recDue > 0) {
      pushUnique({
        deduction_code: `ADVANCE_${adv.id}`,
        deduction_name: `Salary Advance Recovery (${adv.advance_reference || `ADV-${adv.id}`})`,
        category: 'advance',
        calculation_type: 'emi',
        original_basis_amount: Number(adv.outstanding_amount),
        rate_or_value: Number(adv.installment_amount),
        units_or_occurrences: 1,
        formula_text: `Recovery ₹${recDue.toLocaleString('en-IN')} of ₹${Number(adv.outstanding_amount).toLocaleString('en-IN')} balance`,
        explanation: `Salary advance recovery (${adv.recovery_schedule}); remaining advance balance = ₹${roundMoney(Number(adv.outstanding_amount) - recDue).toLocaleString('en-IN')}.`,
        calculated_amount: recDue,
        source_type: 'advance',
        source_id: adv.id,
        source_ref_key: `ADVANCE_${adv.id}`,
        is_employer_only: false,
      });
    }
  }

  // 9. Statutory Deductions (PF, ESI, PT, TDS)
  const statResult = calculateStatutoryDeductions({
    statutorySettings,
    taxDeclaration,
    basicSalary,
    grossSalary,
    periodStart,
    payrollMonth: cycleMonth,
  });
  for (const sd of statResult.employeeDeductions) {
    pushUnique(sd);
  }
  for (const ec of statResult.employerContributions) {
    employerContributions.push(ec);
  }

  // 10. Custom / Additional Active Policies from `deduction_policies`
  for (const policy of automaticPolicies) {
    // Avoid duplicating built-in attendance half_day or statutory types handled above
    if (policy.category === 'attendance' && ['half_day', 'full_day', 'per_day'].includes(policy.calculation_type)) continue;
    if (policy.category === 'leave') continue;
    if (policy.frequency === 'one_time' && policy.one_time_applied_cycle_id) continue;

    const evaluated = evaluateSingleDeductionPolicy({
      policy,
      employee,
      salaryContext: { basicSalary, grossSalary, eligibleSalary },
      reconciled,
      dailyRate: lwpDailyRate,
    });
    if (evaluated) {
      pushUnique(evaluated);
    }
  }

  // 11. Template-defined Deduction Components (avoid duplicate PF/ESI/PT/HALF_DAY if statutory already enabled)
  for (const tc of templateDeductions || []) {
    const code = String(tc.component_code || '').toUpperCase();
    if (code === 'HALF_DAY' && usedKeys.has('ATT_HALF_DAY')) continue;
    if ((code === 'PF' || code === 'EPF') && usedKeys.has('STATUTORY_PF_EE')) continue;
    if (code === 'ESI' && usedKeys.has('STATUTORY_ESI_EE')) continue;
    if (code === 'PT' && usedKeys.has('STATUTORY_PT')) continue;
    if (code === 'TDS' && usedKeys.has('STATUTORY_TDS')) continue;

    const amt = roundMoney(tc.amount);
    if (amt > 0) {
      pushUnique({
        component_id: tc.component_id,
        deduction_code: code || tc.component_name,
        deduction_name: tc.component_name,
        category: 'other',
        calculation_type: tc.calculation_type || 'fixed',
        original_basis_amount: grossSalary,
        rate_or_value: amt,
        units_or_occurrences: 1,
        formula_text: `Template component (${tc.calculation_type || 'fixed'})`,
        explanation: `Configured in salary template (${tc.component_name}).`,
        calculated_amount: amt,
        source_type: 'template',
        source_id: tc.component_id,
        source_ref_key: `TEMPLATE_${code || tc.component_id}`,
        is_employer_only: false,
      });
    }
  }

  // Sum totals in integer paise (decimal-safe!)
  const totalDeductionsPaise = ledger.reduce((sum, d) => sum + toPaise(d.calculated_amount), 0);
  const totalDeductions = fromPaise(totalDeductionsPaise);

  // Category summaries
  const categoryTotals = {
    statutory: 0,
    attendance: 0,
    leave: 0,
    loan: 0,
    advance: 0,
    other: 0,
  };
  for (const item of ledger) {
    const cat = categoryTotals[item.category] !== undefined ? item.category : 'other';
    categoryTotals[cat] = fromPaise(toPaise(categoryTotals[cat]) + toPaise(item.calculated_amount));
  }

  return {
    ledger,
    employerContributions,
    totalDeductions,
    categoryTotals,
    lwpDailyRate,
    lwpDivisor,
    lwpBasisAmount,
  };
}
