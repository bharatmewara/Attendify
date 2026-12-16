import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import express from 'express';
import http from 'node:http';
import {
  calculateNetWorkingHours,
  resolveAttendanceStatusFromShift,
  validateShiftThresholds,
  evaluateLatePolicy,
  evaluateEarlyLeavePolicy,
  evaluateOvertimeFromHours,
} from '../src/utils/shiftAttendancePolicy.js';
import { calculateLeaveCharge } from '../src/services/leavePolicyService.js';
import {
  calculateStatutoryDeductions,
  computeAnnualTax,
  validateStatutoryConfig,
  STATE_PT_SLABS,
  roundMoney,
} from '../src/services/statutoryService.js';
import {
  reconcileAttendanceAndLeaveEvents,
  evaluateSingleDeductionPolicy,
  calculateAllEmployeeDeductions,
} from '../src/services/deductionEngine.js';
import payrollRouter from '../src/routes/payroll.routes.js';
import { calculateEmployeePayroll, resolveTemplateComponentsForGross } from '../src/services/payrollEngine.js';
import { getPerformanceStatistics } from '../src/services/financialCalculationService.js';
import { pool } from '../src/db.js';
import { config } from '../src/config.js';

// ─── 1. SHIFT & ATTENDANCE THRESHOLD TESTS ──────────────────────────────────

test('Shift Rules: Full Day, Half Day, Absent, Break Deduction, Overnight, Flexible & Missing Punch', () => {
  const shift = {
    name: 'General Shift',
    shift_type: 'fixed',
    start_time: '09:00',
    end_time: '18:00',
    break_duration_minutes: 60,
    min_hours_full_day: 8,
    min_hours_half_day: 4,
    min_hours_absent: 4,
  };

  assert.equal(validateShiftThresholds(shift), null);
  assert.notEqual(validateShiftThresholds({ ...shift, min_hours_full_day: 3, min_hours_half_day: 4 }), null);

  // 09:00 to 18:00 = 9h gross - 1h break = 8.00h net -> Present
  const netFull = calculateNetWorkingHours('2026-11-02T09:00:00Z', '2026-11-02T18:00:00Z', shift);
  assert.equal(netFull, '8.00');
  assert.equal(resolveAttendanceStatusFromShift(shift, netFull), 'present');

  // 7h 59m net -> Half Day
  assert.equal(resolveAttendanceStatusFromShift(shift, 7.98), 'half_day');
  // 4h 00m net -> Half Day
  assert.equal(resolveAttendanceStatusFromShift(shift, 4.0), 'half_day');
  // 3h 59m net -> Absent
  assert.equal(resolveAttendanceStatusFromShift(shift, 3.98), 'absent');

  // Missing punch-out protection: never prematurely finalized as absent
  assert.equal(resolveAttendanceStatusFromShift(shift, null, false, { hasPunchIn: true, hasPunchOut: false }), 'present');

  // Overnight shift (22:00 to 06:30 next day with 30m break = 8.00h net)
  const nightShift = { ...shift, shift_type: 'overnight', start_time: '22:00', end_time: '06:30', break_duration_minutes: 30 };
  const nightNet = calculateNetWorkingHours('2026-11-02T22:00:00Z', '2026-11-03T06:30:00Z', nightShift);
  assert.equal(nightNet, '8.00');
  assert.equal(resolveAttendanceStatusFromShift(nightShift, nightNet), 'present');

  // Flexible shift ignores lateness penalty
  const flexShift = { ...shift, shift_type: 'flexible', late_rule_config: { enabled: true, salary_deduction_threshold: 1, deduction_value: 500 } };
  const flexLate = evaluateLatePolicy({ lateMinutes: 45, occurrenceIndex: 3, dailyRate: 1000, shift: flexShift });
  assert.equal(flexLate.penaltyAmount, 0);

  // Overtime evaluation
  assert.equal(evaluateOvertimeFromHours({ totalHours: 10, shift: { overtime_eligible: true, overtime_threshold_hours: 8, overtime_approval_required: true }, overtimeApproved: false }), 0);
  assert.equal(evaluateOvertimeFromHours({ totalHours: 10, shift: { overtime_eligible: true, overtime_threshold_hours: 8, overtime_approval_required: true }, overtimeApproved: true }), 120);
});

// ─── 2. LEAVE & SANDWICH POLICY TESTS ───────────────────────────────────────

