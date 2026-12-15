/**
 * Payroll Calculation Engine — Attendify Enterprise HRMS
 *
 * Unified, Transparent, Decimal-Safe Payroll & Deduction Flow:
 * 1. Load employee profile, salary assignment, template components, shift & settings
 * 2. Reconcile attendance records & approved leave (paid vs LWP) with zero overlap
 * 3. Resolve monthly eligible earnings (+ overtime, approved incentives, target bonus)
 * 4. Run centralized `calculateAllEmployeeDeductions` (LWP, Absent, Half-Day, Late,
 *    Early Leaving, Loans, Advances, Indian Statutory PF/ESI/PT/TDS, & Custom Policies)
 * 5. Support in-memory Preview & What-If Simulation (`simulateOnly`) without DB mutation
 * 6. Persist immutable snapshots + itemized `payroll_deduction_ledger` + loan/advance links
 */

import { query } from '../db.js';
import { parseFormula } from './formulaParser.js';
import {
  reconcileAttendanceAndLeaveEvents,
  calculateAllEmployeeDeductions,
} from './deductionEngine.js';
import { toPaise, fromPaise, roundMoney } from './statutoryService.js';
import {
  getCompanyIncentiveRules,
  sumSalesContributionForSubmissions,
} from './financialCalculationService.js';

function resolveComponentValue(component, resolvedMap, context = {}) {
  const vars = { ...resolvedMap, ...context };

  switch (component.calculation_type) {
    case 'fixed':
      return Number(component.effective_value ?? component.default_value ?? 0);

    case 'percentage': {
      const pctOfRaw = component.effective_percentage_of ?? component.percentage_of;
      const pctOf = pctOfRaw ? String(pctOfRaw).trim().toLowerCase() : '';
      const selfCode = String(component.component_code || '').trim().toLowerCase();
      const base = pctOf
        ? (vars[pctOf] ?? 0)
        : (selfCode === 'basic'
            ? (vars['gross'] ?? vars['ctc'] ?? 0)
            : (vars['basic'] ?? vars['gross'] ?? vars['ctc'] ?? 0));
      const pct = Number(component.effective_percentage ?? component.percentage_value ?? 0);
      return (pct / 100) * base;
    }

    case 'formula': {
      const expr = component.effective_formula ?? component.formula_expression ?? '';
      return parseFormula(expr, vars);
    }

    case 'dynamic':
      return Number(vars[component.component_code.toLowerCase()] ?? 0);

    default:
      return 0;
  }
}

function resolveAllComponents(components, context = {}) {
  const resolvedMap = { ...context };
  const MAX_PASSES = 5;

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    for (const comp of components) {
      const amount = resolveComponentValue(comp, resolvedMap, context);
      resolvedMap[comp.component_code.toLowerCase()] = amount;
    }
  }

  return components.map((comp) => ({
    component_id: comp.id,
    component_name: comp.component_name,
    component_code: comp.component_code,
    component_type: comp.component_type,
    calculation_type: comp.calculation_type,
    is_taxable: comp.is_taxable,
    amount: roundMoney(resolvedMap[comp.component_code.toLowerCase()] ?? 0),
    sort_order: comp.sort_order ?? comp.display_order ?? 0,
  }));
}

export async function getEmployeeSalaryAssignment(employeeId, companyId, periodEnd) {
  const result = await query(
    `SELECT esa.*, sst.template_name
     FROM employee_salary_assignments esa
     JOIN salary_structure_templates sst ON esa.template_id = sst.id
     WHERE esa.employee_id = $1
       AND esa.company_id  = $2
       AND esa.salary_status = 'active'
       AND esa.effective_from <= $3
       AND (esa.effective_to IS NULL OR esa.effective_to >= $3)
     ORDER BY esa.effective_from DESC
     LIMIT 1`,
    [employeeId, companyId, periodEnd],
  );
  return result.rows[0] ?? null;
}

function isVariableDynamicComponent(comp) {
  const code = String(comp?.component_code || '').toLowerCase();
  const name = String(comp?.component_name || '').toLowerCase();
  return (
    comp?.calculation_type === 'dynamic'
    || code === 'incentive'
    || code === 'bonus'
    || code === 'overtime'
    || name.includes('incentive')
    || name.includes('target achievement')
  );
}

/**
 * Resolve template components against an assigned Monthly Gross Salary & Annual CTC,
 * ensuring non-dynamic earning components automatically divide to match Monthly Gross
 * with paisa-exact precision (zero mismatch).
 */
