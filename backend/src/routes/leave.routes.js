import express from 'express';
import { query } from '../db.js';
import { authenticate, authorize, ROLE_GROUPS, requireCompanyContext, tenantIsolation } from '../middleware/auth.middleware.js';
import { logAudit } from '../utils/audit.js';
import { sendEmail } from '../utils/email.js';
import { STANDARD_LEAVE_TYPES, resolveCompanyLeaveCharge } from '../services/leavePolicyService.js';

const router = express.Router();

const normalizeRecipients = (raw) =>
  String(raw || '')
    .split(/[,\n;]+/)
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);

const getCompanyAdminEmails = async (companyId) => {
  const recipients = new Set();

  const companyResult = await query(
    `SELECT email, notification_emails
     FROM companies
     WHERE id = $1::int
     LIMIT 1`,
    [companyId],
  );
  const companyRow = companyResult.rows[0] || {};

  normalizeRecipients(companyRow.email).forEach((email) => recipients.add(email));
  normalizeRecipients(companyRow.notification_emails).forEach((email) => recipients.add(email));

  const adminResult = await query(
    `SELECT u.email
     FROM users u
     WHERE u.company_id = $1
       AND u.role IN ('company_admin', 'super_admin')
       AND u.is_active = true`,
    [companyId],
  );
  adminResult.rows.forEach((row) => {
    normalizeRecipients(row.email).forEach((email) => recipients.add(email));
  });

  return Array.from(recipients).join(',');
};

const applyApprovedLeaveEffects = async ({ leave, companyId }) => {
  const currentYear = new Date().getFullYear();
  const chargedDays = Number(leave.charged_days ?? leave.total_days ?? 0);
  await query(
    `UPDATE leave_balances
     SET used_days = used_days + $1, remaining_days = GREATEST(0, remaining_days - $1), updated_at = NOW()
     WHERE employee_id = $2 AND leave_type_id = $3 AND year = $4`,
    [chargedDays, leave.employee_id, leave.leave_type_id, currentYear],
  );

  const startDate = new Date(leave.start_date);
  const endDate = new Date(leave.end_date);

  for (let d = new Date(startDate); d <= endDate; d.setDate(d.getDate() + 1)) {
    await query(
      `INSERT INTO attendance_records (employee_id, company_id, work_date, status)
       VALUES ($1, $2, $3, 'on_leave')
       ON CONFLICT (employee_id, work_date) DO UPDATE SET status = 'on_leave'`,
      [leave.employee_id, companyId, d.toISOString().split('T')[0]],
    );
  }
};

const getLeaveDays = (startDate, endDate) =>
  Math.ceil((new Date(endDate) - new Date(startDate)) / (1000 * 60 * 60 * 24)) + 1;

const syncLeaveTypeBalancesForEmployees = async ({ companyId, leaveTypeId, daysPerYear }) => {
  const currentYear = new Date().getFullYear();
  const employeesResult = await query(
    `SELECT id
     FROM employees
     WHERE company_id = $1
       AND status = 'active'`,
    [companyId],
  );

  for (const employee of employeesResult.rows) {
    await query(
      `INSERT INTO leave_balances (employee_id, leave_type_id, year, total_days, remaining_days, used_days)
       VALUES ($1, $2, $3, $4, $4, 0)
       ON CONFLICT (employee_id, leave_type_id, year)
       DO UPDATE SET
         total_days = EXCLUDED.total_days,
         remaining_days = GREATEST(0, EXCLUDED.total_days - leave_balances.used_days),
         updated_at = NOW()`,
      [employee.id, leaveTypeId, currentYear, Number(daysPerYear || 0)],
    );
  }
};