test('Leave Sandwich Policy: Friday + Sat/Sun Off + Monday = 4 days when enabled, 2 when disabled', () => {
  const workingDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

  // Single span Fri 2026-11-06 to Mon 2026-11-09
  const withoutSandwich = calculateLeaveCharge({
    startDate: '2026-11-06',
    endDate: '2026-11-09',
    workingDays,
    sandwichEnabled: false,
  });
  assert.equal(withoutSandwich.chargedDays, 2);
  assert.equal(withoutSandwich.sandwichDays, 0);

  const withSandwich = calculateLeaveCharge({
    startDate: '2026-11-06',
    endDate: '2026-11-09',
    workingDays,
    sandwichEnabled: true,
  });
  assert.equal(withSandwich.chargedDays, 4);
  assert.equal(withSandwich.sandwichDays, 2);

  // Adjacent leave bridging (already approved Friday 2026-11-06, applying Monday 2026-11-09)
  const bridgeSandwich = calculateLeaveCharge({
    startDate: '2026-11-09',
    endDate: '2026-11-09',
    workingDays,
    sandwichEnabled: true,
    adjacentApprovedLeaveDates: ['2026-11-06'],
  });
  assert.equal(bridgeSandwich.chargedDays, 3); // Mon + Sat + Sun sandwiched
  assert.equal(bridgeSandwich.sandwichDays, 2);
});

// ─── 3. CENTRALIZED DEDUCTION ENGINE, DUPLICATE PREVENTION & STATUTORY ───────

test('Deduction Engine: Prompt Breakdown Example, Duplicate Prevention, Loans, Advances & Statutory', () => {
  // Reconcile overlapping attendance + leave events
  const reconciled = reconcileAttendanceAndLeaveEvents({
    attendanceRecords: [
      { id: 1, work_date: '2026-11-02', status: 'present', late_minutes: 20 },
      { id: 2, work_date: '2026-11-03', status: 'present', late_minutes: 25 },
      { id: 3, work_date: '2026-11-04', status: 'present', late_minutes: 30 },
      // Date 2026-11-05 is covered by BOTH an 'absent' record AND an approved LWP leave -> must ONLY charge LWP!
      { id: 4, work_date: '2026-11-05', status: 'absent' },
      // Date 2026-11-06 is LWP
      { id: 5, work_date: '2026-11-06', status: 'on_leave' },
      // Date 2026-11-07 is Half-Day triggered by Late arrival (hl_applied = true) -> must NOT double-charge late penalty!
      { id: 6, work_date: '2026-11-07', status: 'half_day', hl_applied: true, late_minutes: 90 },
    ],
    approvedLwpDates: ['2026-11-05', '2026-11-06'],
    unpaidLeaveTotalDays: 2,
  });

  // LWP took precedence over absent on 2026-11-05 -> confirmedAbsentDays = 0!
  assert.equal(reconciled.confirmedAbsentDays, 0);
  assert.equal(reconciled.unpaidLeaveDays, 2);
  assert.equal(reconciled.halfDays, 1);
  // 2026-11-07 had hl_applied=true, so only 3 lateRecords (not 4)
  assert.equal(reconciled.lateRecords.length, 3);

  const result = calculateAllEmployeeDeductions({
    employee: { id: 10, department_id: 2, designation_id: 3, employment_type: 'full_time' },
    salaryContext: { basicSalary: 15000, grossSalary: 30000, eligibleSalary: 30000 },
    payrollSettings: {
      working_days_rule: 30,
      lwp_salary_basis: 'gross',
      lwp_divisor_type: 'fixed_30',
      absent_deduction_enabled: true,
      half_day_auto_apply: true,
      half_day_deduction_pct: 50,
      late_penalty_enabled: true,
      late_policy_config: {
        enabled: true,
        permitted_late_count: 2,
        salary_deduction_threshold: 3,
        deduction_mode: 'fixed',
        deduction_value: 500,
      },
    },
    statutorySettings: {
      pf_enabled: true, pf_employee_rate: 12, pf_employer_rate: 12, pf_wage_ceiling: 15000, pf_cap_at_ceiling: true, pf_salary_basis: 'basic',
      esi_enabled: true, esi_employee_rate: 0.75, esi_employer_rate: 3.25, esi_wage_threshold: 21000, esi_salary_basis: 'gross',
      pt_enabled: false,
      tds_enabled: false,
    },
    reconciled,
    activeLoans: [
      { id: 1, loan_reference: 'LN-001', status: 'active', emi_amount: 2000, outstanding_balance: 8000, emi_count: 5, paid_emis: 1, recovery_start_month: 1, recovery_start_year: 2026 },
      { id: 2, loan_reference: 'LN-PAUSED', status: 'paused', emi_amount: 1000, outstanding_balance: 5000, emi_count: 5, paid_emis: 0, recovery_start_month: 1, recovery_start_year: 2026 },
      { id: 3, loan_reference: 'LN-CAPPED', status: 'active', emi_amount: 2000, outstanding_balance: 300, emi_count: 5, paid_emis: 4, recovery_start_month: 1, recovery_start_year: 2026 },
    ],
    activeAdvances: [
      { id: 1, advance_reference: 'ADV-1', status: 'active', advance_amount: 200, installment_amount: 200, outstanding_amount: 200, recovery_start_month: 1, recovery_start_year: 2026 },
    ],
    policies: [
      { id: 50, name: 'Capped Club Fee', category: 'other', calculation_type: 'fixed', calculation_value: 1000, max_monthly_amount: 200, is_active: true, automatic: true, approval_required: false, department_ids: [2], employee_ids: [], designation_ids: [] },
      { id: 51, name: 'Wrong Dept Policy', category: 'other', calculation_type: 'fixed', calculation_value: 999, is_active: true, automatic: true, approval_required: false, department_ids: [999], employee_ids: [], designation_ids: [] },
    ],
    calendarDays: 30,
    cycleMonth: 11,
    cycleYear: 2026,
    periodStart: '2026-11-01',
  });

  const byCode = Object.fromEntries(result.ledger.map((d) => [d.deduction_code, d]));

  // LWP: 30000 / 30 * 2 = 2000
  assert.equal(byCode.LWP.calculated_amount, 2000);
  assert.match(byCode.LWP.explanation, /1,000/);

  // Half Day: 1000 * 50% = 500
  assert.equal(byCode.HALF_DAY.calculated_amount, 500);

  // Late Coming: occurrence #3 crossed threshold 3 -> 500 (occ 1 & 2 permitted)
  assert.equal(byCode.LATE_PENALTY.calculated_amount, 500);

  // Loan EMI: LN-001 = 2000, LN-PAUSED excluded, LN-CAPPED capped at remaining 300!
  assert.equal(byCode.LOAN_1.calculated_amount, 2000);
  assert.equal(byCode.LOAN_2, undefined);
  assert.equal(byCode.LOAN_3.calculated_amount, 300);

  // Advance recovery = 200
  assert.equal(byCode.ADVANCE_1.calculated_amount, 200);

  // PF: 12% of 15000 = 1800 employee, employer separated
  assert.equal(byCode.PF_EE.calculated_amount, 1800);
  assert.equal(result.employerContributions[0].calculated_amount, 1800);
  assert.equal(result.employerContributions[0].is_employer_only, true);

  // ESI: gross 30000 > threshold 21000 -> ESI = 0
  assert.equal(byCode.ESI_EE, undefined);

  // Policy 50 capped at 200, Policy 51 excluded (department filter)
  assert.equal(byCode.POLICY_50.calculated_amount, 200);
  assert.equal(byCode.POLICY_51, undefined);

  // Total Deductions: 2000 + 500 + 500 + 2000 + 300 + 200 + 1800 + 200 = 7500 (employer PF NOT included!)
  assert.equal(result.totalDeductions, 7500);
});

