import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateNetWorkingHours, resolveAttendanceStatusFromShift } from '../src/utils/shiftAttendancePolicy.js';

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
