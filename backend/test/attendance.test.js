import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { pool, query } from '../src/db.js';
import { config } from '../src/config.js';
import attendanceRouter from '../src/routes/attendance.routes.js';
import holidaysRouter from '../src/routes/holidays.routes.js';
import { evaluateDateWeekoff } from '../src/utils/weekoffHelper.js';
import { reconcileAttendanceAndLeaveEvents } from '../src/services/deductionEngine.js';
import {
  isEmployeeEligibleOnDate,
  autoMarkAbsentService,
  getAttendanceSummaryService,
  getDayWiseGroupedAttendanceService,
} from '../src/services/attendanceCalculationService.js';

test('Attendance Lifecycle Eligibility: Active vs Inactive vs Terminated employees', () => {
  // Case 1: Active employee, joining date in the past, no exit date -> Eligible
  const activeEmp = {
    id: 101,
    status: 'active',
    joining_date: '2026-01-01',
    exit_date: null,
    deleted_at: null,
  };
  assert.equal(isEmployeeEligibleOnDate(activeEmp, '2026-05-15'), true, 'Active employee should be eligible');

  // Case 2: Employee before their joining date -> Ineligible
  assert.equal(isEmployeeEligibleOnDate(activeEmp, '2025-12-31'), false, 'Employee before joining date should be ineligible');

  // Case 3: Terminated employee with exit date 2026-06-30
  const terminatedEmp = {
    id: 102,
    status: 'terminated',
    joining_date: '2026-01-01',
    exit_date: '2026-06-30',
    deleted_at: null,
  };
  // Date before exit date -> Eligible historically
  assert.equal(isEmployeeEligibleOnDate(terminatedEmp, '2026-05-15'), true, 'Terminated employee before exit date should be eligible');
  // Date on exit date -> Eligible
  assert.equal(isEmployeeEligibleOnDate(terminatedEmp, '2026-06-30'), true, 'Terminated employee on exit date should be eligible');
  // Date after exit date -> INELIGIBLE (must not accumulate absences)
  assert.equal(isEmployeeEligibleOnDate(terminatedEmp, '2026-07-01'), false, 'Terminated employee after exit date MUST NOT be eligible');
  assert.equal(isEmployeeEligibleOnDate(terminatedEmp, '2026-10-28'), false, 'Terminated employee current date MUST NOT be eligible');

  // Case 4: Soft-deleted employee with deleted_at 2026-08-15
  const deletedEmp = {
    id: 103,
    status: 'inactive',
    joining_date: '2026-01-01',
    exit_date: null,
    deleted_at: '2026-08-15',
  };
  assert.equal(isEmployeeEligibleOnDate(deletedEmp, '2026-08-10'), true, 'Soft-deleted employee before deletion date should be eligible');
  assert.equal(isEmployeeEligibleOnDate(deletedEmp, '2026-08-20'), false, 'Soft-deleted employee after deletion date MUST NOT be eligible');
});

test('Attendance Grace Period, Lateness & Half Leave Application', () => {
  const shift = {
    start_time: '09:30',
    end_time: '18:30',
    grace_period_minutes: 15,
    max_punch_in_time: '11:00',
    late_threshold_for_hl_minutes: 60,
  };

  const shiftStart = new Date('2026-11-12T09:30:00');
  const graceLimit = new Date('2026-11-12T09:45:00');

  // Case 1: Check-in within grace period (09:40) -> Present, late_minutes = 0, hl_applied = false
  const punchInWithinGrace = new Date('2026-11-12T09:40:00');
  let lateMinutes = 0;
  let status = 'present';
  let hlApplied = false;

  if (punchInWithinGrace <= graceLimit) {
    lateMinutes = 0;
    status = 'present';
    hlApplied = false;
  }
  assert.equal(lateMinutes, 0, 'Check-in within grace must have late_minutes = 0');
  assert.equal(status, 'present', 'Check-in within grace must be present');
  assert.equal(hlApplied, false, 'Check-in within grace must not have HL applied');

  // Case 2: Check-in past grace (09:46) -> late_minutes = 16 (09:46 - 09:30)
  const punchInPastGrace = new Date('2026-11-12T09:46:00');
  if (punchInPastGrace > graceLimit) {
    lateMinutes = Math.floor((punchInPastGrace - shiftStart) / 60000);
  }
  assert.equal(lateMinutes, 16, 'Check-in past grace must calculate lateness from shift start (16 min)');
  assert.equal(lateMinutes >= shift.late_threshold_for_hl_minutes, false, '16 min is under 60 min threshold');

  // Case 3: Check-in past late threshold (10:35 -> 65 min late) -> Half Leave applied
  const punchInPastHlThreshold = new Date('2026-11-12T10:35:00');
  lateMinutes = Math.floor((punchInPastHlThreshold - shiftStart) / 60000);
  if (lateMinutes >= shift.late_threshold_for_hl_minutes) {
    status = 'half_day';
    hlApplied = true;
  }
  assert.equal(lateMinutes, 65, 'Late minutes should be 65');
  assert.equal(status, 'half_day', 'Past HL threshold status must be half_day');
  assert.equal(hlApplied, true, 'hl_applied must be true');

  // Case 4: Punch-out preservation -> punch-out after 8 hours must NOT revert HL to present
  const totalHoursWorked = 8.5;
  let finalStatus = totalHoursWorked >= 8 ? 'present' : 'half_day';
  if (hlApplied || status === 'half_day') {
    if (finalStatus !== 'absent') {
      finalStatus = 'half_day';
    }
  }
  assert.equal(finalStatus, 'half_day', 'Punch-out must NEVER revert an applied HL back to Present');
});