test('User Scenario: 15000 Gross, 25 Working Days, 5 Absent, 2 PL, 3 Half Days, 1 Company Holiday', () => {
  const attendanceRecords = [];
  for (let d = 1; d <= 14; d++) {
    attendanceRecords.push({ id: d, work_date: `2026-11-${String(d).padStart(2, '0')}`, status: 'present' });
  }
  for (let d = 15; d <= 19; d++) {
    attendanceRecords.push({ id: d, work_date: `2026-11-${String(d).padStart(2, '0')}`, status: 'absent' });
  }
  for (let d = 20; d <= 22; d++) {
    attendanceRecords.push({ id: d, work_date: `2026-11-${String(d).padStart(2, '0')}`, status: 'half_day' });
  }
  attendanceRecords.push({ id: 23, work_date: '2026-11-23', status: 'holiday' });

  const reconciled = reconcileAttendanceAndLeaveEvents({
    attendanceRecords,
    approvedPaidLeaveDates: ['2026-11-24', '2026-11-25'],
    approvedLwpDates: [],
    unpaidLeaveTotalDays: 0,
  });

  assert.equal(reconciled.presentDays, 15, '14 present + 1 declared company holiday = 15 full paid present days');
  assert.equal(reconciled.holidayDays, 1);
  assert.equal(reconciled.confirmedAbsentDays, 5);
  assert.equal(reconciled.paidLeaveDays, 2);
  assert.equal(reconciled.halfDays, 3);
  assert.equal(reconciled.unpaidLeaveDays, 0);

  const dedResult = calculateAllEmployeeDeductions({
    employee: { id: 99 },
    salaryContext: { basicSalary: 7500, grossSalary: 15000, eligibleSalary: 15000 },
    payrollSettings: {
      working_days_rule: 25,
      lwp_salary_basis: 'gross',
      lwp_divisor_type: 'working_days',
      absent_deduction_enabled: true,
      half_day_auto_apply: true,
      half_day_deduction_pct: 50,
    },
    reconciled,
    calendarDays: 30,
    cycleMonth: 11,
    cycleYear: 2026,
    periodStart: '2026-11-01',
  });

  // Daily Rate = 15000 / 25 = 600
  // Absent (5 days) = 3000; Half Day (3 * 50%) = 900; PL (2) = 0; Holiday (1) = 0
  const byCode = Object.fromEntries(dedResult.ledger.map((d) => [d.deduction_code, d.calculated_amount]));
  assert.equal(byCode.ABSENT, 3000);
  assert.equal(byCode.HALF_DAY, 900);
  assert.equal(dedResult.totalDeductions, 3900);
  assert.equal(15000 - dedResult.totalDeductions, 11100);
});