export function resolveTemplateComponentsForGross(
  components = [],
  { grossSalary = 0, ctc = 0, componentOverrides = null, extraContext = {} } = {},
) {
  const targetGross = roundMoney(Number(grossSalary || (ctc ? Number(ctc) / 12 : 0)));
  const targetCtc = roundMoney(Number(ctc || targetGross * 12));

  const overrideMap = new Map();
  if (Array.isArray(componentOverrides)) {
    for (const ov of componentOverrides) {
      if (ov && ov.component_id != null && ov.amount !== '' && ov.amount != null && Number.isFinite(Number(ov.amount))) {
        overrideMap.set(Number(ov.component_id), roundMoney(Number(ov.amount)));
      }
    }
  }

  // Build effective component list (applying any per-assignment fixed overrides on matching component IDs)
  const effectiveComps = components.map((comp) => {
    const ovAmt = overrideMap.get(Number(comp.component_id ?? comp.id));
    if (ovAmt !== undefined && comp.component_type === 'earning' && !isVariableDynamicComponent(comp)) {
      return {
        ...comp,
        calculation_type: 'fixed',
        effective_value: ovAmt,
        default_value: ovAmt,
      };
    }
    return comp;
  });

  const baseCtx = {
    ctc: targetCtc,
    gross: targetGross,
    gross_salary: targetGross,
    ...extraContext,
  };

  const initialResolved = resolveAllComponents(effectiveComps, baseCtx);
  const compMetaById = new Map(effectiveComps.map((c) => [c.component_id ?? c.id, c]));

  // Reconcile fixed contractual earning components against targetGross (skip if explicit overrides match)
  const fixedEarnings = initialResolved.filter(
    (c) => c.component_type === 'earning' && !isVariableDynamicComponent(compMetaById.get(c.component_id) || c),
  );

  if (targetGross > 0 && fixedEarnings.length > 0) {
    const targetPaise = toPaise(targetGross);
    const currentPaise = fixedEarnings.reduce((sum, c) => sum + toPaise(c.amount), 0);

    if (currentPaise !== targetPaise) {
      // Case 1: Template has zero-value fixed balancing component (e.g. Special Allowance = 0) & remainder > 0
      const zeroFixedBalancers = fixedEarnings.filter((c) => {
        const meta = compMetaById.get(c.component_id);
        return meta?.calculation_type === 'fixed' && toPaise(c.amount) === 0;
      });

      if (zeroFixedBalancers.length > 0 && currentPaise < targetPaise) {
        const diffPaise = targetPaise - currentPaise;
        const perSlot = Math.floor(diffPaise / zeroFixedBalancers.length);
        let rem = diffPaise - perSlot * zeroFixedBalancers.length;
        zeroFixedBalancers.forEach((slot, idx) => {
          const add = perSlot + (idx === zeroFixedBalancers.length - 1 ? rem : 0);
          slot.amount = fromPaise(add);
        });
      } else if (currentPaise > 0) {
        // Case 2: Scale proportionally so relative ratios are preserved and total === targetGross exact
        let allocatedPaise = 0;
        fixedEarnings.forEach((comp, idx) => {
          if (idx === fixedEarnings.length - 1) {
            comp.amount = fromPaise(Math.max(0, targetPaise - allocatedPaise));
          } else {
            const p = Math.round((toPaise(comp.amount) * targetPaise) / currentPaise);
            comp.amount = fromPaise(p);
            allocatedPaise += p;
          }
        });
      } else {
        // Case 3: Every earning defaulted to 0 -> split evenly across active earning components
        const perSlot = Math.floor(targetPaise / fixedEarnings.length);
        let rem = targetPaise - perSlot * fixedEarnings.length;
        fixedEarnings.forEach((comp, idx) => {
          comp.amount = fromPaise(perSlot + (idx === fixedEarnings.length - 1 ? rem : 0));
        });
      }
    }
  }

  // Re-evaluate deduction components using final divided earning component context
  const finalEarningContext = { ...baseCtx };
  for (const c of initialResolved) {
    if (c.component_type === 'earning' && c.component_code) {
      finalEarningContext[c.component_code.toLowerCase()] = Number(c.amount || 0);
    }
  }

  const deductionComps = effectiveComps.filter((c) => c.component_type === 'deduction');
  if (deductionComps.length > 0) {
    const resolvedDeds = resolveAllComponents(deductionComps, finalEarningContext);
    const dedMap = new Map(resolvedDeds.map((d) => [d.component_id, d.amount]));
    for (const c of initialResolved) {
      if (c.component_type === 'deduction' && dedMap.has(c.component_id)) {
        c.amount = dedMap.get(c.component_id);
      }
    }
  }

  return initialResolved;
}

/**
 * Resolve an employee's active salary assignment + components (with legacy salary_structures fallback)
 * for admin profile / overview display without duplicating formula logic.
 */
export async function getEmployeeSalarySummary(employeeId, companyId, asOfDate = new Date()) {
  const dateStr = typeof asOfDate === 'string'
    ? asOfDate.slice(0, 10)
    : asOfDate.toISOString().slice(0, 10);

  let assignmentResult = await query(
    `SELECT esa.*, sst.template_name, sst.description AS template_description
     FROM employee_salary_assignments esa
     JOIN salary_structure_templates sst ON esa.template_id = sst.id
     WHERE esa.employee_id = $1
       AND ($2::int IS NULL OR esa.company_id = $2)
       AND esa.salary_status = 'active'
       AND esa.effective_from <= $3
       AND (esa.effective_to IS NULL OR esa.effective_to >= $3)
     ORDER BY esa.effective_from DESC
     LIMIT 1`,
    [employeeId, companyId || null, dateStr],
  );

  // If no assignment covers today yet (e.g. future effective_from), pick latest active assignment
  if (!assignmentResult.rows.length) {
    assignmentResult = await query(
      `SELECT esa.*, sst.template_name, sst.description AS template_description
       FROM employee_salary_assignments esa
       JOIN salary_structure_templates sst ON esa.template_id = sst.id
       WHERE esa.employee_id = $1
         AND ($2::int IS NULL OR esa.company_id = $2)
         AND esa.salary_status = 'active'
       ORDER BY esa.effective_from DESC
       LIMIT 1`,
      [employeeId, companyId || null],
    );
  }

  const assignment = assignmentResult.rows[0];
  if (assignment) {
    const rawComponents = await getTemplateComponents(assignment.template_id, assignment.company_id);
    const grossSalary = Number(assignment.gross_salary || (assignment.ctc ? Number(assignment.ctc) / 12 : 0));
    const components = resolveTemplateComponentsForGross(rawComponents, {
      grossSalary,
      ctc: Number(assignment.ctc || 0),
      componentOverrides: assignment.component_overrides,
    });
    const basicComp = components.find((c) => c.component_code?.toLowerCase() === 'basic' || c.component_name?.toLowerCase().includes('basic'));
    const resolvedEarningsGross = components
      .filter((c) => c.component_type === 'earning' && c.calculation_type !== 'dynamic')
      .reduce((sum, c) => sum + Number(c.amount || 0), 0);

    return {
      source: 'assignment',
      id: assignment.id,
      template_id: assignment.template_id,
      template_name: assignment.template_name,
      template_description: assignment.template_description || null,
      ctc: Number(assignment.ctc || 0),
      gross_salary: roundMoney(grossSalary || resolvedEarningsGross || 0),
      basic_salary: Number(basicComp?.amount ?? 0),
      payment_type: assignment.payment_type || 'bank_transfer',
      effective_from: assignment.effective_from,
      effective_to: assignment.effective_to,
      components,
    };
  }

  const legacyResult = await query(
    `SELECT *
     FROM salary_structures
     WHERE employee_id = $1 AND ($2::int IS NULL OR company_id = $2) AND is_active = true
     ORDER BY effective_from DESC
     LIMIT 1`,
    [employeeId, companyId || null],
  );

  const legacy = legacyResult.rows[0];
  if (!legacy) return null;

  return {
    ...legacy,
    source: 'legacy',
    basic_salary: Number(legacy.basic_salary || 0),
    gross_salary: Number(legacy.basic_salary || 0),
    ctc: Number(legacy.basic_salary || 0) * 12,
    components: [],
  };
}