// Get leave types
router.get('/types', authenticate, tenantIsolation, async (req, res) => {
  try {
    const result = await query(
      'SELECT * FROM leave_types WHERE ($1::int IS NULL OR company_id = $1) AND is_active = true ORDER BY name',
      [req.companyId]
    );
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Create leave type
router.post('/types', authenticate, authorize(...ROLE_GROUPS.HR_POLICY_EDITORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const {
    name, code, days_per_year = 0, carry_forward = false, max_carry_forward_days = 0,
    is_paid = true, requires_document = false,
    accrual_frequency = 'yearly', max_accumulation = null,
    encashment_enabled = false, allow_advance_leave = false,
    allow_backdated_leave = true, sandwich_policy_enabled = false,
    requires_approval = true,
  } = req.body;

  try {
    const result = await query(
      `INSERT INTO leave_types (
         company_id, name, code, days_per_year, carry_forward, max_carry_forward_days,
         is_paid, requires_document, accrual_frequency, max_accumulation,
         encashment_enabled, allow_advance_leave, allow_backdated_leave,
         sandwich_policy_enabled, requires_approval
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       RETURNING *`,
      [
        req.companyId, name, code, Number(days_per_year || 0), Boolean(carry_forward), Number(max_carry_forward_days || 0),
        Boolean(is_paid), Boolean(requires_document), accrual_frequency || 'yearly',
        max_accumulation === '' || max_accumulation === null ? null : Number(max_accumulation),
        Boolean(encashment_enabled), Boolean(allow_advance_leave), allow_backdated_leave !== false,
        Boolean(sandwich_policy_enabled), requires_approval !== false,
      ]
    );

    const leaveType = result.rows[0];
    await syncLeaveTypeBalancesForEmployees({
      companyId: req.companyId,
      leaveTypeId: leaveType.id,
      daysPerYear: leaveType.days_per_year,
    });

    res.status(201).json(leaveType);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Seed standard leave types (CL, SL, EL, Maternity, Paternity, Bereavement, Marriage, Comp Off, LWP)
router.post('/types/seed-standard', authenticate, authorize(...ROLE_GROUPS.HR_POLICY_EDITORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const created = [];
    for (const st of STANDARD_LEAVE_TYPES) {
      const existing = await query(
        'SELECT id FROM leave_types WHERE company_id = $1 AND UPPER(code) = UPPER($2) AND is_active = true LIMIT 1',
        [req.companyId, st.code],
      );
      if (existing.rows.length > 0) continue;

      const ins = await query(
        `INSERT INTO leave_types (
           company_id, name, code, days_per_year, carry_forward, max_carry_forward_days,
           is_paid, requires_document, accrual_frequency, max_accumulation, encashment_enabled, sandwich_policy_enabled
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [
          req.companyId, st.name, st.code, st.days_per_year, Boolean(st.carry_forward),
          st.max_carry_forward_days || 0, st.is_paid, Boolean(st.requires_document),
          st.accrual_frequency || 'yearly', st.max_accumulation || null,
          Boolean(st.encashment_enabled), Boolean(st.sandwich_policy_enabled),
        ],
      );
      created.push(ins.rows[0]);
      await syncLeaveTypeBalancesForEmployees({
        companyId: req.companyId,
        leaveTypeId: ins.rows[0].id,
        daysPerYear: ins.rows[0].days_per_year,
      });
    }
    res.status(201).json({ message: `Seeded ${created.length} standard leave type(s).`, created });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Update leave type
router.put('/types/:id', authenticate, authorize(...ROLE_GROUPS.HR_POLICY_EDITORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const {
    name, code, days_per_year = 0, carry_forward = false, max_carry_forward_days = 0, is_paid = true, requires_document = false,
    accrual_frequency = 'yearly', max_accumulation = null,
    encashment_enabled = false, allow_advance_leave = false,
    allow_backdated_leave = true, sandwich_policy_enabled = false,
    requires_approval = true,
  } = req.body;

  try {
    const result = await query(
      `UPDATE leave_types
       SET name = $1,
           code = $2,
           days_per_year = $3,
           carry_forward = $4,
           max_carry_forward_days = $5,
           is_paid = $6,
           requires_document = $7,
           accrual_frequency = $8,
           max_accumulation = $9,
           encashment_enabled = $10,
           allow_advance_leave = $11,
           allow_backdated_leave = $12,
           sandwich_policy_enabled = $13,
           requires_approval = $14,
           updated_at = NOW()
       WHERE id = $15
         AND company_id = $16
         AND is_active = true
       RETURNING *`,
      [
        name, code, Number(days_per_year || 0), Boolean(carry_forward), Number(max_carry_forward_days || 0),
        Boolean(is_paid), Boolean(requires_document), accrual_frequency || 'yearly',
        max_accumulation === '' || max_accumulation === null ? null : Number(max_accumulation),
        Boolean(encashment_enabled), Boolean(allow_advance_leave), allow_backdated_leave !== false,
        Boolean(sandwich_policy_enabled), requires_approval !== false,
        req.params.id, req.companyId,
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Leave policy not found' });
    }

    const leaveType = result.rows[0];
    await syncLeaveTypeBalancesForEmployees({
      companyId: req.companyId,
      leaveTypeId: leaveType.id,
      daysPerYear: leaveType.days_per_year,
    });

    return res.json(leaveType);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

// Delete (deactivate) leave type
router.delete('/types/:id', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const result = await query(
      `UPDATE leave_types
       SET is_active = false, updated_at = NOW()
       WHERE id = $1
         AND company_id = $2
         AND is_active = true
       RETURNING id`,
      [req.params.id, req.companyId],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Leave policy not found' });
    }

    return res.json({ message: 'Leave policy deleted successfully' });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});
// ─────────────────────────────────────────────────────────────────────────────
// GET LEAVE SUMMARY
// ─────────────────────────────────────────────────────────────────────────────
router.get('/summary', authenticate, tenantIsolation, async (req, res) => {
  try {
    let employeeId = req.query.employee_id;
    if (req.user.role === 'employee') {
      const empRes = await query('SELECT id FROM employees WHERE user_id = $1', [req.user.id]);
      employeeId = empRes.rows[0]?.id || null;
    }

    const params = [req.companyId || null];
    let employeeFilter = '';
    if (employeeId) {
      params.push(employeeId);
      employeeFilter = ` AND lr.employee_id = $${params.length}`;
    }

    const result = await query(`
      SELECT
        COUNT(*)::int AS total_requests,
        COUNT(*) FILTER (WHERE lr.status = 'pending')::int AS pending_count,
        COUNT(*) FILTER (WHERE lr.status = 'approved')::int AS approved_count,
        COUNT(*) FILTER (WHERE lr.status = 'rejected')::int AS rejected_count,
        COUNT(*) FILTER (WHERE lr.status = 'cancelled')::int AS cancelled_count
      FROM leave_requests lr
      WHERE ($1::int IS NULL OR lr.company_id = $1)
        ${employeeFilter}
    `, params);

    res.json(result.rows[0] || {
      total_requests: 0,
      pending_count: 0,
      approved_count: 0,
      rejected_count: 0,
      cancelled_count: 0,
    });
  } catch (error) {
    console.error('Error fetching leave summary:', error);
    res.status(500).json({ message: error.message });
  }
});

// Get leave requests
router.get('/requests', authenticate, tenantIsolation, async (req, res) => {
  const { status, employee_id } = req.query;

  try {
    let queryText = `
      SELECT lr.*, e.first_name, e.last_name, e.employee_code, lt.name as leave_type_name,
             u.email as approver_email
      FROM leave_requests lr
      JOIN employees e ON lr.employee_id = e.id
      JOIN leave_types lt ON lr.leave_type_id = lt.id
      LEFT JOIN users u ON lr.approved_by = u.id
      WHERE ($1::int IS NULL OR lr.company_id = $1)
    `;
    const params = [req.companyId || null];

    if (req.user.role === 'employee') {
      const empResult = await query('SELECT id FROM employees WHERE user_id = $1', [req.user.id]);
      queryText += ` AND lr.employee_id = $2`;
      params.push(empResult.rows[0].id);
    } else if (employee_id) {
      queryText += ` AND lr.employee_id = $${params.length + 1}`;
      params.push(employee_id);
    }

    if (status) {
      queryText += ` AND lr.status = $${params.length + 1}`;
      params.push(status);
    }

    queryText += ' ORDER BY lr.created_at DESC';

    const result = await query(queryText, params);
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Preview leave charge & sandwich days before submitting
router.post('/requests/preview', authenticate, tenantIsolation, async (req, res) => {
  const { leave_type_id, start_date, end_date, employee_id } = req.body;
  try {
    if (!start_date || !end_date || !leave_type_id) {
      return res.status(400).json({ message: 'leave_type_id, start_date, and end_date are required' });
    }
    let targetEmpId = employee_id;
    if (!targetEmpId || req.user.role === 'employee') {
      const empResult = await query('SELECT id FROM employees WHERE user_id = $1', [req.user.id]);
      targetEmpId = empResult.rows[0]?.id;
    }
    const ltRes = await query('SELECT * FROM leave_types WHERE id = $1 AND company_id = $2', [leave_type_id, req.companyId]);
    if (!ltRes.rows.length) return res.status(404).json({ message: 'Leave type not found' });

    const charge = await resolveCompanyLeaveCharge({
      companyId: req.companyId,
      employeeId: targetEmpId,
      leaveType: ltRes.rows[0],
      startDate: start_date,
      endDate: end_date,
    });
    res.json({ ...charge, is_paid: ltRes.rows[0].is_paid, sandwich_enabled: Boolean(charge.sandwichDays > 0 || ltRes.rows[0].sandwich_policy_enabled) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Apply for leave
router.post('/requests', authenticate, tenantIsolation, async (req, res) => {
  const { leave_type_id, start_date, end_date, reason, document_url } = req.body;

  try {
    const empResult = await query('SELECT id FROM employees WHERE user_id = $1', [req.user.id]);
    if (empResult.rows.length === 0) {
      return res.status(404).json({ message: 'Employee profile not found' });
    }
    const employeeId = empResult.rows[0].id;

    const ltRes = await query('SELECT * FROM leave_types WHERE id = $1 AND company_id = $2 AND is_active = true', [leave_type_id, req.companyId]);
    if (ltRes.rows.length === 0) {
      return res.status(404).json({ message: 'Leave type not found' });
    }
    const leaveType = ltRes.rows[0];

    const todayStr = new Date().toISOString().slice(0, 10);
    if (!leaveType.allow_backdated_leave && start_date < todayStr) {
      return res.status(400).json({ message: `${leaveType.name} does not allow backdated leave applications.` });
    }

    // Calculate leave charge including configurable sandwich rule
    const charge = await resolveCompanyLeaveCharge({
      companyId: req.companyId,
      employeeId,
      leaveType,
      startDate: start_date,
      endDate: end_date,
    });
    const totalDays = charge.chargedDays > 0 ? charge.chargedDays : getLeaveDays(start_date, end_date);

    // Check leave balance for PAID leave (LWP / unpaid leave or advance-allowed skips balance block)
    if (leaveType.is_paid && !leaveType.allow_advance_leave) {
      const currentYear = new Date().getFullYear();
      const balanceResult = await query(
        'SELECT remaining_days FROM leave_balances WHERE employee_id = $1 AND leave_type_id = $2 AND year = $3',
        [employeeId, leave_type_id, currentYear]
      );

      if (balanceResult.rows.length === 0 || Number(balanceResult.rows[0].remaining_days) < totalDays) {
        return res.status(400).json({ message: 'Insufficient leave balance' });
      }
    }

    const result = await query(
      `INSERT INTO leave_requests (
        employee_id, company_id, leave_type_id, start_date, end_date, total_days, sandwich_days, charged_days, reason, document_url, status
       ) VALUES ($1::int, $2::int, $3::int, $4::date, $5::date, $6::decimal, $7::decimal, $8::decimal, $9::text, $10::text, 'pending')
       RETURNING *`,
      [employeeId, req.companyId, leave_type_id, start_date, end_date, totalDays, charge.sandwichDays, totalDays, reason, document_url || null]
    );

    await logAudit({
      companyId: req.companyId,
      userId: req.user.id,
      action: 'APPLY_LEAVE',
      entityType: 'leave_request',
      entityId: result.rows[0].id,
      newValues: result.rows[0],
      ipAddress: req.ip,
    });

    // Send notification emails: to employee and company admin(s)
    try {
      const employeeResult = await query(
        `SELECT u.email, e.first_name, e.last_name
         FROM employees e
         JOIN users u ON e.user_id = u.id
         WHERE e.id = $1 AND e.company_id = $2`,
        [employeeId, req.companyId]
      );
      const employee = employeeResult.rows[0];

      const adminEmails = await getCompanyAdminEmails(req.companyId);

      const subject = `Leave Request Submitted: ${result.rows[0].total_days} day(s)`;
      const body = `Hi ${employee.first_name},\n\nYour leave request from ${start_date} to ${end_date} has been submitted and is pending approval.\n\nReason: ${reason || 'No reason provided'}\n\nThanks,\nAttendify`; 

      const emailJobs = [
        sendEmail({
          to: employee.email,
          subject,
          text: body,
          companyId: req.companyId,
        }),
      ];

      if (adminEmails) {
        emailJobs.push(
          sendEmail({
            to: adminEmails,
            subject: `Leave request pending approval: ${employee.first_name} ${employee.last_name}`,
            text: `A leave request has been submitted by ${employee.first_name} ${employee.last_name} (${employee.email}).\n\nFrom: ${start_date}\nTo: ${end_date}\nTotal Days: ${result.rows[0].total_days}\nReason: ${reason || 'No reason provided'}`,
            companyId: req.companyId,
          }),
        );
      }

      const emailResults = await Promise.allSettled(emailJobs);
      const failed = emailResults.find((item) => item.status === 'rejected');
      if (failed) {
        console.error('One or more leave apply emails failed', failed.reason);
      }
    } catch (emailError) {
      console.error('Leave application email send failed', emailError);
    }

    res.status(201).json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Apply leave on behalf of employee
router.post('/requests/admin', authenticate, authorize(...ROLE_GROUPS.HR_POLICY_EDITORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const { employee_id, leave_type_id, start_date, end_date, reason, document_url, status = 'pending' } = req.body;

  try {
    const ltRes = await query('SELECT * FROM leave_types WHERE id = $1 AND company_id = $2', [leave_type_id, req.companyId]);
    if (ltRes.rows.length === 0) return res.status(404).json({ message: 'Leave type not found' });
    const leaveType = ltRes.rows[0];

    const charge = await resolveCompanyLeaveCharge({
      companyId: req.companyId,
      employeeId: employee_id,
      leaveType,
      startDate: start_date,
      endDate: end_date,
    });
    const totalDays = charge.chargedDays > 0 ? charge.chargedDays : getLeaveDays(start_date, end_date);

    if (leaveType.is_paid && !leaveType.allow_advance_leave) {
      const currentYear = new Date().getFullYear();
      const balanceResult = await query(
        'SELECT remaining_days FROM leave_balances WHERE employee_id = $1 AND leave_type_id = $2 AND year = $3',
        [employee_id, leave_type_id, currentYear],
      );

      if (balanceResult.rows.length === 0 || Number(balanceResult.rows[0].remaining_days) < totalDays) {
        return res.status(400).json({ message: 'Insufficient leave balance' });
      }
    }

    const result = await query(
      `INSERT INTO leave_requests (
        employee_id, company_id, leave_type_id, start_date, end_date, total_days, sandwich_days, charged_days, reason, document_url, status, approved_by, approved_at
       ) VALUES ($1::int, $2::int, $3::int, $4::date, $5::date, $6::decimal, $7::decimal, $8::decimal, $9::text, $10::text, $11::text, $12::int, $13::timestamptz)
       RETURNING *`,
      [
        employee_id,
        req.companyId,
        leave_type_id,
        start_date,
        end_date,
        totalDays,
        charge.sandwichDays,
        totalDays,
        reason,
        document_url || null,
        status,
        status === 'approved' ? req.user.id : null,
        status === 'approved' ? new Date() : null,
      ],
    );

    if (status === 'approved') {
      await applyApprovedLeaveEffects({ leave: result.rows[0], companyId: req.companyId });
    }

    return res.status(201).json(result.rows[0]);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

// Approve/Reject leave
router.put('/requests/:id', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, async (req, res) => {
  const { id } = req.params;
  const { status, rejection_reason } = req.body;

  try {
    const leaveResult = await query(
      'SELECT * FROM leave_requests WHERE id = $1 AND ($2::int IS NULL OR company_id = $2)',
      [id, req.companyId]
    );

    if (leaveResult.rows.length === 0) {
      return res.status(404).json({ message: 'Leave request not found' });
    }

    const leave = leaveResult.rows[0];

    if (leave.status !== 'pending') {
      return res.status(400).json({ message: 'Leave request already processed' });
    }

    const result = await query(
      `UPDATE leave_requests 
       SET status = $1, approved_by = $2, approved_at = NOW(), rejection_reason = $3, updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [status, req.user.id, rejection_reason, id]
    );

    // Update leave balance if approved
    if (status === 'approved') {
      await applyApprovedLeaveEffects({ leave, companyId: req.companyId });
    }

    await logAudit({
      companyId: req.companyId,
      userId: req.user.id,
      action: status === 'approved' ? 'APPROVE_LEAVE' : 'REJECT_LEAVE',
      entityType: 'leave_request',
      entityId: id,
      newValues: result.rows[0],
      ipAddress: req.ip,
    });

    try {
      const employeeResult = await query(
        `SELECT u.email, e.first_name, e.last_name
         FROM employees e
         JOIN users u ON e.user_id = u.id
         WHERE e.id = $1 AND e.company_id = $2`,
        [leave.employee_id, req.companyId]
      );
      if (employeeResult.rows.length) {
        const employee = employeeResult.rows[0];
        const formatDate = (v) => (v ? new Date(v).toISOString().split('T')[0] : 'N/A');
        const subject = status === 'approved' ? 'Leave Request Approved' : 'Leave Request Rejected';
        const text = `Hi ${employee.first_name},\n\nYour leave request from ${formatDate(leave.start_date)} to ${formatDate(leave.end_date)} has been ${status}.${
          status === 'rejected' ? ` Reason: ${rejection_reason || 'Not specified'}` : ''
        }\n\nRegards,\nAttendify`;

        await sendEmail({
          to: employee.email,
          subject,
          text,
          companyId: req.companyId,
        });
      }
    } catch (emailError) {
      console.error('Leave approval/rejection email failed', emailError);
    }

    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Cancel leave request (employee only, pending requests)
router.put('/requests/:id/cancel', authenticate, authorize('employee'), tenantIsolation, async (req, res) => {
  try {
    const empResult = await query('SELECT id, first_name, last_name FROM employees WHERE user_id = $1', [req.user.id]);
    if (empResult.rows.length === 0) {
      return res.status(404).json({ message: 'Employee profile not found' });
    }
    const employee = empResult.rows[0];

    const leaveResult = await query(
      `SELECT lr.*, lt.name AS leave_type_name
       FROM leave_requests lr
       JOIN leave_types lt ON lt.id = lr.leave_type_id
       WHERE lr.id = $1
         AND lr.employee_id = $2
         AND ($3::int IS NULL OR lr.company_id = $3)`,
      [req.params.id, employee.id, req.companyId],
    );

    if (leaveResult.rows.length === 0) {
      return res.status(404).json({ message: 'Leave request not found' });
    }

    const leave = leaveResult.rows[0];
    if (leave.status !== 'pending') {
      return res.status(400).json({ message: 'Only pending leave requests can be cancelled' });
    }

    const result = await query(
      `UPDATE leave_requests
       SET status = 'cancelled',
           rejection_reason = 'Cancelled by employee',
           approved_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [req.params.id],
    );

    await logAudit({
      companyId: req.companyId,
      userId: req.user.id,
      action: 'CANCEL_LEAVE',
      entityType: 'leave_request',
      entityId: Number(req.params.id),
      newValues: result.rows[0],
      ipAddress: req.ip,
    });

    try {
      const userResult = await query('SELECT email FROM users WHERE id = $1', [req.user.id]);
      const adminEmails = await getCompanyAdminEmails(req.companyId);
      if (adminEmails) {
        await sendEmail({
          to: adminEmails,
          subject: `Leave request cancelled: ${employee.first_name} ${employee.last_name}`,
          text: `${employee.first_name} ${employee.last_name} (${userResult.rows[0]?.email || 'N/A'}) cancelled a leave request.\n\nLeave Type: ${leave.leave_type_name}\nFrom: ${new Date(leave.start_date).toISOString().split('T')[0]}\nTo: ${new Date(leave.end_date).toISOString().split('T')[0]}\nTotal Days: ${leave.total_days}\nReason: ${leave.reason || 'No reason provided'}`,
          companyId: req.companyId,
        });
      }
    } catch (emailError) {
      console.error('Leave cancellation email send failed', emailError);
    }

    return res.json(result.rows[0]);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

// Get leave balance
router.get('/balance', authenticate, tenantIsolation, async (req, res) => {
  try {
    const empResult = await query('SELECT id FROM employees WHERE user_id = $1', [req.user.id]);
    if (empResult.rows.length === 0) {
      return res.status(404).json({ message: 'Employee profile not found' });
    }

    const currentYear = new Date().getFullYear();
    const result = await query(
      `SELECT lb.*, lt.name as leave_type_name, lt.code
       FROM leave_balances lb
       JOIN leave_types lt ON lb.leave_type_id = lt.id
       WHERE lb.employee_id = $1 AND lb.year = $2`,
      [empResult.rows[0].id, currentYear]
    );

    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Get employee leave balance (for admin)
router.get('/balance/:employeeId', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, async (req, res) => {
  try {
    const currentYear = new Date().getFullYear();
    const result = await query(
      `SELECT lb.*, lt.name as leave_type_name, lt.code
       FROM leave_balances lb
       JOIN leave_types lt ON lb.leave_type_id = lt.id
       WHERE lb.employee_id = $1 AND lb.year = $2`,
      [req.params.employeeId, currentYear]
    );

    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Assign or Update leave balance (for admin)
router.post('/balance', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, async (req, res) => {
  const { employee_id, leave_type_id, days_to_add } = req.body;
  const currentYear = new Date().getFullYear();

  try {
    // We update by adding days_to_add to existing total_days and remaining_days
    const result = await query(
      `INSERT INTO leave_balances (employee_id, leave_type_id, year, total_days, remaining_days, used_days)
       VALUES ($1, $2, $3, $4, $4, 0)
       ON CONFLICT (employee_id, leave_type_id, year)
       DO UPDATE SET 
         total_days = leave_balances.total_days + EXCLUDED.total_days,
         remaining_days = leave_balances.remaining_days + EXCLUDED.remaining_days,
         updated_at = NOW()
       RETURNING *`,
      [employee_id, leave_type_id, currentYear, days_to_add]
    );

    res.status(200).json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Delete leave request (admin only)
router.delete('/requests/:id', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, async (req, res) => {
  try {
    const result = await query(
      'DELETE FROM leave_requests WHERE id = $1 AND ($2::int IS NULL OR company_id = $2) RETURNING id',
      [req.params.id, req.companyId]
    );
    if (result.rows.length === 0) return res.status(404).json({ message: 'Leave request not found' });
    res.json({ message: 'Leave request deleted' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

export default router;