test('Statutory & Safe Formula Evaluation: ESI Eligible, PT Slabs, TDS Regimes & Decimal Precision', () => {
  assert.notEqual(validateStatutoryConfig({ pf_enabled: true, pf_cap_at_ceiling: true, pf_wage_ceiling: 10000 }), null);

  // ESI eligible (gross <= 21000) & Maharashtra PT Feb ₹300 vs Nov ₹200
  const statFeb = calculateStatutoryDeductions({
    statutorySettings: {
      pf_enabled: false,
      esi_enabled: true, esi_employee_rate: 0.75, esi_employer_rate: 3.25, esi_wage_threshold: 21000, esi_salary_basis: 'gross',
      pt_enabled: true, pt_state: 'Maharashtra', pt_slabs: STATE_PT_SLABS.Maharashtra,
      tds_enabled: true, tds_default_regime: 'new', tds_standard_deduction_new: 75000, tds_cess_rate: 4,
    },
    basicSalary: 10000,
    grossSalary: 20000,
    periodStart: '2026-02-01',
    payrollMonth: 2,
  });
  const mapFeb = Object.fromEntries(statFeb.employeeDeductions.map((d) => [d.deduction_code, d.calculated_amount]));
  assert.equal(mapFeb.ESI_EE, 150); // ceil(20000 * 0.75%) = 150
  assert.equal(mapFeb.PT, 300); // Feb Maharashtra slab

  // New Regime 87A zero tax below ₹12.75L gross (₹12L after 75k std deduction)
  const taxLow = computeAnnualTax({ annualGrossIncome: 1200000, regime: 'new' });
  assert.equal(taxLow.totalAnnualTax, 0);

  // Formula-based deduction policy via AST parser (no eval)
  const formulaEval = evaluateSingleDeductionPolicy({
    policy: {
      id: 77,
      name: 'Welfare Formula',
      category: 'other',
      calculation_type: 'formula',
      calculation_value: 0,
      formula_expression: '(basic * 0.01) + 50',
      is_active: true,
      employee_ids: [],
      department_ids: [],
      designation_ids: [],
    },
    employee: { id: 1 },
    salaryContext: { basicSalary: 15000, grossSalary: 30000 },
  });
  assert.equal(formulaEval.calculated_amount, 200);
  assert.equal(roundMoney(0.1 + 0.2), 0.3);
});

// ─── 4. ADMIN RBAC & POLICY LIFECYCLE INTEGRATION TESTS ──────────────────────