export async function getTemplateComponents(templateId, companyId) {
  const result = await query(
    `SELECT
       sc.id, sc.component_name, sc.component_code, sc.component_type,
       sc.calculation_type, sc.default_value, sc.percentage_of,
       sc.percentage_value, sc.formula_expression, sc.is_taxable,
       sc.is_mandatory, sc.display_order, stc.sort_order,
       COALESCE(stc.override_value, sc.default_value) AS effective_value,
       COALESCE(stc.override_percentage, sc.percentage_value) AS effective_percentage,
       COALESCE(stc.override_formula, sc.formula_expression) AS effective_formula,
       sc.percentage_of AS effective_percentage_of
     FROM salary_template_components stc
     JOIN salary_components sc ON stc.component_id = sc.id
     WHERE stc.template_id = $1
       AND stc.is_active   = true
       AND sc.is_active     = true
       AND sc.company_id    = $2
       AND sc.deleted_at IS NULL
     ORDER BY stc.sort_order ASC, sc.display_order ASC`,
    [templateId, companyId],
  );
  return result.rows;
}

async function getApprovedIncentives(employeeId, companyId, periodStart) {
  const result = await query(
    `SELECT COALESCE(SUM(incentive_amount), 0) AS total
     FROM incentive_submissions
     WHERE employee_id = $1
       AND company_id  = $2
       AND status      = 'approved'
       AND COALESCE(performance_month, EXTRACT(MONTH FROM submitted_at)::int) = EXTRACT(MONTH FROM $3::date)::int
       AND COALESCE(performance_year,  EXTRACT(YEAR  FROM submitted_at)::int) = EXTRACT(YEAR  FROM $3::date)::int`,
    [employeeId, companyId, periodStart],
  );
  return Number(result.rows[0]?.total ?? 0);
}

async function getTargetAchievementBonus(employeeId, companyId, periodStart, baseSalary = 0) {
  try {
    const cycleMonth = new Date(periodStart).getMonth() + 1;
    const cycleYear = new Date(periodStart).getFullYear();

    const salesRes = await query(
      `SELECT product_name, sms_quantity, rate, price, package_type
       FROM incentive_submissions
       WHERE employee_id = $1
         AND company_id  = $2
         AND status      = 'approved'
         AND COALESCE(performance_month, EXTRACT(MONTH FROM submitted_at)::int) = $3::int
         AND COALESCE(performance_year,  EXTRACT(YEAR  FROM submitted_at)::int) = $4::int`,
      [employeeId, companyId, cycleMonth, cycleYear],
    );
    const rulesConfig = await getCompanyIncentiveRules(companyId);
    const salesTotal = sumSalesContributionForSubmissions(salesRes.rows, rulesConfig);

    const tierResult = await query(
      `SELECT min_sales_amount, target_total_salary
       FROM company_sales_target_tiers
       WHERE company_id = $1
         AND is_active = TRUE
         AND min_sales_amount <= $2
       ORDER BY min_sales_amount DESC
       LIMIT 1`,
      [companyId, salesTotal],
    );

    if (tierResult.rows.length > 0) {
      const targetTotalSalary = Number(tierResult.rows[0].target_total_salary || 0);
      return Math.max(0, targetTotalSalary - baseSalary);
    }
    return 0;
  } catch (err) {
    console.warn('[payrollEngine] getTargetAchievementBonus error:', err.message);
    return 0;
  }
}

async function getShiftForEmployee(employeeId, companyId, effectiveDate) {
  const result = await query(
    `SELECT s.*
     FROM employee_shifts es
     JOIN shifts s ON es.shift_id = s.id
     WHERE es.employee_id = $1
       AND es.effective_from <= $2::date
       AND (es.effective_to IS NULL OR es.effective_to >= $2::date)
     ORDER BY es.effective_from DESC
     LIMIT 1`,
    [employeeId, effectiveDate],
  );
  if (result.rows[0]) return result.rows[0];
  const fallback = await query(
    `SELECT * FROM shifts WHERE company_id = $1 AND is_active = true ORDER BY id DESC LIMIT 1`,
    [companyId],
  );
  return fallback.rows[0] ?? null;
}

function expandLeaveDates(leaveRows = [], periodStart, periodEnd) {
  const pStart = new Date(String(periodStart).slice(0, 10));
  const pEnd = new Date(String(periodEnd).slice(0, 10));
  const dates = [];
  for (const row of leaveRows) {
    const s = new Date(Math.max(pStart.getTime(), new Date(String(row.start_date).slice(0, 10)).getTime()));
    const e = new Date(Math.min(pEnd.getTime(), new Date(String(row.end_date).slice(0, 10)).getTime()));
    for (let d = new Date(s); d <= e; d.setUTCDate(d.getUTCDate() + 1)) {
      dates.push(d.toISOString().slice(0, 10));
    }
  }
  return dates;
}

/**
 * Main payroll calculation function for a single employee.
 * Supports optional `simulationOverrides` for What-If Policy Preview without mutating DB.
 */
