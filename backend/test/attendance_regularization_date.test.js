import { test } from 'node:test';
import assert from 'node:assert/strict';
import { query, pool } from '../src/db.js';
import { getAttendanceSummaryService } from '../src/services/attendanceCalculationService.js';

test('AR Date Integrity & On Duty (OD) Workflow Verification', async (t) => {
  // Setup clean test company, user, and employee
  const compRes = await query(`
    INSERT INTO companies (company_name, company_code, email, is_active)
    VALUES ('AR Test Corp', 'AR' || floor(random()*10000), 'artest_' || floor(random()*10000) || '@test.com', true)
    RETURNING id
  `);
  const companyId = compRes.rows[0].id;

  const userRes = await query(`
    INSERT INTO users (email, password_hash, role, company_id, is_active)
    VALUES ('aruser_' || floor(random()*10000) || '@test.com', 'hash', 'employee', $1, true)
    RETURNING id
  `, [companyId]);
  const userId = userRes.rows[0].id;

  const adminRes = await query(`
    INSERT INTO users (email, password_hash, role, company_id, is_active)
    VALUES ('aradmin_' || floor(random()*10000) || '@test.com', 'hash', 'company_admin', $1, true)
    RETURNING id
  `, [companyId]);
  const adminId = adminRes.rows[0].id;

  const empRes = await query(`
    INSERT INTO employees (company_id, user_id, first_name, last_name, employee_code, joining_date, status)
    VALUES ($1, $2, 'Test', 'Employee', 'EMP_AR_001', '2026-01-01', 'active')
    RETURNING id
  `, [companyId, userId]);
  const employeeId = empRes.rows[0].id;

  await t.test('Submitting AR for 2026-11-13 and approving retains strict 2026-11-13 (never 12 Nov)', async () => {
    const targetDate = '2026-11-13';

    // 1. Employee creates AR request for 13 November
    const reqRes = await query(`
      INSERT INTO attendance_regularization_requests (
        employee_id, company_id, work_date, punch_in_time, punch_out_time, reason, request_type
      ) VALUES ($1, $2, $3::date, '09:30:00'::time, '18:30:00'::time, 'Forgot ID card on 13th', 'missing_punch_out')
      RETURNING *
    `, [employeeId, companyId, targetDate]);

    assert.equal(reqRes.rows[0].work_date, targetDate, 'Request work_date must be strictly 2026-11-13');
    const reqId = reqRes.rows[0].id;

    // 2. Admin approves the AR request
    await query(`
      INSERT INTO attendance_records (
        employee_id, company_id, work_date, punch_in_time, punch_out_time, total_hours, status, source, notes, approved_by
      ) VALUES ($1::int, $2::int, $3::date, '2026-11-13 09:30:00+05:30', '2026-11-13 18:30:00+05:30', 9.00, 'present', 'web', 'Attendance AR approved: Forgot ID card on 13th', $4::int)
      ON CONFLICT (employee_id, work_date)
      DO UPDATE SET
        punch_in_time = EXCLUDED.punch_in_time,
        punch_out_time = EXCLUDED.punch_out_time,
        total_hours = EXCLUDED.total_hours,
        status = EXCLUDED.status,
        notes = EXCLUDED.notes,
        approved_by = EXCLUDED.approved_by
    `, [employeeId, companyId, targetDate, adminId]);

    await query(`
      UPDATE attendance_regularization_requests
      SET status = 'approved', approved_by = $1, approved_at = NOW()
      WHERE id = $2
    `, [adminId, reqId]);

    // 3. Verify attendance record in database
    const attRecordRes = await query(`
      SELECT work_date, status, total_hours, notes
      FROM attendance_records
      WHERE employee_id = $1 AND company_id = $2
    `, [employeeId, companyId]);

    assert.equal(attRecordRes.rows.length, 1, 'Exactly one attendance record must exist');
    assert.equal(attRecordRes.rows[0].work_date, targetDate, 'Attendance record date must be 2026-11-13, not 12 Nov');
    assert.equal(attRecordRes.rows[0].status, 'present');
  });

  await t.test('Submitting On Duty (OD) request for 2026-11-14 updates status to on_duty without duplicates', async () => {
    const odDate = '2026-11-14';

    // 1. Create OD request
    const odReqRes = await query(`
      INSERT INTO attendance_regularization_requests (
        employee_id, company_id, work_date, punch_in_time, punch_out_time, reason, request_type, od_location, od_purpose
      ) VALUES ($1, $2, $3::date, '10:00:00'::time, '18:00:00'::time, 'Client onsite deployment', 'on_duty', 'Mumbai Client Site', 'System Installation')
      RETURNING *
    `, [employeeId, companyId, odDate]);

    assert.equal(odReqRes.rows[0].work_date, odDate);
    assert.equal(odReqRes.rows[0].request_type, 'on_duty');
    const odId = odReqRes.rows[0].id;

    // 2. Admin approves OD
    await query(`
      INSERT INTO attendance_records (
        employee_id, company_id, work_date, punch_in_time, punch_out_time, total_hours, status, source, notes, approved_by
      ) VALUES ($1::int, $2::int, $3::date, '2026-11-14 10:00:00+05:30', '2026-11-14 18:00:00+05:30', 8.00, 'on_duty', 'web', 'On Duty (OD) approved: System Installation at Mumbai Client Site', $4::int)
      ON CONFLICT (employee_id, work_date)
      DO UPDATE SET
        status = 'on_duty',
        notes = EXCLUDED.notes,
        approved_by = EXCLUDED.approved_by
    `, [employeeId, companyId, odDate, adminId]);

    await query(`
      UPDATE attendance_regularization_requests
      SET status = 'approved', approved_by = $1, approved_at = NOW()
      WHERE id = $2
    `, [adminId, odId]);

    // 3. Verify attendance record in database
    const odRecordRes = await query(`
      SELECT work_date, status, notes
      FROM attendance_records
      WHERE employee_id = $1 AND work_date = $2::date
    `, [employeeId, odDate]);

    assert.equal(odRecordRes.rows.length, 1);
    assert.equal(odRecordRes.rows[0].work_date, odDate);
    assert.equal(odRecordRes.rows[0].status, 'on_duty');
  });

  await t.test('Attendance Summary reconciles Present, On Duty, and Working Days', async () => {
    const summary = await getAttendanceSummaryService({
      companyId,
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      employeeId,
    });

    assert.equal(summary.present_count, 1, 'Must have 1 present day (from AR)');
    assert.equal(summary.od_count, 1, 'Must have 1 On Duty day');
    assert.equal(summary.on_duty_count, 1, 'on_duty_count alias should match');
    assert.equal(summary.working_days, 2, 'Working days count must be 2');
    assert.equal(summary.attendance_percentage, 100, '100% attendance rate for present + OD');
  });

  // Cleanup
  await query('DELETE FROM companies WHERE id = $1', [companyId]);
});