test('Admin Deduction Rule Creation, Preview, Deactivation & Employee Authorization Enforcement', async () => {
  const client = await pool.connect();
  const app = express();
  app.use(express.json());
  app.use('/api/payroll', payrollRouter);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api/payroll`;

  let compId, adminUserId, empUserId, createdPolicyId;
  try {
    // Seed temporary test company, admin user, and employee user
    const compRes = await client.query(
      `INSERT INTO companies (company_name, company_code, email) VALUES ('Ded Policy Test Co', $1, 'dedtest@example.com') RETURNING id`,
      [`DED${Date.now()}`],
    );
    compId = compRes.rows[0].id;

    const admRes = await client.query(
      `INSERT INTO users (email, password_hash, role, company_id, is_active) VALUES ($1, 'hash', 'company_admin', $2, true) RETURNING id`,
      [`adm_${Date.now()}@example.com`, compId],
    );
    adminUserId = admRes.rows[0].id;

    const empRes = await client.query(
      `INSERT INTO users (email, password_hash, role, company_id, is_active) VALUES ($1, 'hash', 'employee', $2, true) RETURNING id`,
      [`emp_${Date.now()}@example.com`, compId],
    );
    empUserId = empRes.rows[0].id;

    const adminToken = jwt.sign({ userId: adminUserId, role: 'company_admin', companyId: compId }, config.jwtSecret);
    const empToken = jwt.sign({ userId: empUserId, role: 'employee', companyId: compId }, config.jwtSecret);

    // 1. Employee MUST receive 403 when attempting to create or edit deduction rules
    const empAttempt = await fetch(`${baseUrl}/deduction-policies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${empToken}` },
      body: JSON.stringify({ name: 'Hack', category: 'other', calculation_type: 'fixed', calculation_value: 100, effective_from: '2026-11-01' }),
    });
    assert.equal(empAttempt.status, 403, 'Employee must be blocked from creating deduction policies');

    // 2. Company Admin creates a formula deduction rule
    const createRes = await fetch(`${baseUrl}/deduction-policies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        name: 'Uniform Fund',
        category: 'other',
        calculation_type: 'formula',
        calculation_value: 0,
        formula_expression: 'gross * 0.01',
        effective_from: '2026-11-01',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    createdPolicyId = created.id;

    // 3. Company Admin previews rule impact
    const prevRes = await fetch(`${baseUrl}/deduction-policies/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        name: 'Test Preview',
        category: 'other',
        calculation_type: 'fixed',
        calculation_value: 500,
        effective_from: '2026-11-01',
      }),
    });
    assert.equal(prevRes.status, 200);

    // 4. Company Admin disables rule cleanly
    const disableRes = await fetch(`${baseUrl}/deduction-policies/${createdPolicyId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ is_active: false }),
    });
    assert.equal(disableRes.status, 200);
    const disabled = await disableRes.json();
    assert.equal(disabled.is_active, false);
  } finally {
    if (createdPolicyId) await client.query('DELETE FROM deduction_policy_audit WHERE policy_id = $1', [createdPolicyId]).catch(() => {});
    if (createdPolicyId) await client.query('DELETE FROM deduction_policies WHERE id = $1', [createdPolicyId]).catch(() => {});
    if (empUserId) await client.query('DELETE FROM users WHERE id = $1', [empUserId]).catch(() => {});
    if (adminUserId) await client.query('DELETE FROM users WHERE id = $1', [adminUserId]).catch(() => {});
    if (compId) await client.query('DELETE FROM companies WHERE id = $1', [compId]).catch(() => {});
    client.release();
    server.close();
  }
});