export async function calculateEmployeePayroll({
  employeeId,
  companyId,
  periodStart,
  periodEnd,
  workingDays = 26,
  overtimeRate = 1.5,
  cycleId = null,
  simulationOverrides = null,
}) {
  // 1. Load employee & salary assignment
  const [empRes, assignment] = await Promise.all([
    query(`SELECT id, department_id, designation_id, employment_type, joining_date, exit_date, first_name, last_name, employee_code FROM employees WHERE id = $1 AND company_id = $2`, [employeeId, companyId]),
    getEmployeeSalaryAssignment(employeeId, companyId, periodEnd),
  ]);

  const employee = empRes.rows[0] ?? { id: employeeId };
  if (!assignment) {
    return {
      success: false,
      reason: 'no_assignment',
      message: 'No active salary assignment found for this employee',
    };
  }

  // 2. Load template components
  const components = await getTemplateComponents(assignment.template_id, companyId);
  if (components.length === 0) {
    return {
      success: false,
      reason: 'no_components',
      message: 'Salary template has no active components',
    };
  }

  const pStartDate = new Date(String(periodStart).slice(0, 10));
  const cycleMonth = pStartDate.getUTCMonth() + 1;
  const cycleYear = pStartDate.getUTCFullYear();
  const calendarDays = new Date(Date.UTC(cycleYear, cycleMonth, 0)).getUTCDate();
  const fyStartYear = cycleMonth >= 4 ? cycleYear : cycleYear - 1;
  const financialYear = `${fyStartYear}-${String((fyStartYear + 1) % 100).padStart(2, '0')}`;

  // 3. Load attendance, approved leaves, settings, statutory, tax declaration, policies, loans, advances, shift
  const [
    attRes,
    leaveRes,
    holidaysRes,
    settingsRes,
    statutoryRes,
    taxDeclRes,
    policiesRes,
    loansRes,
    advancesRes,
    shift,
    incentiveTotal,
  ] = await Promise.all([
    query(
      `SELECT
         ar.*,
         TO_CHAR(ar.work_date, 'YYYY-MM-DD') AS work_date,
         (COALESCE(ar.is_early_release, FALSE) OR cer.id IS NOT NULL) AS is_early_release
       FROM attendance_records ar
       LEFT JOIN company_early_releases cer
         ON cer.company_id = ar.company_id AND cer.release_date = ar.work_date
       WHERE ar.employee_id = $1 AND ar.work_date BETWEEN $2::date AND $3::date
       ORDER BY ar.work_date ASC`,
      [employeeId, periodStart, periodEnd],
    ),
    query(
      `SELECT lr.*,
              TO_CHAR(lr.start_date, 'YYYY-MM-DD') AS start_date,
              TO_CHAR(lr.end_date, 'YYYY-MM-DD') AS end_date,
              lt.is_paid, lt.code AS leave_code, lt.name AS leave_name
       FROM leave_requests lr
       JOIN leave_types lt ON lr.leave_type_id = lt.id
       WHERE lr.employee_id = $1
         AND lr.status = 'approved'
         AND lr.start_date <= $3::date
         AND lr.end_date >= $2::date`,
      [employeeId, periodStart, periodEnd],
    ),
    query(
      `SELECT TO_CHAR(holiday_date, 'YYYY-MM-DD') AS holiday_date, name
       FROM holidays
       WHERE company_id = $1
         AND holiday_date BETWEEN $2::date AND $3::date`,
      [companyId, periodStart, periodEnd],
    ),
    query(`SELECT * FROM payroll_settings WHERE company_id = $1`, [companyId]),
    query(`SELECT * FROM company_statutory_settings WHERE company_id = $1`, [companyId]),
    query(`SELECT * FROM employee_tax_declarations WHERE employee_id = $1 AND financial_year = $2`, [employeeId, financialYear]),
    query(
      `SELECT * FROM deduction_policies
       WHERE company_id = $1
         AND is_active = TRUE
         AND effective_from <= $3::date
         AND (effective_to IS NULL OR effective_to >= $2::date)
       ORDER BY priority ASC, id ASC`,
      [companyId, periodStart, periodEnd],
    ),
    query(
      `SELECT l.* FROM employee_loans l
       WHERE l.company_id = $1 AND l.employee_id = $2 AND l.status = 'active' AND l.outstanding_balance > 0
         AND NOT EXISTS (
           SELECT 1 FROM loan_repayments lr
           WHERE lr.loan_id = l.id AND lr.cycle_id = $3::int AND lr.status <> 'reversed'
         )`,
      [companyId, employeeId, cycleId],
    ),
    query(
      `SELECT a.* FROM salary_advances a
       WHERE a.company_id = $1 AND a.employee_id = $2 AND a.status = 'active' AND a.outstanding_amount > 0
         AND NOT EXISTS (
           SELECT 1 FROM advance_recoveries ar
           WHERE ar.advance_id = a.id AND ar.cycle_id = $3::int AND ar.status <> 'reversed'
         )`,
      [companyId, employeeId, cycleId],
    ),
    getShiftForEmployee(employeeId, companyId, periodEnd),
    getApprovedIncentives(employeeId, companyId, periodStart),
  ]);

  let payrollSettings = { ...(settingsRes.rows[0] || { working_days_rule: workingDays, overtime_rate: overtimeRate, late_penalty_enabled: true }) };
  let statutorySettings = statutoryRes.rows[0] ? { ...statutoryRes.rows[0] } : null;
  let activeShift = shift ? { ...shift } : null;

  // Apply What-If Simulation Overrides if provided (never modifies DB!)
  if (simulationOverrides) {
    if (simulationOverrides.working_days_rule != null) payrollSettings.working_days_rule = Number(simulationOverrides.working_days_rule);
    if (simulationOverrides.lwp_salary_basis != null) payrollSettings.lwp_salary_basis = simulationOverrides.lwp_salary_basis;
    if (simulationOverrides.lwp_divisor_type != null) payrollSettings.lwp_divisor_type = simulationOverrides.lwp_divisor_type;
    if (simulationOverrides.lwp_custom_divisor != null) payrollSettings.lwp_custom_divisor = Number(simulationOverrides.lwp_custom_divisor);
    if (simulationOverrides.half_day_deduction_pct != null) payrollSettings.half_day_deduction_pct = Number(simulationOverrides.half_day_deduction_pct);
    if (simulationOverrides.absent_deduction_enabled != null) payrollSettings.absent_deduction_enabled = Boolean(simulationOverrides.absent_deduction_enabled);
    if (simulationOverrides.absent_max_monthly_amount !== undefined) payrollSettings.absent_max_monthly_amount = simulationOverrides.absent_max_monthly_amount === '' ? null : Number(simulationOverrides.absent_max_monthly_amount);
    if (simulationOverrides.late_penalty_enabled != null) payrollSettings.late_penalty_enabled = Boolean(simulationOverrides.late_penalty_enabled);
    if (simulationOverrides.late_policy_config) payrollSettings.late_policy_config = { ...(payrollSettings.late_policy_config || {}), ...simulationOverrides.late_policy_config };
    if (simulationOverrides.pf_enabled != null && statutorySettings) statutorySettings.pf_enabled = Boolean(simulationOverrides.pf_enabled);
    if (simulationOverrides.esi_enabled != null && statutorySettings) statutorySettings.esi_enabled = Boolean(simulationOverrides.esi_enabled);
    if (simulationOverrides.pt_enabled != null && statutorySettings) statutorySettings.pt_enabled = Boolean(simulationOverrides.pt_enabled);
    if (simulationOverrides.tds_enabled != null && statutorySettings) statutorySettings.tds_enabled = Boolean(simulationOverrides.tds_enabled);
  }

  const effectiveWorkingDays = Number(payrollSettings.working_days_rule || workingDays || 26);

  const joinDateKey = employee.joining_date
    ? (employee.joining_date instanceof Date ? employee.joining_date.toLocaleDateString('en-CA') : String(employee.joining_date).slice(0, 10))
    : null;
  const exitDateKey = employee.exit_date
    ? (employee.exit_date instanceof Date ? employee.exit_date.toLocaleDateString('en-CA') : String(employee.exit_date).slice(0, 10))
    : null;
  const holidayDates = (holidaysRes.rows || [])
    .map((h) => h.holiday_date)
    .filter((d) => (!joinDateKey || d >= joinDateKey) && (!exitDateKey || d <= exitDateKey));

  // Separate Paid vs LWP approved leave rows (honoring sandwich-charged days if stored)
  const paidLeaveRows = leaveRes.rows.filter((l) => l.is_paid !== false);
  const unpaidLeaveRows = leaveRes.rows.filter((l) => l.is_paid === false);
  const approvedPaidLeaveDates = expandLeaveDates(paidLeaveRows, periodStart, periodEnd);
  const approvedLwpDates = expandLeaveDates(unpaidLeaveRows, periodStart, periodEnd);
  const unpaidChargedSum = unpaidLeaveRows.reduce(
    (s, l) => s + Number(l.charged_days ?? l.total_days ?? 0),
    0,
  );

  // 4. Reconcile Attendance, Declared Holidays & Leave cleanly (prevents overlapping double deductions!)
  const reconciled = reconcileAttendanceAndLeaveEvents({
    attendanceRecords: attRes.rows,
    approvedLwpDates,
    approvedPaidLeaveDates,
    holidayDates,
    unpaidLeaveTotalDays: unpaidChargedSum,
    shift: activeShift,
    payrollSettings,
  });

  // Shift expected hours
  let expectedDailyHours = 9;
  if (activeShift?.start_time && activeShift?.end_time) {
    const [sh, sm] = activeShift.start_time.split(':');
    const [eh, em] = activeShift.end_time.split(':');
    let diff = (parseInt(eh, 10) * 60 + parseInt(em, 10)) - (parseInt(sh, 10) * 60 + parseInt(sm, 10));
    if (diff <= 0) diff += 24 * 60;
    expectedDailyHours = (diff - Number(activeShift.break_duration_minutes || 0)) / 60;
  }
  const totalExpectedHours = roundMoney(effectiveWorkingDays * expectedDailyHours);

  // 5. Resolve Template Salary Components (auto-reconciled to assigned Monthly Gross)
  const ctc = Number(assignment.ctc ?? 0);
  const grossSalary = Number(assignment.gross_salary ?? (ctc ? ctc / 12 : 0));
  const dailyRate = effectiveWorkingDays > 0 ? grossSalary / effectiveWorkingDays : 0;

  // Prorate earnings ONLY for partial-month active employment (mid-month joining or exit).
  // Company holidays, weekly offs, paid leaves, LWP, absent, and half-days NEVER silently shrink
  // base monthly earnings: LWP / Absent / Half-Day are itemized transparently in Deductions
  // so there is zero double deduction and zero hidden salary loss on holidays.
  const periodStartMs = new Date(`${String(periodStart).slice(0, 10)}T00:00:00Z`).getTime();
  const periodEndMs = new Date(`${String(periodEnd).slice(0, 10)}T00:00:00Z`).getTime();
  const totalPeriodCalendarDays = Math.max(1, Math.round((periodEndMs - periodStartMs) / 86400000) + 1);

  const joinMs = employee.joining_date
    ? new Date(`${String(employee.joining_date).slice(0, 10)}T00:00:00Z`).getTime()
    : periodStartMs;
  const exitMs = employee.exit_date
    ? new Date(`${String(employee.exit_date).slice(0, 10)}T00:00:00Z`).getTime()
    : periodEndMs;

  const activeStartMs = Math.max(periodStartMs, Number.isFinite(joinMs) ? joinMs : periodStartMs);
  const activeEndMs = Math.min(periodEndMs, Number.isFinite(exitMs) ? exitMs : periodEndMs);
  const activeCalendarDays = activeEndMs >= activeStartMs
    ? Math.round((activeEndMs - activeStartMs) / 86400000) + 1
    : 0;
  const prorationRatio = activeCalendarDays >= totalPeriodCalendarDays
    ? 1
    : Math.max(0, activeCalendarDays / totalPeriodCalendarDays);

  const paidDaysForEarnings = Math.min(
    effectiveWorkingDays,
    reconciled.presentDays + reconciled.paidLeaveDays + reconciled.halfDays * 0.5,
  );

  const extraContext = {
    working_days: effectiveWorkingDays,
    present_days: reconciled.presentDays,
    paid_days: paidDaysForEarnings,
    daily_rate: dailyRate,
    incentive: incentiveTotal,
  };

  const resolvedComponents = resolveTemplateComponentsForGross(components, {
    grossSalary,
    ctc,
    componentOverrides: assignment.component_overrides,
    extraContext,
  });
  const earningComponents = resolvedComponents.filter((c) => c.component_type === 'earning');
  const templateDeductions = resolvedComponents.filter((c) => c.component_type === 'deduction');

  const basicComponent = earningComponents.find(
    (c) => c.component_code.toLowerCase() === 'basic' || c.component_name.toLowerCase().includes('basic'),
  );
  const basicMonthly = basicComponent?.amount ?? 0;

  const proratedEarnings = earningComponents.map((c) => {
    if (c.calculation_type === 'dynamic' || c.component_code?.toLowerCase() === 'incentive' || c.component_name?.toLowerCase().includes('incentive')) {
      return { ...c, amount: roundMoney(incentiveTotal), calculation_type: 'dynamic' };
    }
    return { ...c, amount: roundMoney(c.amount * prorationRatio) };
  });

  const hasIncentiveComp = proratedEarnings.some((c) => c.calculation_type === 'dynamic' || c.component_code?.toLowerCase() === 'incentive');
  if (!hasIncentiveComp && incentiveTotal > 0) {
    proratedEarnings.push({
      component_id: 'auto_inc',
      component_name: 'Performance Incentive',
      component_code: 'INCENTIVE',
      component_type: 'earning',
      calculation_type: 'dynamic',
      is_taxable: true,
      amount: roundMoney(incentiveTotal),
      sort_order: 99,
    });
  }

  const bonusTotal = await getTargetAchievementBonus(employeeId, companyId, periodStart, basicMonthly || grossSalary);
  const hasBonusComp = proratedEarnings.some((c) => c.component_code?.toLowerCase() === 'bonus' || c.component_name?.toLowerCase().includes('target achievement'));
  if (!hasBonusComp && bonusTotal > 0) {
    proratedEarnings.push({
      component_id: 'auto_bonus',
      component_name: 'Target Achievement Bonus',
      component_code: 'BONUS',
      component_type: 'earning',
      calculation_type: 'dynamic',
      is_taxable: true,
      amount: roundMoney(bonusTotal),
      sort_order: 97,
    });
  } else if (hasBonusComp && bonusTotal > 0) {
    proratedEarnings.forEach((c) => {
      if (c.component_code?.toLowerCase() === 'bonus' || c.component_name?.toLowerCase().includes('target achievement')) {
        c.amount = roundMoney(bonusTotal);
      }
    });
  }

  // Overtime earnings
  const overtimeHours = roundMoney((reconciled.totalOvertimeMinutes || 0) / 60);
  const hourlyRate = dailyRate / 8;
  const overtimeAmount = roundMoney(overtimeHours * hourlyRate * Number(payrollSettings.overtime_rate || overtimeRate || 1.5));
  if (overtimeAmount > 0) {
    proratedEarnings.push({
      component_id: 'auto_overtime',
      component_name: 'Overtime Earnings',
      component_code: 'OVERTIME',
      component_type: 'earning',
      calculation_type: 'dynamic',
      is_taxable: true,
      amount: overtimeAmount,
      sort_order: 98,
    });
  }

  const totalEarningsPaise = proratedEarnings.reduce((s, c) => s + toPaise(c.amount), 0);
  const totalEarnings = fromPaise(totalEarningsPaise);

  const basicEarnedComp = proratedEarnings.find(
    (c) => c.component_code.toLowerCase() === 'basic' || c.component_name.toLowerCase().includes('basic'),
  );
  const basicEarned = basicEarnedComp ? basicEarnedComp.amount : roundMoney(basicMonthly * prorationRatio);

  // Variable pay (Incentives, Bonus, Overtime) is added to Total Earnings AFTER attendance,
  // half-day, leave/LWP, and hours-based deductions — it must NEVER inflate Gross Salary for deductions.
  const isVariableEarningComponent = (c) => {
    const code = String(c.component_code || '').toUpperCase();
    const name = String(c.component_name || '').toLowerCase();
    return (
      c.calculation_type === 'dynamic' ||
      ['INCENTIVE', 'BONUS', 'OVERTIME', 'OT'].includes(code) ||
      name.includes('incentive') ||
      name.includes('target achievement') ||
      name.includes('overtime')
    );
  };

  const eligibleSalary = roundMoney(
    proratedEarnings
      .filter((c) => !isVariableEarningComponent(c))
      .reduce((s, c) => s + c.amount, 0),
  ) || roundMoney(grossSalary * prorationRatio);

  // Contractual Gross Salary (before adding Incentive / Bonus / Overtime)
  const baseGrossForDeductions = grossSalary > 0
    ? roundMoney(grossSalary * prorationRatio)
    : eligibleSalary;

  // 6. Run Centralized Deduction Engine
  const deductionResult = calculateAllEmployeeDeductions({
    employee,
    salaryContext: {
      basicSalary: basicEarned || basicMonthly,
      grossSalary: baseGrossForDeductions,
      eligibleSalary,
      ctc,
    },
    payrollSettings,
    statutorySettings,
    taxDeclaration: taxDeclRes.rows[0] || null,
    shift: activeShift,
    reconciled,
    policies: policiesRes.rows,
    activeLoans: loansRes.rows,
    activeAdvances: advancesRes.rows,
    templateDeductions,
    calendarDays,
    cycleMonth,
    cycleYear,
    periodStart,
  });

  const totalDeductions = deductionResult.totalDeductions;
  const netSalary = Math.max(0, fromPaise(toPaise(totalEarnings) - toPaise(totalDeductions)));

  const leaveDeduction = deductionResult.categoryTotals.leave || 0;
  const latePenalty = roundMoney(
    (deductionResult.ledger.find((d) => d.deduction_code === 'LATE_PENALTY')?.calculated_amount || 0) +
    (deductionResult.ledger.find((d) => d.deduction_code === 'EARLY_PENALTY')?.calculated_amount || 0),
  );

  // Build transparent deductions_snapshot compatible with PayslipDocument + PayrollPreviewDialog
  const deductionsSnapshot = deductionResult.ledger.map((d) => ({
    component_id: d.policy_id ? `policy_${d.policy_id}` : d.component_id || d.source_ref_key,
    policy_id: d.policy_id || null,
    component_name: d.deduction_name,
    component_code: d.deduction_code,
    component_type: 'deduction',
    category: d.category,
    calculation_type: d.calculation_type,
    original_basis_amount: d.original_basis_amount,
    rate_or_value: d.rate_or_value,
    units_or_occurrences: d.units_or_occurrences,
    divisor: d.divisor || null,
    formula: d.formula_text,
    explanation: d.explanation,
    max_limit: d.max_limit ?? null,
    approval_status: d.approval_status || 'approved',
    source_type: d.source_type,
    source_id: d.source_id || null,
    source_ref_key: d.source_ref_key,
    amount: d.calculated_amount,
  }));

  return {
    success: true,
    employee_name: `${employee.first_name || ''} ${employee.last_name || ''}`.trim(),
    employee_code: employee.employee_code,
    assignment_id: assignment.id,
    ctc,
    gross_salary: grossSalary,
    working_days: effectiveWorkingDays,
    present_days: reconciled.presentDays,
    absent_days: reconciled.confirmedAbsentDays,
    paid_leave_days: reconciled.paidLeaveDays,
    unpaid_leave_days: reconciled.unpaidLeaveDays,
    late_minutes: reconciled.totalLateMinutes,
    overtime_minutes: reconciled.totalOvertimeMinutes,
    basic_earned: roundMoney(basicEarned),
    incentive_total: roundMoney(incentiveTotal),
    bonus_total: roundMoney(bonusTotal),
    overtime_amount: roundMoney(overtimeAmount),
    total_earnings: totalEarnings,
    total_deductions: totalDeductions,
    leave_deduction: roundMoney(leaveDeduction),
    late_penalty: roundMoney(latePenalty),
    gross_salary_paid: totalEarnings,
    net_salary: netSalary,
    earnings_snapshot: proratedEarnings,
    deductions_snapshot: deductionsSnapshot,
    employer_contributions_snapshot: deductionResult.employerContributions,
    deduction_ledger_items: deductionResult.ledger,
    category_totals: deductionResult.categoryTotals,
    reconciliation_snapshot: {
      eligible_working_days: effectiveWorkingDays,
      present_days: reconciled.presentDays,
      holiday_days: reconciled.holidayDays || 0,
      on_duty_days: reconciled.onDutyDays,
      half_days: reconciled.halfDays,
      confirmed_absent_days: reconciled.confirmedAbsentDays,
      paid_leave_days: reconciled.paidLeaveDays,
      lwp_days: reconciled.unpaidLeaveDays,
      late_occurrences: reconciled.lateOccurrences,
      total_late_minutes: reconciled.totalLateMinutes,
      early_departures: reconciled.earlyLeaveOccurrences,
      total_early_leave_minutes: reconciled.totalEarlyLeaveMinutes,
      overtime_hours: overtimeHours,
      total_attendance_deductions: roundMoney((deductionResult.categoryTotals.attendance || 0) + (deductionResult.categoryTotals.leave || 0)),
      lwp_daily_rate: deductionResult.lwpDailyRate,
      lwp_divisor: deductionResult.lwpDivisor,
      duplicate_prevention_verified: true,
    },
    attendance_snapshot: {
      present_days: reconciled.presentDays,
      holiday_days: reconciled.holidayDays || 0,
      absent_days: reconciled.confirmedAbsentDays,
      leave_days: reconciled.paidLeaveDays,
      half_days: reconciled.halfDays,
      unpaid_leave_days: reconciled.unpaidLeaveDays,
      late_minutes: reconciled.totalLateMinutes,
      late_occurrences: reconciled.lateOccurrences,
      early_leave_occurrences: reconciled.earlyLeaveOccurrences,
      late_penalty: roundMoney(latePenalty),
      early_leave_penalty: roundMoney(deductionResult.ledger.find((d) => d.deduction_code === 'EARLY_PENALTY')?.calculated_amount || 0),
      total_completed_hours: reconciled.totalCompletedHours,
      total_expected_hours: totalExpectedHours,
    },
  };
}

