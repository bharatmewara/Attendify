import express from 'express';
import { query } from '../db.js';
import { authenticate, authorize, requireCompanyContext, tenantIsolation } from '../middleware/auth.middleware.js';
import { sendEmail } from '../utils/email.js';
import { loadCompanyWeekoffConfig } from '../utils/weekoffHelper.js';

const router = express.Router();

// Get all holidays for the company
router.get('/', authenticate, tenantIsolation, async (req, res) => {
  try {
    const { year } = req.query;
    let queryText = 'SELECT * FROM holidays WHERE ($1::int IS NULL OR company_id = $1)';
    const params = [req.companyId];
    if (year) {
      queryText += ` AND EXTRACT(YEAR FROM holiday_date) = $2`;
      params.push(year);
    }
    queryText += ' ORDER BY holiday_date ASC';
    const result = await query(queryText, params);
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Create holiday(s)
router.post('/', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const isBulk = Array.isArray(req.body) || Array.isArray(req.body?.holidays);
    const holidaysInput = Array.isArray(req.body)
      ? req.body
      : Array.isArray(req.body?.holidays)
        ? req.body.holidays
        : [req.body];

    const rawValid = holidaysInput
      .filter((h) => h && h.name && String(h.name).trim() && h.holiday_date)
      .map((h) => ({
        name: String(h.name).trim(),
        holiday_date: String(h.holiday_date).trim().split('T')[0],
        description: h.description ? String(h.description).trim() : '',
      }));

    // Deduplicate entries on the same holiday_date within the same payload
    const dedupMap = new Map();
    for (const h of rawValid) {
      dedupMap.set(h.holiday_date, h);
    }
    const validHolidays = Array.from(dedupMap.values());

    if (validHolidays.length === 0) {
      return res.status(400).json({ message: 'At least one valid holiday with name and date is required.' });
    }

    if (!isBulk) {
      const target = validHolidays[0];
      const existing = await query(
        `SELECT id, name FROM holidays WHERE company_id = $1 AND holiday_date = $2::date LIMIT 1`,
        [req.companyId, target.holiday_date],
      );
      if (existing.rows.length > 0) {
        return res.status(409).json({
          message: `Holiday "${existing.rows[0].name}" is already declared on ${target.holiday_date}. Edit it instead or choose another date.`,
        });
      }
    }

    const inserted = [];
    for (const h of validHolidays) {
      const result = await query(
        `INSERT INTO holidays (company_id, name, holiday_date, description)
         VALUES ($1, $2, $3::date, $4)
         ON CONFLICT (company_id, holiday_date)
         DO UPDATE SET
           name = EXCLUDED.name,
           description = EXCLUDED.description,
           updated_at = NOW()
         RETURNING *`,
        [req.companyId, h.name, h.holiday_date, h.description]
      );
      if (result.rows[0]) {
        inserted.push(result.rows[0]);
      }
    }

    try {
      const employeeResult = await query(
        `SELECT u.email, e.first_name FROM employees e JOIN users u ON e.user_id = u.id WHERE e.company_id = $1 AND e.status = 'active'`,
        [req.companyId]
      );
      const emails = employeeResult.rows.map((r) => r.email).filter(Boolean);
      if (emails.length > 0) {
        if (inserted.length === 1) {
          const holiday = inserted[0];
          const dateLabel = String(holiday.holiday_date).split('T')[0];
          const subject = `Holiday Added: ${holiday.name} on ${dateLabel}`;
          const text = `Hello,\n\nA new holiday has been added: ${holiday.name} (${dateLabel}).\n${holiday.description || ''}\n\nEnjoy your day off!\nAttendify`;
          await Promise.allSettled(emails.map((email) => sendEmail({ to: email, subject, text })));
        } else {
          const subject = `Multiple Holidays Added (${inserted.length} Days)`;
          const holidayList = inserted.map((h) => `• ${h.name}: ${String(h.holiday_date).split('T')[0]}${h.description ? ` (${h.description})` : ''}`).join('\n');
          const text = `Hello,\n\nThe following holidays have been added to the calendar:\n\n${holidayList}\n\nAttendify HRMS`;
          await Promise.allSettled(emails.map((email) => sendEmail({ to: email, subject, text })));
        }
      }
    } catch (emailError) {
      console.error('Holiday notification email failed', emailError);
    }

    if (isBulk) {
      return res.status(201).json({
        message: `${inserted.length} holiday(s) saved successfully`,
        count: inserted.length,
        holidays: inserted,
      });
    }

    return res.status(201).json(inserted[0]);
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ message: 'A holiday is already configured for this date.' });
    }
    return res.status(500).json({ message: error.message });
  }
});

// ─── Weekly Off Rules & Declared Week-Off / Working-Day Overrides ────────────