test('Payroll Engine: Half-day, Leave/LWP, Absent & Hours deduct from contractual Gross Salary (not Total Salary), then Incentive adds', async () => {
  const client = await pool.connect();
  let compId = null;
  let userId = null;
  const tag = Date.now();
  try {
    // Clean up any stale test company from an aborted run
    await client.query(`DELETE FROM companies WHERE company_code = 'GRSTEST'`).catch(() => {});

    const compRes = await client.query(
      `INSERT INTO companies (company_name, company_code, email, is_active)
       VALUES ($1, $2, $3, true)
       RETURNING id`,
      [`Gross Basis Test Co ${tag}`, `GRSTEST_${tag}`, `gross_basis_${tag}@test.com`],
    );
    compId = compRes.rows[0].id;

    const uRes = await client.query(
      `INSERT INTO users (email, password_hash, role, company_id, is_active)
       VALUES ($1, 'hash', 'employee', $2, true)
       RETURNING id`,
      [`gross_emp_${tag}@test.com`, compId],
    );
    userId = uRes.rows[0].id;

    const empRes = await client.query(
      `INSERT INTO employees (company_id, user_id, first_name, last_name, employee_code, status, joining_date)
       VALUES ($1, $2, 'Gross', 'Tester', 'GRS-01', 'active', '2026-01-01')
       RETURNING id`,
      [compId, userId],
    );
    const empId = empRes.rows[0].id;

    // Payroll settings: 25 working days, gross basis, 50% half-day
    await client.query(
      `INSERT INTO payroll_settings (
         company_id, working_days_rule, lwp_salary_basis, lwp_divisor_type,
         absent_deduction_enabled, absent_deduction_basis,
         half_day_auto_apply, half_day_deduction_pct, half_day_deduction_basis
       ) VALUES ($1, 25, 'gross', 'working_days', true, 'gross', true, 50, 'gross')`,
      [compId],
    );

    // Salary structure: Basic 9000 + HRA 6000 = 15000 Gross
    const basicComp = (await client.query(
      `INSERT INTO salary_components (company_id, component_name, component_code, component_type, calculation_type, default_value, is_active)
       VALUES ($1, 'Basic', 'BASIC', 'earning', 'fixed', 9000, true) RETURNING id`,
      [compId],
    )).rows[0].id;
    const hraComp = (await client.query(
      `INSERT INTO salary_components (company_id, component_name, component_code, component_type, calculation_type, default_value, is_active)
       VALUES ($1, 'HRA', 'HRA', 'earning', 'fixed', 6000, true) RETURNING id`,
      [compId],
    )).rows[0].id;
    const tplId = (await client.query(
      `INSERT INTO salary_structure_templates (company_id, template_name, is_active)
       VALUES ($1, 'Standard 15k', true) RETURNING id`,
      [compId],
    )).rows[0].id;
    await client.query(
      `INSERT INTO salary_template_components (template_id, component_id, sort_order, is_active)
       VALUES ($1, $2, 1, true), ($1, $3, 2, true)`,
      [tplId, basicComp, hraComp],
    );
    await client.query(
      `INSERT INTO employee_salary_assignments (company_id, employee_id, template_id, effective_from, ctc, gross_salary, salary_status)
       VALUES ($1, $2, $3, '2026-01-01', 180000, 15000, 'active')`,
      [compId, empId, tplId],
    );

    // Approved Incentive = 5000 (Total Salary = 15000 + 5000 = 20000)
    await client.query(
      `INSERT INTO incentive_submissions (
         company_id, employee_id, client_name, product_name, price, incentive_amount, status,
         submitted_at, approved_at, performance_month, performance_year
       ) VALUES ($1, $2, 'Demo Client', 'Plan', 25000, 5000, 'approved', '2026-11-10T10:00:00Z', '2026-11-11T10:00:00Z', 11, 2026)`,
      [compId, empId],
    );

    // Unpaid leave type (1 day LWP)
    const lwpTypeId = (await client.query(
      `INSERT INTO leave_types (company_id, name, code, days_per_year, is_paid, is_active)
       VALUES ($1, 'LWP', 'LWP', 0, false, true) RETURNING id`,
      [compId],
    )).rows[0].id;
    await client.query(
      `INSERT INTO leave_requests (employee_id, company_id, leave_type_id, start_date, end_date, total_days, charged_days, reason, status)
       VALUES ($1, $2, $3, '2026-11-10', '2026-11-10', 1, 1, 'LWP test reason', 'approved')`,
      [empId, compId, lwpTypeId],
    );

    // Attendance: 2 absent (Nov 11,12), 1 half_day (Nov 13), 60 late mins (Nov 14)
    await client.query(
      `INSERT INTO attendance_records (employee_id, company_id, work_date, status, late_minutes) VALUES
       ($1, $2, '2026-11-11', 'absent', 0),
       ($1, $2, '2026-11-12', 'absent', 0),
       ($1, $2, '2026-11-13', 'half_day', 0),
       ($1, $2, '2026-11-14', 'present', 60)`,
      [empId, compId],
    );

    // Per-hour deduction policy (1 hour = dailyRate / 8 = 600 / 8 = 75, NOT 800 / 8 = 100)
    await client.query(
      `INSERT INTO deduction_policies (company_id, name, category, calculation_type, calculation_value, effective_from, is_active, automatic, approval_required)
       VALUES ($1, 'Short Hours Deduction', 'other', 'per_hour', 0, '2026-11-01', true, true, false)`,
      [compId],
    );

    const calc = await calculateEmployeePayroll({
      employeeId: empId,
      companyId: compId,
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      workingDays: 25,
    });

    assert.equal(calc.success, true);
    // Daily Rate MUST be 15000 / 25 = 600 (NOT 20000 / 25 = 800)
    assert.equal(calc.reconciliation_snapshot.lwp_daily_rate, 600);

    const byCode = Object.fromEntries(calc.deductions_snapshot.map((d) => [d.component_code, d.amount]));
    assert.equal(byCode.LWP, 600);       // 1 * 600
    assert.equal(byCode.ABSENT, 1200);   // 2 * 600
    assert.equal(byCode.HALF_DAY, 300);  // 1 * 50% * 600
    // Per-hour (1 hr * 600 / 8 = 75)
    const hrDed = calc.deductions_snapshot.find((d) => d.component_name === 'Short Hours Deduction');
    assert.equal(hrDed?.amount, 75);

    assert.equal(calc.total_deductions, 2175); // 600 + 1200 + 300 + 75
    assert.equal(calc.total_earnings, 20000);  // 15000 Gross + 5000 Incentive
    assert.equal(calc.net_salary, 17825);      // (15000 - 2175) + 5000

    // Now declare 2 company holidays:
    // 1) 2026-11-12 (overrides an existing absent record!)
    // 2) 2026-11-18 (date with NO attendance record at all)
    // Both MUST be treated as Full Day Present with zero absent deduction!
    await client.query(
      `INSERT INTO holidays (company_id, name, holiday_date) VALUES
       ($1, 'Mid-Month Override Holiday', '2026-11-12'),
       ($1, 'Declared Festival Holiday', '2026-11-18')`,
      [compId],
    );

    const calcWithHolidays = await calculateEmployeePayroll({
      employeeId: empId,
      companyId: compId,
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      workingDays: 25,
    });

    assert.equal(calcWithHolidays.success, true);
    assert.equal(calcWithHolidays.reconciliation_snapshot.holiday_days, 2);
    assert.equal(calcWithHolidays.present_days, 3, '1 present + 2 declared holidays = 3 full present days');
    assert.equal(calcWithHolidays.absent_days, 1, 'Holiday on 2026-11-12 overrides absent');
    const byCodeHol = Object.fromEntries(calcWithHolidays.deductions_snapshot.map((d) => [d.component_code, d.amount]));
    assert.equal(byCodeHol.ABSENT, 600); // Only 1 absent day remaining
    assert.equal(calcWithHolidays.total_deductions, 1575); // 600 LWP + 600 Absent + 300 HalfDay + 75 ShortHours
    assert.equal(calcWithHolidays.net_salary, 18425);
  } finally {
    if (userId) await client.query('DELETE FROM users WHERE id = $1', [userId]).catch(() => {});
    if (compId) await client.query('DELETE FROM companies WHERE id = $1', [compId]).catch(() => {});
    client.release();
  }
});

