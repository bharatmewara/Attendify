import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateNetWorkingHours,
  evaluateEarlyLeavePolicy,
  evaluateEarlyPunchOutRequirement,
  resolveAttendanceStatusFromShift,
  shouldNotifyAdminOnEarlyPunchOut,
} from '../src/utils/shiftAttendancePolicy.js';

const shift = { min_hours_full_day: 8, min_hours_half_day: 4, min_hours_absent: 4, break_duration_minutes: 0 };

test('shift thresholds classify full day, half day and absent at their exact boundaries', () => {
  assert.equal(resolveAttendanceStatusFromShift(shift, 8), 'present');
  assert.equal(resolveAttendanceStatusFromShift(shift, 7.99), 'half_day');
  assert.equal(resolveAttendanceStatusFromShift(shift, 4), 'half_day');
  assert.equal(resolveAttendanceStatusFromShift(shift, 3.99), 'absent');
});

test('approved early release preserves present status under the configured thresholds', () => {
  assert.equal(resolveAttendanceStatusFromShift(shift, 2, true), 'present');
});

test('net working hours subtract the configured break for same-day and overnight shifts', () => {
  const withBreak = { break_duration_minutes: 60 };
  assert.equal(calculateNetWorkingHours(new Date('2026-12-01T09:00:00Z'), new Date('2026-12-01T18:00:00Z'), withBreak), '8.00');
  assert.equal(calculateNetWorkingHours(new Date('2026-12-01T22:00:00Z'), new Date('2026-12-02T06:00:00Z'), { break_duration_minutes: 30 }), '7.50');
});

test('early punch-out requires a valid reason when net hours are below shift minimum full-day hours', () => {
  const missingReason = evaluateEarlyPunchOutRequirement({ shift, totalHours: 5.5, isEarlyRelease: false, reason: '' });
  assert.equal(missingReason.requiresReason, true);
  assert.equal(missingReason.valid, false);
  assert.match(missingReason.errorMessage, /below shift minimum/i);

  const shortReason = evaluateEarlyPunchOutRequirement({ shift, totalHours: 7.99, isEarlyRelease: false, reason: 'ok' });
  assert.equal(shortReason.requiresReason, true);
  assert.equal(shortReason.valid, false);

  const validEarly = evaluateEarlyPunchOutRequirement({ shift, totalHours: 6.25, isEarlyRelease: false, reason: '  Medical appointment  ' });
  assert.equal(validEarly.requiresReason, true);
  assert.equal(validEarly.valid, true);
  assert.equal(validEarly.cleanReason, 'Medical appointment');

  const metMinimum = evaluateEarlyPunchOutRequirement({ shift, totalHours: 8, isEarlyRelease: false, reason: '' });
  assert.equal(metMinimum.requiresReason, false);
  assert.equal(metMinimum.valid, true);

  const earlyReleaseWaived = evaluateEarlyPunchOutRequirement({ shift, totalHours: 4, isEarlyRelease: true, reason: '' });
  assert.equal(earlyReleaseWaived.requiresReason, false);
  assert.equal(earlyReleaseWaived.valid, true);
});

test('admin email alert triggers ONLY when employee actually left early (never on-time or Early Release)', () => {
  assert.equal(shouldNotifyAdminOnEarlyPunchOut({ isEarlyRelease: false, earlyLeaveMinutes: 0, earlyEval: { action: 'none' }, earlyPunchOutReason: null }), false);
  assert.equal(shouldNotifyAdminOnEarlyPunchOut({ isEarlyRelease: true, earlyLeaveMinutes: 120, earlyPunchOutReason: 'Emergency' }), false);
  assert.equal(shouldNotifyAdminOnEarlyPunchOut({ isEarlyRelease: false, earlyLeaveMinutes: 10, earlyEval: { action: 'ignore' } }), false);
  assert.equal(shouldNotifyAdminOnEarlyPunchOut({ isEarlyRelease: false, earlyLeaveMinutes: 0, earlyEval: { action: 'none' } }), false);
  assert.equal(shouldNotifyAdminOnEarlyPunchOut({ isEarlyRelease: false, earlyLeaveMinutes: 45, earlyEval: { action: 'none' } }), true);
  assert.equal(shouldNotifyAdminOnEarlyPunchOut({ isEarlyRelease: false, earlyLeaveMinutes: 0, earlyPunchOutReason: 'Doctor visit' }), true);

  const onTimeEval = evaluateEarlyLeavePolicy({
    earlyLeaveMinutes: 0,
    policy: { early_leave_grace_minutes: 15, early_leave_half_day_minutes: 60 },
  });
  assert.equal(onTimeEval.action, 'none');
  assert.equal(
    shouldNotifyAdminOnEarlyPunchOut({
      isEarlyRelease: false,
      earlyLeaveMinutes: 0,
      earlyEval: onTimeEval,
      earlyPunchOutReason: null,
    }),
    false,
  );
});