router.get('/weekoff-config', authenticate, tenantIsolation, async (req, res) => {
  try {
    const { start_date, end_date } = req.query;
    const cfg = await loadCompanyWeekoffConfig(req.companyId, start_date || null, end_date || null);
    res.json({
      rule: cfg.rule,
      overrides: cfg.overrides,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

router.put(
  '/weekoff-rules',
  authenticate,
  authorize('company_admin', 'super_admin'),
  tenantIsolation,
  requireCompanyContext,
  async (req, res) => {
    try {
      const { weekly_off_days = ['Sunday'], saturday_policy = 'all_working' } = req.body;
      const allowedPolicies = ['all_working', 'all_off', '2nd_and_4th_off', '1st_and_3rd_off'];
      if (!allowedPolicies.includes(saturday_policy)) {
        return res.status(400).json({ message: 'Invalid saturday_policy value.' });
      }
      const cleanDays = Array.isArray(weekly_off_days)
        ? weekly_off_days.map((d) => String(d).trim()).filter(Boolean)
        : ['Sunday'];

      const result = await query(
        `INSERT INTO company_weekoff_rules (company_id, weekly_off_days, saturday_policy, created_by, created_at, updated_at)
         VALUES ($1::int, $2::jsonb, $3::varchar, $4::int, NOW(), NOW())
         ON CONFLICT (company_id)
         DO UPDATE SET
           weekly_off_days = EXCLUDED.weekly_off_days,
           saturday_policy = EXCLUDED.saturday_policy,
           updated_at = NOW()
         RETURNING *`,
        [req.companyId, JSON.stringify(cleanDays), saturday_policy, req.user.id],
      );

      res.json({
        message: 'Weekly off schedule saved successfully.',
        rule: {
          weekly_off_days: result.rows[0].weekly_off_days,
          saturday_policy: result.rows[0].saturday_policy,
          hasExplicitRule: true,
        },
      });
    } catch (error) {
      console.error('PUT /holidays/weekoff-rules failed:', error);
      res.status(500).json({ message: error.message });
    }
  },
);

router.post(
  '/weekoff-overrides',
  authenticate,
  authorize('company_admin', 'super_admin'),
  tenantIsolation,
  requireCompanyContext,
  async (req, res) => {
    try {
      const items = Array.isArray(req.body?.overrides)
        ? req.body.overrides
        : Array.isArray(req.body)
          ? req.body
          : [req.body];

      const cleanItems = items
        .filter((it) => it && it.override_date)
        .map((it) => ({
          override_date: String(it.override_date).split('T')[0],
          day_type: it.day_type === 'working_day' ? 'working_day' : 'week_off',
          title: String(it.title || (it.day_type === 'working_day' ? 'Declared Working Day' : 'Declared Week Off')).trim(),
          notes: it.notes ? String(it.notes).trim() : '',
        }));

      if (cleanItems.length === 0) {
        return res.status(400).json({ message: 'At least one override_date is required.' });
      }

      const saved = [];
      for (const item of cleanItems) {
        const resRow = await query(
          `INSERT INTO company_weekoff_overrides (company_id, override_date, day_type, title, notes, created_by, created_at, updated_at)
           VALUES ($1::int, $2::date, $3::varchar, $4::varchar, $5::text, $6::int, NOW(), NOW())
           ON CONFLICT (company_id, override_date)
           DO UPDATE SET
             day_type = EXCLUDED.day_type,
             title = EXCLUDED.title,
             notes = EXCLUDED.notes,
             updated_at = NOW()
           RETURNING *`,
          [req.companyId, item.override_date, item.day_type, item.title, item.notes, req.user.id],
        );
        saved.push(resRow.rows[0]);

        // If declared as a Week Off, remove any auto-marked absent records with no punch on that date
        if (item.day_type === 'week_off') {
          await query(
            `DELETE FROM attendance_records
             WHERE company_id = $1::int
               AND work_date = $2::date
               AND status = 'absent'
               AND punch_in_time IS NULL`,
            [req.companyId, item.override_date],
          );
        }
      }

      res.status(201).json({
        message: `${saved.length} week-off/working override(s) saved.`,
        overrides: saved,
      });
    } catch (error) {
      console.error('POST /holidays/weekoff-overrides failed:', error);
      res.status(500).json({ message: error.message });
    }
  },
);

router.delete(
  '/weekoff-overrides/:id',
  authenticate,
  authorize('company_admin', 'super_admin'),
  tenantIsolation,
  requireCompanyContext,
  async (req, res) => {
    try {
      const result = await query(
        `DELETE FROM company_weekoff_overrides
         WHERE id = $1::int AND company_id = $2::int
         RETURNING id`,
        [req.params.id, req.companyId],
      );
      if (result.rows.length === 0) {
        return res.status(404).json({ message: 'Override not found' });
      }
      res.json({ message: 'Override deleted' });
    } catch (error) {
      console.error('DELETE /holidays/weekoff-overrides failed:', error);
      res.status(500).json({ message: error.message });
    }
  },
);

// Update holiday (keep parameterized /:id routes AFTER named weekoff routes)
router.put('/:id', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, async (req, res) => {
  const { name, holiday_date, description } = req.body;
  try {
    const result = await query(
      `UPDATE holidays SET name = $1, holiday_date = $2, description = $3, updated_at = NOW()
       WHERE id = $4 AND ($5::int IS NULL OR company_id = $5) RETURNING *`,
      [name, holiday_date, description, req.params.id, req.companyId]
    );
    if (result.rows.length === 0) return res.status(404).json({ message: 'Holiday not found' });
    res.json(result.rows[0]);
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ message: `Another holiday already exists on ${String(holiday_date).split('T')[0]}.` });
    }
    res.status(500).json({ message: error.message });
  }
});

// Delete holiday
router.delete('/:id', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, async (req, res) => {
  try {
    const result = await query(
      'DELETE FROM holidays WHERE id = $1 AND ($2::int IS NULL OR company_id = $2) RETURNING id',
      [req.params.id, req.companyId]
    );
    if (result.rows.length === 0) return res.status(404).json({ message: 'Holiday not found' });
    res.json({ message: 'Holiday deleted' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

export default router;