test('Salary Assignment Auto-Division: Monthly Gross divides proportionally and with balancing allowance without mismatch', () => {
  // 1. Fixed components (9000 + 6000 = 15000) assigned to 25000 Monthly Gross -> scales cleanly to 15000 + 10000 = 25000
  const scaled = resolveTemplateComponentsForGross([
    { id: 1, component_name: 'Basic', component_code: 'BASIC', component_type: 'earning', calculation_type: 'fixed', default_value: 9000 },
    { id: 2, component_name: 'HRA', component_code: 'HRA', component_type: 'earning', calculation_type: 'fixed', default_value: 6000 },
  ], { grossSalary: 25000 });
  assert.equal(scaled[0].amount, 15000);
  assert.equal(scaled[1].amount, 10000);
  assert.equal(scaled.reduce((s, c) => s + c.amount, 0), 25000);

  // 2. Percentage + zero fixed balancing component (50% of gross + 40% of basic + 0 Special) -> 15000 + 6000 + 9000 = 30000
  const balanced = resolveTemplateComponentsForGross([
    { id: 1, component_name: 'Basic', component_code: 'BASIC', component_type: 'earning', calculation_type: 'percentage', percentage_of: 'gross', percentage_value: 50 },
    { id: 2, component_name: 'HRA', component_code: 'HRA', component_type: 'earning', calculation_type: 'percentage', percentage_of: 'basic', percentage_value: 40 },
    { id: 3, component_name: 'Special Allowance', component_code: 'SPECIAL', component_type: 'earning', calculation_type: 'fixed', default_value: 0 },
  ], { grossSalary: 30000 });
  assert.equal(balanced[0].amount, 15000);
  assert.equal(balanced[1].amount, 6000);
  assert.equal(balanced[2].amount, 9000);
  assert.equal(balanced.reduce((s, c) => s + c.amount, 0), 30000);

  // 3. Zero-default 3-way split on 10000 -> 3333.33 + 3333.33 + 3333.34 = 10000.00 exact (no paise drift)
  const evenSplit = resolveTemplateComponentsForGross([
    { id: 1, component_name: 'Basic', component_code: 'BASIC', component_type: 'earning', calculation_type: 'fixed', default_value: 0 },
    { id: 2, component_name: 'HRA', component_code: 'HRA', component_type: 'earning', calculation_type: 'fixed', default_value: 0 },
    { id: 3, component_name: 'Conveyance', component_code: 'CONV', component_type: 'earning', calculation_type: 'fixed', default_value: 0 },
  ], { grossSalary: 10000 });
  const sumPaise = evenSplit.reduce((s, c) => s + Math.round(c.amount * 100), 0);
  assert.equal(sumPaise, 1000000);
});

