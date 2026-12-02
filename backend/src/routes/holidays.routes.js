import express from 'express';
import { query } from '../db.js';
import { authenticate, authorize, requireCompanyContext, tenantIsolation } from '../middleware/auth.middleware.js';
import { sendEmail } from '../utils/email.js';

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
    const holidaysInput = Array.isArray(req.body)
      ? req.body
      : Array.isArray(req.body?.holidays)
        ? req.body.holidays
        : [req.body];

    const validHolidays = holidaysInput
      .filter((h) => h && h.name && String(h.name).trim() && h.holiday_date)
      .map((h) => ({
        name: String(h.name).trim(),
        holiday_date: String(h.holiday_date).trim(),
        description: h.description ? String(h.description).trim() : '',
      }));

    if (validHolidays.length === 0) {
      return res.status(400).json({ message: 'At least one valid holiday with name and date is required.' });
    }

    const inserted = [];
    for (const h of validHolidays) {
      const result = await query(
        `INSERT INTO holidays (company_id, name, holiday_date, description)
         VALUES ($1, $2, $3, $4) RETURNING *`,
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
          const subject = `Holiday Added: ${holiday.name} on ${new Date(holiday.holiday_date).toISOString().split('T')[0]}`;
          const text = `Hello,\n\nA new holiday has been added: ${holiday.name} (${new Date(holiday.holiday_date).toISOString().split('T')[0]}).\n${holiday.description || ''}\n\nEnjoy your day off!\nAttendify`;
          await Promise.allSettled(emails.map((email) => sendEmail({ to: email, subject, text })));
        } else {
          const subject = `Multiple Holidays Added (${inserted.length} Days)`;
          const holidayList = inserted.map((h) => `• ${h.name}: ${new Date(h.holiday_date).toISOString().split('T')[0]}${h.description ? ` (${h.description})` : ''}`).join('\n');
          const text = `Hello,\n\nThe following holidays have been added to the calendar:\n\n${holidayList}\n\nAttendify HRMS`;
          await Promise.allSettled(emails.map((email) => sendEmail({ to: email, subject, text })));
        }
      }
    } catch (emailError) {
      console.error('Holiday notification email failed', emailError);
    }

    if (Array.isArray(req.body) || Array.isArray(req.body?.holidays)) {
      return res.status(201).json({
        message: `${inserted.length} holiday(s) added successfully`,
        count: inserted.length,
        holidays: inserted,
      });
    }

    return res.status(201).json(inserted[0]);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

// Update holiday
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