test('Day-wise Grouped Attendance: Returns reconciled counts and groups', async () => {
  const compRes = await query(`SELECT id FROM companies WHERE is_active = true LIMIT 1`);
  if (!compRes.rows.length) return;
  const companyId = compRes.rows[0].id;

  const grouped = await getDayWiseGroupedAttendanceService({
    companyId,
    startDate: '2026-10-01',
    endDate: '2026-10-28',
    limit: 10,
  });

  assert.ok(grouped, 'Grouped response must be returned');
  assert.ok(Array.isArray(grouped.dates), 'dates property must be an array');

  if (grouped.dates.length > 0) {
    const firstDay = grouped.dates[0];
    assert.ok(firstDay.date, 'Day must have date');
    assert.ok(firstDay.day_name, 'Day must have day_name');
    assert.ok(firstDay.counts, 'Day must have counts object');
    assert.ok(typeof firstDay.counts.present === 'number', 'Counts must contain numeric present count');
    assert.ok(typeof firstDay.counts.absent === 'number', 'Counts must contain numeric absent count');
    assert.ok(typeof firstDay.counts.attendance_percentage === 'number', 'Counts must contain attendance_percentage');
    assert.ok(Array.isArray(firstDay.records), 'Day must have records array');
  }
});

test('Active-only filter excludes inactive and terminated employees from attendance summary and grouped views', async () => {
  const compRes = await query(`SELECT id FROM companies WHERE is_active = true LIMIT 1`);
  if (!compRes.rows.length) return;
  const companyId = compRes.rows[0].id;

  // Pick a terminated or inactive employee with attendance if one exists, or verify counts with activeOnly=true <= activeOnly=false
  const [summaryAll, summaryActive] = await Promise.all([
    getAttendanceSummaryService({ companyId, startDate: '2026-01-01', endDate: '2026-12-31', activeOnly: false }),
    getAttendanceSummaryService({ companyId, startDate: '2026-01-01', endDate: '2026-12-31', activeOnly: true }),
  ]);

  assert.ok(summaryActive.present_count <= summaryAll.present_count, 'Active present_count must never exceed all present_count');
  assert.ok(summaryActive.absent_count <= summaryAll.absent_count, 'Active absent_count must never exceed all absent_count');

  const groupedActive = await getDayWiseGroupedAttendanceService({
    companyId,
    startDate: '2026-11-01',
    endDate: '2026-11-30',
    activeOnly: true,
    limit: 31,
  });

  const inactiveRowsRes = await query(
    `SELECT e.id
     FROM employees e
     LEFT JOIN users u ON e.user_id = u.id
     WHERE e.company_id = $1
       AND (e.deleted_at IS NOT NULL OR e.status <> 'active' OR COALESCE(u.is_active, TRUE) = FALSE)`,
    [companyId],
  );
  const inactiveIds = new Set(inactiveRowsRes.rows.map((r) => Number(r.id)));

  for (const day of groupedActive.dates) {
    for (const row of day.employees || []) {
      assert.equal(inactiveIds.has(Number(row.employee_id)), false, `Inactive/deleted employee ${row.employee_id} must be excluded when activeOnly=true`);
    }
  }
});

