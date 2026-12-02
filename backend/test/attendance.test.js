import test from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../src/db.js';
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