/**
 * Run payroll for all active employees in a company for a given cycle.
 */
export async function runPayrollCycle(cycleId, companyId, periodStart, periodEnd, workingDays, processedBy, pgClient) {
  const qFn = pgClient
    ? (text, params) => pgClient.query(text, params)
    : query;

  const pStartDate = new Date(String(periodStart).slice(0, 10));
  const cycleMonth = pStartDate.getUTCMonth() + 1;
  const cycleYear = pStartDate.getUTCFullYear();

  const empResult = await qFn(
    `SELECT e.id, e.first_name, e.last_name, e.employee_code
     FROM employees e
     WHERE e.company_id = $1
       AND e.status = 'active'
       AND e.deleted_at IS NULL`,
    [companyId],
  );

  const employees = empResult.rows;
  let processed = 0;
  let skipped = 0;
  const errors = [];

  for (const emp of employees) {
    try {
      const calc = await calculateEmployeePayroll({
        employeeId: emp.id,
        companyId,
        periodStart,
        periodEnd,
        workingDays,
        cycleId,
      });

      if (!calc.success) {
        skipped++;
        errors.push({ employee_id: emp.id, employee_code: emp.employee_code, reason: calc.message });
        continue;
      }

      const upsertRes = await qFn(
        `INSERT INTO payroll_run_items (
           company_id, cycle_id, employee_id, assignment_id,
           working_days, present_days, absent_days, paid_leave_days,
           unpaid_leave_days, late_minutes, overtime_minutes,
           basic_earned, total_earnings, incentive_total, bonus_total, overtime_amount,
           total_deductions, leave_deduction, late_penalty,
           gross_salary, net_salary,
           earnings_snapshot, deductions_snapshot, employer_contributions_snapshot,
           reconciliation_snapshot, attendance_snapshot,
           status, processed_by, processed_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,'calculated',$27,now(),now()
         )
         ON CONFLICT (cycle_id, employee_id) DO UPDATE SET
           assignment_id = EXCLUDED.assignment_id,
           working_days = EXCLUDED.working_days,
           present_days = EXCLUDED.present_days,
           absent_days = EXCLUDED.absent_days,
           paid_leave_days = EXCLUDED.paid_leave_days,
           unpaid_leave_days = EXCLUDED.unpaid_leave_days,
           late_minutes = EXCLUDED.late_minutes,
           overtime_minutes = EXCLUDED.overtime_minutes,
           basic_earned = EXCLUDED.basic_earned,
           total_earnings = EXCLUDED.total_earnings,
           incentive_total = EXCLUDED.incentive_total,
           bonus_total = EXCLUDED.bonus_total,
           overtime_amount = EXCLUDED.overtime_amount,
           total_deductions = EXCLUDED.total_deductions,
           leave_deduction = EXCLUDED.leave_deduction,
           late_penalty = EXCLUDED.late_penalty,
           gross_salary = EXCLUDED.gross_salary,
           net_salary = EXCLUDED.net_salary,
           earnings_snapshot = EXCLUDED.earnings_snapshot,
           deductions_snapshot = EXCLUDED.deductions_snapshot,
           employer_contributions_snapshot = EXCLUDED.employer_contributions_snapshot,
           reconciliation_snapshot = EXCLUDED.reconciliation_snapshot,
           attendance_snapshot = EXCLUDED.attendance_snapshot,
           status = 'calculated',
           processed_by = EXCLUDED.processed_by,
           processed_at = now(),
           updated_at = now()
         WHERE payroll_run_items.frozen_at IS NULL
         RETURNING id, frozen_at`,
        [
          companyId, cycleId, emp.id, calc.assignment_id,
          calc.working_days, calc.present_days, calc.absent_days, calc.paid_leave_days,
          calc.unpaid_leave_days, calc.late_minutes, calc.overtime_minutes,
          calc.basic_earned, calc.total_earnings, calc.incentive_total, calc.bonus_total || 0, calc.overtime_amount,
          calc.total_deductions, calc.leave_deduction, calc.late_penalty,
          calc.gross_salary_paid, calc.net_salary,
          JSON.stringify(calc.earnings_snapshot),
          JSON.stringify(calc.deductions_snapshot),
          JSON.stringify(calc.employer_contributions_snapshot),
          JSON.stringify(calc.reconciliation_snapshot),
          JSON.stringify(calc.attendance_snapshot),
          processedBy,
        ],
      );

      if (upsertRes.rows[0]?.id && !upsertRes.rows[0].frozen_at) {
        const runItemId = upsertRes.rows[0].id;
        // Replace deduction ledger for this unfrozen run_item_id
        await qFn('DELETE FROM payroll_deduction_ledger WHERE run_item_id = $1', [runItemId]);

        for (const item of calc.deduction_ledger_items || []) {
          await qFn(
            `INSERT INTO payroll_deduction_ledger (
               company_id, cycle_id, run_item_id, employee_id, policy_id,
               deduction_code, deduction_name, category, calculation_type,
               original_basis_amount, rate_or_value, units_or_occurrences, divisor,
               formula_text, explanation, calculated_amount, max_limit,
               source_type, source_id, source_ref_key, approval_status,
               is_employer_only, payroll_month, payroll_year
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
             ON CONFLICT (run_item_id, source_ref_key) DO NOTHING`,
            [
              companyId, cycleId, runItemId, emp.id, item.policy_id || null,
              item.deduction_code, item.deduction_name, item.category, item.calculation_type,
              item.original_basis_amount || 0, item.rate_or_value || 0, item.units_or_occurrences || 0, item.divisor || null,
              item.formula_text || '', item.explanation || '', item.calculated_amount, item.max_limit ?? null,
              item.source_type, item.source_id || null, item.source_ref_key, item.approval_status || 'approved',
              Boolean(item.is_employer_only), cycleMonth, cycleYear,
            ],
          );

          // Record pending loan repayment or advance recovery (unique index prevents double charge)
          if (item.source_type === 'loan' && item.source_id) {
            await qFn(
              `INSERT INTO loan_repayments (company_id, loan_id, employee_id, cycle_id, run_item_id, repayment_month, repayment_year, amount, repayment_type, status, created_by)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'payroll_emi','pending',$9)
               ON CONFLICT (loan_id, cycle_id) WHERE cycle_id IS NOT NULL AND status <> 'reversed' DO NOTHING`,
              [companyId, item.source_id, emp.id, cycleId, runItemId, cycleMonth, cycleYear, item.calculated_amount, processedBy],
            );
          } else if (item.source_type === 'advance' && item.source_id) {
            await qFn(
              `INSERT INTO advance_recoveries (company_id, advance_id, employee_id, cycle_id, run_item_id, recovery_month, recovery_year, amount, status)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending')
               ON CONFLICT (advance_id, cycle_id) WHERE cycle_id IS NOT NULL AND status <> 'reversed' DO NOTHING`,
              [companyId, item.source_id, emp.id, cycleId, runItemId, cycleMonth, cycleYear, item.calculated_amount],
            );
          }
        }
      }

      processed++;
    } catch (err) {
      errors.push({ employee_id: emp.id, employee_code: emp.employee_code, reason: err.message });
    }
  }

  return { processed, skipped, errors, total: employees.length };
}