test('Target Completion & Target Bonus: Full Target Salary added on top of Base Salary only after reaching Monthly Target', async () => {
  const client = await pool.connect();
  const tag = Date.now();
  let compId = null;
  let userId = null;

  try {
    compId = (await client.query(
      `INSERT INTO companies (company_name, company_code, email, is_active) VALUES ($1, $2, $3, true) RETURNING id`,
      [`TargetBonus Co ${tag}`, `TB_${tag}`, `tb_${tag}@test.com`],
    )).rows[0].id;
    userId = (await client.query(
      `INSERT INTO users (email, password_hash, role, company_id, is_active) VALUES ($1, 'hash', 'employee', $2, true) RETURNING id`,
      [`tb_emp_${tag}@test.com`, compId],
    )).rows[0].id;
    const empId = (await client.query(
      `INSERT INTO employees (company_id, user_id, first_name, last_name, employee_code, status, joining_date)
       VALUES ($1, $2, 'Target', 'Achiever', $3, 'active', '2026-01-01') RETURNING id`,
      [compId, userId, `TB_${tag}`],
    )).rows[0].id;

    await client.query(
      `INSERT INTO payroll_settings (company_id, working_days_rule) VALUES ($1, 26)`,
      [compId],
    );

    // Base Salary = 12,000
    const basicComp = (await client.query(
      `INSERT INTO salary_components (company_id, component_name, component_code, component_type, calculation_type, default_value, is_active)
       VALUES ($1, 'Basic', 'BASIC', 'earning', 'fixed', 12000, true) RETURNING id`,
      [compId],
    )).rows[0].id;
    const tplId = (await client.query(
      `INSERT INTO salary_structure_templates (company_id, template_name, is_active)
       VALUES ($1, 'Base 12k', true) RETURNING id`,
      [compId],
    )).rows[0].id;
    await client.query(
      `INSERT INTO salary_template_components (template_id, component_id, sort_order, is_active)
       VALUES ($1, $2, 1, true)`,
      [tplId, basicComp],
    );
    await client.query(
      `INSERT INTO employee_salary_assignments (company_id, employee_id, template_id, effective_from, ctc, gross_salary, salary_status)
       VALUES ($1, $2, $3, '2026-01-01', 144000, 12000, 'active')`,
      [compId, empId, tplId],
    );

    // Tiers: >= 80,000 -> 11,000; >= 150,000 -> 15,000
    await client.query(
      `INSERT INTO company_sales_target_tiers (company_id, min_sales_amount, target_total_salary, is_active) VALUES
       ($1, 80000, 11000, true),
       ($1, 150000, 15000, true)`,
      [compId],
    );

    // Approved sales = 150,000 (incentive 0 to isolate Base + Target Bonus; flat-rule product gives full 150,000 target credit)
    await client.query(
      `INSERT INTO incentive_submissions (
         company_id, employee_id, client_name, product_name, price, incentive_amount, status,
         submitted_at, approved_at, performance_month, performance_year
       ) VALUES ($1, $2, 'Target Client', 'WhatsApp Meta Setup', 150000, 0, 'approved', '2026-12-10T10:00:00Z', '2026-12-10T12:00:00Z', 12, 2026)`,
      [compId, empId],
    );

    // Case 1: Monthly Target = 200,000 -> 150,000 < 200,000 (not reached -> bonus MUST be 0)
    await client.query(
      `INSERT INTO employee_monthly_sales_targets (company_id, employee_id, month, year, target_sales_amount)
       VALUES ($1, $2, 12, 2026, 200000)`,
      [compId, empId],
    );

    const notReachedPayroll = await calculateEmployeePayroll({
      employeeId: empId,
      companyId: compId,
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      workingDays: 26,
    });
    assert.equal(notReachedPayroll.success, true);
    assert.equal(notReachedPayroll.bonus_total, 0);
    assert.equal(notReachedPayroll.total_earnings, 12000);
    assert.equal(notReachedPayroll.net_salary, 12000);

    const notReachedPerf = await getPerformanceStatistics({ companyId: compId, employeeId: empId, month: 12, year: 2026 });
    assert.equal(notReachedPerf.target_reached, false);
    assert.equal(notReachedPerf.target_bonus, 0);
    assert.equal(notReachedPerf.tier_applied, null);

    // Case 2: Monthly Target = 100,000 -> 150,000 >= 100,000 (reached! Full tier Target Salary 15,000 added on top of 12,000 = 27,000)
    await client.query(
      `UPDATE employee_monthly_sales_targets SET target_sales_amount = 100000
       WHERE company_id = $1 AND employee_id = $2 AND month = 12 AND year = 2026`,
      [compId, empId],
    );

    const reachedPayroll = await calculateEmployeePayroll({
      employeeId: empId,
      companyId: compId,
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      workingDays: 26,
    });
    assert.equal(reachedPayroll.success, true);
    assert.equal(reachedPayroll.bonus_total, 15000);
    assert.equal(reachedPayroll.total_earnings, 27000);
    assert.equal(reachedPayroll.net_salary, 27000);
    const bonusSnap = reachedPayroll.earnings_snapshot.find((e) => e.component_code === 'BONUS');
    assert.equal(bonusSnap?.component_name, 'Target Achievement Bonus');
    assert.equal(bonusSnap?.amount, 15000);

    const reachedPerf = await getPerformanceStatistics({ companyId: compId, employeeId: empId, month: 12, year: 2026 });
    assert.equal(reachedPerf.target_reached, true);
    assert.equal(reachedPerf.target_bonus, 15000);
    assert.equal(Number(reachedPerf.tier_applied?.target_total_salary), 15000);
  } finally {
    if (userId) await client.query('DELETE FROM users WHERE id = $1', [userId]).catch(() => {});
    if (compId) await client.query('DELETE FROM companies WHERE id = $1', [compId]).catch(() => {});
    client.release();
  }
});
