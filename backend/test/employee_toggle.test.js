import test from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../src/db.js';

test('Employee toggle-active updates status without type deduction errors', async () => {
  const empRes = await query('SELECT id, user_id, status FROM employees WHERE deleted_at IS NULL LIMIT 1');
  if (!empRes.rows.length) return;
  const emp = empRes.rows[0];

  const targetStatus = emp.status === 'active' ? 'inactive' : 'active';

  // Perform toggle update
  const res1 = await query(
    `UPDATE employees
     SET status = $1::varchar,
         exit_date = CASE WHEN $1::varchar = 'active' THEN NULL ELSE COALESCE(exit_date, CURRENT_DATE) END,
         updated_at = NOW()
     WHERE id = $2::int
     RETURNING id, status, exit_date`,
    [targetStatus, emp.id],
  );

  assert.equal(res1.rows[0].status, targetStatus);

  // Revert back
  const res2 = await query(
    `UPDATE employees
     SET status = $1::varchar,
         exit_date = CASE WHEN $1::varchar = 'active' THEN NULL ELSE COALESCE(exit_date, CURRENT_DATE) END,
         updated_at = NOW()
     WHERE id = $2::int
     RETURNING id, status, exit_date`,
    [emp.status, emp.id],
  );

  assert.equal(res2.rows[0].status, emp.status);
});