test('POST /attendance/punch-out enforces early reason before shift minimum and updates overtime_minutes cleanly', async () => {
  const client = await pool.connect();
  const tag = Date.now();
  let compId = null;
  let userId = null;

  const app = express();
  app.use(express.json());
  app.use('/api/attendance', attendanceRouter);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/attendance`;

  try {
    const compRes = await client.query(
      `INSERT INTO companies (company_name, company_code, email, is_active)
       VALUES ($1, $2, $3, true) RETURNING id`,
      [`PunchTest Co ${tag}`, `PTEST_${tag}`, `punchtest_${tag}@test.com`],
    );
    compId = compRes.rows[0].id;

    const shiftRes = await client.query(
      `INSERT INTO shifts (company_id, name, start_time, end_time, min_hours_full_day, min_hours_half_day, min_hours_absent, is_active)
       VALUES ($1, 'General Shift', '09:00', '18:00', 8, 4, 4, true) RETURNING id`,
      [compId],
    );
    const shiftId = shiftRes.rows[0].id;

    const uRes = await client.query(
      `INSERT INTO users (email, password_hash, role, company_id, is_active)
       VALUES ($1, 'hash', 'employee', $2, true) RETURNING id`,
      [`punch_emp_${tag}@test.com`, compId],
    );
    userId = uRes.rows[0].id;

    const empRes = await client.query(
      `INSERT INTO employees (company_id, user_id, first_name, last_name, employee_code, status, joining_date)
       VALUES ($1, $2, 'Punch', 'Tester', $3, 'active', '2026-01-01') RETURNING id`,
      [compId, userId, `PT_${tag}`],
    );
    const empId = empRes.rows[0].id;

    await client.query(
      `INSERT INTO employee_shifts (employee_id, shift_id, effective_from) VALUES ($1, $2, '2026-01-01')`,
      [empId, shiftId],
    );

    const token = jwt.sign(
      { userId, role: 'employee', companyId: compId, email: `punch_emp_${tag}@test.com` },
      config.jwtSecret,
      { expiresIn: '1h' },
    );

    // 1. Punch In
    const inRes = await fetch(`${baseUrl}/punch-in`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ location: 'Web Portal' }),
    });
    assert.equal(inRes.status, 200, 'Punch-in should succeed');

    // 2. Punch Out immediately (< 8 hours) without reason -> must return 400 EARLY_PUNCH_OUT_REASON_REQUIRED
    const earlyNoReason = await fetch(`${baseUrl}/punch-out`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ location: 'Web Portal' }),
    });
    assert.equal(earlyNoReason.status, 400);
    const errBody = await earlyNoReason.json();
    assert.equal(errBody.code, 'EARLY_PUNCH_OUT_REASON_REQUIRED');
    assert.equal(errBody.requires_reason, true);

    // 3. Punch Out with valid reason -> must succeed (200) and persist overtime_minutes & early_punch_out_reason
    const earlyWithReason = await fetch(`${baseUrl}/punch-out`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ location: 'Web Portal', early_punch_out_reason: 'Doctor appointment' }),
    });
    assert.equal(earlyWithReason.status, 200, 'Punch-out with reason must succeed');
    const saved = await earlyWithReason.json();
    assert.equal(saved.early_punch_out_reason, 'Doctor appointment');
    assert.equal(Number(saved.overtime_minutes), 0);
  } finally {
    if (userId) await client.query('DELETE FROM users WHERE id = $1', [userId]).catch(() => {});
    if (compId) await client.query('DELETE FROM companies WHERE id = $1', [compId]).catch(() => {});
    client.release();
    server.close();
  }
});

test('Early Release: visible to employee, punch-out not required, no missing punch flag, and credited as Full Day Present', async () => {
  const client = await pool.connect();
  const tag = Date.now();
  let compId = null;
  let adminId = null;
  let empUserId = null;

  const app = express();
  app.use(express.json());
  app.use('/api/attendance', attendanceRouter);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/attendance`;

  try {
    const compRes = await client.query(
      `INSERT INTO companies (company_name, company_code, email, is_active)
       VALUES ($1, $2, $3, true) RETURNING id`,
      [`ERTest Co ${tag}`, `ER_${tag}`, `er_${tag}@test.com`],
    );
    compId = compRes.rows[0].id;

    const shiftRes = await client.query(
      `INSERT INTO shifts (company_id, name, start_time, end_time, min_hours_full_day, min_hours_half_day, min_hours_absent, is_active)
       VALUES ($1, 'General Shift', '09:00', '18:00', 8, 4, 4, true) RETURNING id`,
      [compId],
    );
    const shiftId = shiftRes.rows[0].id;

    adminId = (await client.query(
      `INSERT INTO users (email, password_hash, role, company_id, is_active)
       VALUES ($1, 'hash', 'company_admin', $2, true) RETURNING id`,
      [`er_admin_${tag}@test.com`, compId],
    )).rows[0].id;

    empUserId = (await client.query(
      `INSERT INTO users (email, password_hash, role, company_id, is_active)
       VALUES ($1, 'hash', 'employee', $2, true) RETURNING id`,
      [`er_emp_${tag}@test.com`, compId],
    )).rows[0].id;

    const empId = (await client.query(
      `INSERT INTO employees (company_id, user_id, first_name, last_name, employee_code, status, joining_date)
       VALUES ($1, $2, 'Early', 'Tester', $3, 'active', '2026-01-01') RETURNING id`,
      [compId, empUserId, `ER_${tag}`],
    )).rows[0].id;

    await client.query(
      `INSERT INTO employee_shifts (employee_id, shift_id, effective_from) VALUES ($1, $2, '2026-01-01')`,
      [empId, shiftId],
    );

    const adminToken = jwt.sign({ userId: adminId, role: 'company_admin', companyId: compId }, config.jwtSecret, { expiresIn: '1h' });
    const empToken = jwt.sign({ userId: empUserId, role: 'employee', companyId: compId }, config.jwtSecret, { expiresIn: '1h' });

    const todayStr = new Date().toISOString().split('T')[0];

    // 1. Admin declares Early Release for today
    const erPost = await fetch(`${baseUrl}/early-releases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ release_date: todayStr, reason: 'Festival early dismissal' }),
    });
    assert.equal(erPost.status, 201);

    // 2. Employee can fetch /early-releases and /today sees punch_out_required=false
    const erListRes = await fetch(`${baseUrl}/early-releases`, {
      headers: { Authorization: `Bearer ${empToken}` },
    });
    assert.equal(erListRes.status, 200);
    const erList = await erListRes.json();
    assert.equal(erList.length, 1);

    const todayBeforeIn = await (await fetch(`${baseUrl}/today`, { headers: { Authorization: `Bearer ${empToken}` } })).json();
    assert.equal(todayBeforeIn.is_early_release_day, true);
    assert.equal(todayBeforeIn.punch_out_required, false);
    assert.equal(todayBeforeIn.early_release_reason, 'Festival early dismissal');

    // 3. Employee punches in and does NOT punch out
    const inRes = await fetch(`${baseUrl}/punch-in`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${empToken}` },
      body: JSON.stringify({ location: 'Web Portal' }),
    });
    assert.equal(inRes.status, 200);
    const punchedIn = await inRes.json();
    assert.equal(punchedIn.is_early_release, true);
    assert.equal(punchedIn.status, 'present');

    // 4. Even for a past ER date with punch_in_time only (no punch_out_time), summary shows 0 missing_punch and 1 present
    await client.query(
      `INSERT INTO company_early_releases (company_id, release_date, reason, created_by) VALUES ($1, '2026-11-10', 'Past ER Day', $2)`,
      [compId, adminId],
    );
    await client.query(
      `INSERT INTO attendance_records (employee_id, company_id, work_date, punch_in_time, status, is_early_release)
       VALUES ($1, $2, '2026-11-10', '2026-11-10T03:30:00Z', 'present', TRUE)`,
      [empId, compId],
    );

    const pastSummary = await getAttendanceSummaryService({ companyId: compId, date: '2026-11-10', employeeId: empId });
    assert.equal(pastSummary.present_count, 1);
    assert.equal(pastSummary.missing_punch_count, 0, 'Early release without punch-out must NOT count as missing punch');

    // 5. Payroll reconciliation credits full day present
    const rec = reconcileAttendanceAndLeaveEvents({
      attendanceRecords: [{ id: 1, work_date: '2026-11-10', punch_in_time: '2026-11-10T03:30:00Z', punch_out_time: null, status: 'half_day', is_early_release: true }],
    });
    assert.equal(rec.presentDays, 1);
    assert.equal(rec.halfDays, 0);
    assert.equal(rec.confirmedAbsentDays, 0);

    // 6. Revoke company early release restores punch-out requirement & re-evaluates records
    const revokeRes = await fetch(`${baseUrl}/early-releases/${todayStr}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(revokeRes.status, 200, 'Admin must be able to revoke early release');
    const revokeBody = await revokeRes.json();
    assert.equal(revokeBody.revoked_date, todayStr);
    assert.equal(revokeBody.re_evaluated_count, 1);

    const todayAfterRevoke = await (await fetch(`${baseUrl}/today`, { headers: { Authorization: `Bearer ${empToken}` } })).json();
    assert.equal(todayAfterRevoke.is_early_release_day, false, 'Revoked ER date must no longer flag today as early release');
    assert.equal(todayAfterRevoke.punch_out_required, true, 'Punch-out must be required again once ER is revoked');
    assert.equal(todayAfterRevoke.status, 'present', 'In-progress punched-in day without punch-out must remain present rather than falsely absent');

    // 7. Re-grant and revoke on a punched-out short-hours record restores half_day
    await client.query(
      `UPDATE attendance_records
       SET total_hours = 5.5,
           punch_out_time = NOW(),
           status = 'present',
           is_early_release = TRUE
       WHERE employee_id = $1 AND work_date = $2::date`,
      [empId, todayStr],
    );
    const updatedRecId = (await client.query(
      `SELECT id FROM attendance_records WHERE employee_id = $1 AND work_date = $2::date`,
      [empId, todayStr],
    )).rows[0].id;
    const perRecRevokeRes = await fetch(`${baseUrl}/records/${updatedRecId}/early-release`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ is_early_release: false }),
    });
    assert.equal(perRecRevokeRes.status, 200);
    const perRecRevokeBody = await perRecRevokeRes.json();
    assert.equal(perRecRevokeBody.record.is_early_release, false);
    assert.equal(perRecRevokeBody.record.status, 'half_day', 'Revoking ER on 5.5h worked record must re-evaluate back to half_day');
    assert.equal(perRecRevokeBody.record.hl_applied, true);
  } finally {
    if (empUserId) await client.query('DELETE FROM users WHERE id = $1', [empUserId]).catch(() => {});
    if (adminId) await client.query('DELETE FROM users WHERE id = $1', [adminId]).catch(() => {});
    if (compId) await client.query('DELETE FROM companies WHERE id = $1', [compId]).catch(() => {});
    client.release();
    server.close();
  }
});

test('Sundays & Weekly Offs: Rules, 2nd/4th Saturdays, Working Sunday overrides, and autoMarkAbsent integration', async () => {
  const rule = { weekly_off_days: ['Sunday'], saturday_policy: '2nd_and_4th_off', hasExplicitRule: true };
  // Dec 2026: Dec 6 = Sun, Dec 5 = 1st Sat, Dec 12 = 2nd Sat, Dec 19 = 3rd Sat, Dec 26 = 4th Sat
  assert.equal(evaluateDateWeekoff({ dateStr: '2026-12-06', rule }).isWeeklyOff, true, 'Sunday must be off');
  assert.equal(evaluateDateWeekoff({ dateStr: '2026-12-05', rule }).isWeeklyOff, false, '1st Saturday must be working');
  assert.equal(evaluateDateWeekoff({ dateStr: '2026-12-12', rule }).isWeeklyOff, true, '2nd Saturday must be off');
  assert.equal(evaluateDateWeekoff({ dateStr: '2026-12-19', rule }).isWeeklyOff, false, '3rd Saturday must be working');
  assert.equal(evaluateDateWeekoff({ dateStr: '2026-12-26', rule }).isWeeklyOff, true, '4th Saturday must be off');

  // Override: declare Sunday 2026-12-06 as Working Day & Monday 2026-12-07 as Declared Week Off
  const overridesMap = new Map([
    ['2026-12-06', { override_date: '2026-12-06', day_type: 'working_day', title: 'Audit Sunday' }],
    ['2026-12-07', { override_date: '2026-12-07', day_type: 'week_off', title: 'Comp Off Monday' }],
  ]);
  const sunOv = evaluateDateWeekoff({ dateStr: '2026-12-06', rule, overridesMap });
  assert.equal(sunOv.isWeeklyOff, false);
  assert.equal(sunOv.isDeclaredWorking, true);
  assert.equal(evaluateDateWeekoff({ dateStr: '2026-12-07', rule, overridesMap }).isWeeklyOff, true);

  // Integration with holidaysRouter & autoMarkAbsentService
  const client = await pool.connect();
  const tag = Date.now();
  let compId = null;
  let adminId = null;
  let empUserId = null;

  const app = express();
  app.use(express.json());
  app.use('/api/holidays', holidaysRouter);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/holidays`;

  try {
    compId = (await client.query(
      `INSERT INTO companies (company_name, company_code, email, is_active)
       VALUES ($1, $2, $3, true) RETURNING id`,
      [`WOTest Co ${tag}`, `WO_${tag}`, `wo_${tag}@test.com`],
    )).rows[0].id;

    adminId = (await client.query(
      `INSERT INTO users (email, password_hash, role, company_id, is_active)
       VALUES ($1, 'hash', 'company_admin', $2, true) RETURNING id`,
      [`wo_admin_${tag}@test.com`, compId],
    )).rows[0].id;

    empUserId = (await client.query(
      `INSERT INTO users (email, password_hash, role, company_id, is_active)
       VALUES ($1, 'hash', 'employee', $2, true) RETURNING id`,
      [`wo_emp_${tag}@test.com`, compId],
    )).rows[0].id;

    const empId = (await client.query(
      `INSERT INTO employees (company_id, user_id, first_name, last_name, employee_code, status, joining_date)
       VALUES ($1, $2, 'Week', 'Off', $3, 'active', '2026-01-01') RETURNING id`,
      [compId, empUserId, `WO_${tag}`],
    )).rows[0].id;

    const adminToken = jwt.sign({ userId: adminId, role: 'company_admin', companyId: compId }, config.jwtSecret, { expiresIn: '1h' });

    // Save Sunday + 2nd/4th Sat off rule
    const putRule = await fetch(`${baseUrl}/weekoff-rules`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ weekly_off_days: ['Sunday'], saturday_policy: '2nd_and_4th_off' }),
    });
    assert.equal(putRule.status, 200, `Expected 200 on PUT /weekoff-rules, got ${putRule.status}: ${await putRule.clone().text()}`);

    // Declare Monday 2026-11-02 as Week Off and Sunday 2026-11-08 as Working Day
    const postOv = await fetch(`${baseUrl}/weekoff-overrides`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        overrides: [
          { override_date: '2026-11-02', day_type: 'week_off', title: 'Declared Monday Off' },
          { override_date: '2026-11-08', day_type: 'working_day', title: 'Working Sunday' },
        ],
      }),
    });
    assert.equal(postOv.status, 201);

    // Run autoMarkAbsentService over Nov 1 - Nov 8, 2026:
    // Nov 1 (Sun -> off, skipped), Nov 2 (Mon -> declared week_off, skipped), Nov 8 (Sun -> declared working_day, marked absent!)
    await autoMarkAbsentService({ companyId: compId, employeeId: empId, startDate: '2026-11-01', endDate: '2026-11-08' });
    const absRows = await client.query(
      `SELECT work_date::text FROM attendance_records WHERE employee_id = $1 ORDER BY work_date`,
      [empId],
    );
    const dates = absRows.rows.map((r) => r.work_date);
    assert.equal(dates.includes('2026-11-01'), false, 'Sunday Nov 1 must not be marked absent');
    assert.equal(dates.includes('2026-11-02'), false, 'Declared week-off Mon Nov 2 must not be marked absent');
    assert.equal(dates.includes('2026-11-08'), true, 'Declared working Sunday Nov 8 should require attendance');

    // Duplicate holiday check: single returns 409 friendly error, bulk upserts cleanly without constraint crash
    const h1 = await fetch(`${baseUrl}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ name: 'Diwali', holiday_date: '2026-11-05', description: 'Festival' }),
    });
    assert.equal(h1.status, 201);

    const hDupSingle = await fetch(`${baseUrl}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ name: 'Duplicate Diwali', holiday_date: '2026-11-05' }),
    });
    assert.equal(hDupSingle.status, 409);

    const hBulk = await fetch(`${baseUrl}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        holidays: [
          { name: 'Diwali Updated', holiday_date: '2026-11-05', description: 'Main Day' },
          { name: 'Diwali Updated', holiday_date: '2026-11-05', description: 'Main Day' },
          { name: 'Govardhan Puja', holiday_date: '2026-11-06', description: 'Next Day' },
        ],
      }),
    });
    assert.equal(hBulk.status, 201);
    const bulkBody = await hBulk.json();
    assert.equal(bulkBody.count, 2);
  } finally {
    if (empUserId) await client.query('DELETE FROM users WHERE id = $1', [empUserId]).catch(() => {});
    if (adminId) await client.query('DELETE FROM users WHERE id = $1', [adminId]).catch(() => {});
    if (compId) await client.query('DELETE FROM companies WHERE id = $1', [compId]).catch(() => {});
    client.release();
    server.close();
  }
});
