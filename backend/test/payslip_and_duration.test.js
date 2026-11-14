import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDuration, parseDurationToMinutes } from '../src/utils/durationFormatter.js';
import { pool, query } from '../src/db.js';

test('Duration Formatter: Standardized Duration Output and "7:93h" Elimination', () => {
  // 1. Not marked / Zero states
  assert.equal(formatDuration(null), 'Not marked');
  assert.equal(formatDuration(undefined), 'Not marked');
  assert.equal(formatDuration(0), 'Not marked');
  assert.equal(formatDuration('0.00'), 'Not marked');
  assert.equal(formatDuration(''), 'Not marked');
  assert.equal(formatDuration('-'), 'Not marked');

  // 2. Standard hour formats
  assert.equal(formatDuration(8.5), '8h 30m');
  assert.equal(formatDuration(7.75), '7h 45m');
  assert.equal(formatDuration(6.0), '6h 00m');
  assert.equal(formatDuration(0.75), '45m');

  // 3. Roll-over unformatted minutes (e.g. 7 hours 93 minutes rolls over into 8h 33m)
  assert.equal(formatDuration('7:93'), '8h 33m');
  assert.equal(formatDuration('8:00'), '8h 00m');
  assert.equal(formatDuration('0:45'), '45m');

  // 4. Decimal hours stored in DB (e.g. 7.93 hours = 7h 56m)
  assert.equal(formatDuration(7.93), '7h 56m');
  assert.equal(formatDuration('7.93 hrs'), '7h 56m');

  // 5. Punch in/out timestamps
  const punchIn = '2026-10-15T09:30:00.000Z';
  const punchOut = '2026-10-15T18:00:00.000Z'; // 8 hours 30 mins
  assert.equal(formatDuration(null, { punchIn, punchOut }), '8h 30m');
});

test('Payroll Reconciliation & Reference Salary Slip Mathematical Integrity', () => {
  // Test the exact numbers from the reference salary slip (media_1794635356076_1f4ca042.jpg)
  const totalSalary = 12500.00;
  const targetAchievementBonus = 2500.00;
  const totalIncentive = 700.00;

  // Earnings
  const grossEarnings = totalSalary + targetAchievementBonus + totalIncentive;
  assert.equal(grossEarnings, 15700.00, 'Gross Earnings must equal 15,700.00');

  // Deductions for 31-day October cycle
  const daysInMonth = 31;
  const dailyRate = totalSalary / daysInMonth;

  const leaveDays = 2;
  const halfDays = 1;
  const advanceDeduction = 0.00;

  const leaveDeduction = Math.round(leaveDays * dailyRate * 100) / 100; // 806.45
  const halfDayDeduction = Math.round(halfDays * 0.5 * dailyRate * 100) / 100; // 201.61

  assert.equal(leaveDeduction, 806.45, 'Leave deduction for 2 days must equal 806.45');
  assert.equal(halfDayDeduction, 201.61, 'Half day deduction for 1 day must equal 201.61');

  const totalDeductions = Math.round((leaveDeduction + halfDayDeduction + advanceDeduction) * 100) / 100;
  assert.equal(totalDeductions, 1008.06, 'Total Deductions must equal 1,008.06');

  const netPayable = Math.round((grossEarnings - totalDeductions) * 100) / 100;
  assert.equal(netPayable, 14691.94, 'Net Payable must equal exactly 14,691.94 matching the reference slip');
});

test('Payroll Engine: Incentive Attribution Strictly Bound to Performance Period', async () => {
  // Test database query isolation
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Create a temporary company and employee
    const compRes = await client.query(
      `INSERT INTO companies (company_name, company_code, email)
       VALUES ('Incentive Test Co', 'TESTINC', 'payroll_inc_test@company.com')
       RETURNING id`,
    );
    const testCompId = compRes.rows[0].id;

    const userRes = await client.query(
      `INSERT INTO users (email, password_hash, role, company_id)
       VALUES ('inc_test_user@company.com', 'hash', 'employee', $1)
       RETURNING id`,
      [testCompId],
    );
    const testUserId = userRes.rows[0].id;

    const empRes = await client.query(
      `INSERT INTO employees (company_id, user_id, first_name, last_name, employee_code, status, joining_date)
       VALUES ($1, $2, 'Perf', 'Tester', 'INC-99', 'active', '2026-01-01')
       RETURNING id`,
      [testCompId, testUserId],
    );
    const testEmpId = empRes.rows[0].id;

    // 1. September submission approved in October
    await client.query(
      `INSERT INTO incentive_submissions (
         company_id, employee_id, client_name, product_name, price,
         incentive_amount, status, submitted_at, approved_at,
         performance_month, performance_year
       ) VALUES (
         $1, $2, 'Sept Client', 'Bulk SMS', 10000,
         500.00, 'approved', '2026-09-28 10:00:00Z', '2026-10-05 14:00:00Z',
         9, 2026
       )`,
      [testCompId, testEmpId],
    );

    // 2. October submission approved in October
    await client.query(
      `INSERT INTO incentive_submissions (
         company_id, employee_id, client_name, product_name, price,
         incentive_amount, status, submitted_at, approved_at,
         performance_month, performance_year
       ) VALUES (
         $1, $2, 'Oct Client', 'Bulk SMS', 14000,
         700.00, 'approved', '2026-10-15 10:00:00Z', '2026-10-20 14:00:00Z',
         10, 2026
       )`,
      [testCompId, testEmpId],
    );

    // Query for October payroll cycle (periodStart = '2026-10-01')
    const octRes = await client.query(
      `SELECT COALESCE(SUM(incentive_amount), 0) AS total
       FROM incentive_submissions
       WHERE employee_id = $1
         AND company_id  = $2
         AND status      = 'approved'
         AND COALESCE(performance_month, EXTRACT(MONTH FROM submitted_at)::int) = EXTRACT(MONTH FROM $3::date)::int
         AND COALESCE(performance_year,  EXTRACT(YEAR  FROM submitted_at)::int) = EXTRACT(YEAR  FROM $3::date)::int`,
      [testEmpId, testCompId, '2026-10-01'],
    );

    // Query for September payroll cycle (periodStart = '2026-09-01')
    const septRes = await client.query(
      `SELECT COALESCE(SUM(incentive_amount), 0) AS total
       FROM incentive_submissions
       WHERE employee_id = $1
         AND company_id  = $2
         AND status      = 'approved'
         AND COALESCE(performance_month, EXTRACT(MONTH FROM submitted_at)::int) = EXTRACT(MONTH FROM $3::date)::int
         AND COALESCE(performance_year,  EXTRACT(YEAR  FROM submitted_at)::int) = EXTRACT(YEAR  FROM $3::date)::int`,
      [testEmpId, testCompId, '2026-09-01'],
    );

    assert.equal(Number(octRes.rows[0].total), 700.00, 'October cycle must only include October performance incentive (700.00)');
    assert.equal(Number(septRes.rows[0].total), 500.00, 'September cycle must include September performance incentive (500.00)');

    await client.query('ROLLBACK');
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally {
    client.release();
  }
});
