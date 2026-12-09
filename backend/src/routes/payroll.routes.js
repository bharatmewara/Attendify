/**
 * Payroll Routes — Attendify Enterprise HRMS
 *
 * Full REST API for enterprise payroll:
 *   - Payroll Settings
 *   - Salary Components
 *   - Salary Structure Templates
 *   - Employee Salary Assignment
 *   - Payroll Cycles (create, run, approve, mark-paid)
 *   - Payroll Run Items
 *   - Payslips
 *   - Audit Log
 *   - Backward-compatible legacy endpoints
 */

import express from 'express';
import { pool, query } from '../db.js';
import {
  authenticate,
  authorize,
  ROLE_GROUPS,
  requireCompanyContext,
  tenantIsolation,
} from '../middleware/auth.middleware.js';
import { autoMarkAbsent } from '../utils/attendanceHelper.js';
import { sendEmail } from '../utils/email.js';
import {
  runPayrollCycle,
  calculateEmployeePayroll,
  getTemplateComponents,
  resolveTemplateComponentsForGross,
} from '../services/payrollEngine.js';
import { validateFormula } from '../services/formulaParser.js';
import { writePayrollAudit, getRequestMeta } from '../utils/payrollAudit.js';
import { evaluateSingleDeductionPolicy } from '../services/deductionEngine.js';
import { STATE_PT_SLABS, validateStatutoryConfig, roundMoney } from '../services/statutoryService.js';

const router = express.Router();

const deductionCategories = ['attendance', 'leave', 'statutory', 'loan', 'advance', 'other'];
const deductionTypes = [
  'fixed', 'percentage_basic', 'percentage_gross', 'percentage_eligible',
  'per_day', 'per_hour', 'half_day', 'full_day', 'per_occurrence', 'emi', 'formula',
];
const validateDeductionPolicy = (body) => {
  if (!String(body.name || '').trim()) return 'Policy name is required.';
  if (!deductionCategories.includes(body.category)) return 'Invalid deduction category.';
  if (!deductionTypes.includes(body.calculation_type)) return 'Invalid calculation type.';
  if (body.calculation_type === 'formula') {
    const check = validateFormula(body.formula_expression || '');
    if (!check.valid) return `Invalid formula: ${check.error}`;
  } else if (!Number.isFinite(Number(body.calculation_value)) || Number(body.calculation_value) < 0) {
    return 'Calculation value must be a non-negative number.';
  }
  if (!body.effective_from || (body.effective_to && body.effective_to < body.effective_from)) return 'Effective dates are invalid.';
  return null;
};

// Central deduction policy catalogue. Changes are audited and disabling a rule
// does not alter existing payroll snapshots.
router.get('/deduction-policies', authenticate, authorize(...ROLE_GROUPS.PAYROLL_VIEWERS), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const rows = await query(`SELECT * FROM deduction_policies WHERE company_id = $1 ORDER BY priority, name`, [req.companyId]);
    res.json(rows.rows);
  } catch (err) { res.status(500).json({ message: err.message }); }
});

router.post('/deduction-policies/preview', authenticate, authorize(...ROLE_GROUPS.ALL_POLICY_EDITORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const error = validateDeductionPolicy(req.body);
  if (error) return res.status(400).json({ message: error });
  const p = req.body;
  try {
    const emps = await query(
      `SELECT e.id, e.first_name, e.last_name, e.employee_code, e.department_id, e.designation_id, e.employment_type,
              esa.gross_salary, esa.ctc, d.name AS department_name
       FROM employees e
       LEFT JOIN departments d ON e.department_id = d.id
       LEFT JOIN LATERAL (
         SELECT gross_salary, ctc FROM employee_salary_assignments
         WHERE employee_id = e.id AND salary_status = 'active'
         ORDER BY effective_from DESC LIMIT 1
       ) esa ON true
       WHERE e.company_id = $1 AND e.status = 'active' AND e.deleted_at IS NULL
       ORDER BY e.first_name`,
      [req.companyId],
    );

    const previewPolicy = { ...p, id: p.id || 0, is_active: true };
    const affected = [];
    let totalMonthlyImpact = 0;

    for (const emp of emps.rows) {
      const gross = Number(emp.gross_salary || emp.ctc || 0);
      const basic = roundMoney(gross * 0.5);
      const resEval = evaluateSingleDeductionPolicy({
        policy: previewPolicy,
        employee: emp,
        salaryContext: { basicSalary: basic, grossSalary: gross, eligibleSalary: gross },
        reconciled: { presentDays: 22, confirmedAbsentDays: 1, halfDays: 1, unpaidLeaveDays: 1, lateOccurrences: 2, totalLateMinutes: 30, totalEarlyLeaveMinutes: 0 },
        dailyRate: roundMoney(gross / 26),
      });
      if (resEval && resEval.calculated_amount > 0) {
        totalMonthlyImpact = roundMoney(totalMonthlyImpact + resEval.calculated_amount);
        affected.push({
          employee_id: emp.id,
          employee_name: `${emp.first_name} ${emp.last_name}`,
          employee_code: emp.employee_code,
          department_name: emp.department_name || 'General',
          gross_salary: gross,
          calculated_amount: resEval.calculated_amount,
          formula_text: resEval.formula_text,
        });
      }
    }

    res.json({
      affected_count: affected.length,
      total_monthly_impact: totalMonthlyImpact,
      affected_employees: affected,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/deduction-policies', authenticate, authorize(...ROLE_GROUPS.ALL_POLICY_EDITORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const error = validateDeductionPolicy(req.body);
  if (error) return res.status(400).json({ message: error });
  const p = req.body;
  try {
    const result = await query(
      `INSERT INTO deduction_policies (
         company_id, name, description, category, calculation_type, calculation_value,
         effective_from, effective_to, max_monthly_amount, frequency, automatic, approval_required,
         employee_ids, department_ids, designation_ids, employee_group, formula_expression,
         eligible_component_codes, rule_config, priority, is_active, created_by
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING *`,
      [
        req.companyId, p.name.trim(), p.description || null, p.category, p.calculation_type,
        Number(p.calculation_value || 0), p.effective_from, p.effective_to || null,
        p.max_monthly_amount === '' || p.max_monthly_amount == null ? null : Number(p.max_monthly_amount),
        p.frequency || 'monthly', p.automatic !== false, p.approval_required === true,
        p.employee_ids || [], p.department_ids || [], p.designation_ids || [],
        p.employee_group || null, p.formula_expression || null, p.eligible_component_codes || [],
        JSON.stringify(p.rule_config || {}), p.priority ?? 100, p.is_active !== false, req.user.id,
      ],
    );
    const policy = result.rows[0];
    await query(`INSERT INTO deduction_policy_audit(policy_id,company_id,actor_id,action,after_values) VALUES($1,$2,$3,'created',$4)`, [policy.id, req.companyId, req.user.id, JSON.stringify(policy)]);
    res.status(201).json(policy);
  } catch (err) { res.status(500).json({ message: err.message }); }
});

router.put('/deduction-policies/:id', authenticate, authorize(...ROLE_GROUPS.ALL_POLICY_EDITORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const oldResult = await query(`SELECT * FROM deduction_policies WHERE id=$1 AND company_id=$2`, [req.params.id, req.companyId]);
    if (!oldResult.rows.length) return res.status(404).json({ message: 'Deduction policy not found.' });
    const old = oldResult.rows[0];
    const next = { ...old, ...req.body };
    const error = validateDeductionPolicy(next);
    if (error) return res.status(400).json({ message: error });
    const result = await query(
      `UPDATE deduction_policies SET
         name=$1, description=$2, category=$3, calculation_type=$4, calculation_value=$5,
         effective_from=$6, effective_to=$7, max_monthly_amount=$8, frequency=$9,
         automatic=$10, approval_required=$11, employee_ids=$12, department_ids=$13,
         designation_ids=$14, employee_group=$15, formula_expression=$16, eligible_component_codes=$17,
         rule_config=$18, priority=$19, is_active=$20, updated_at=now()
       WHERE id=$21 AND company_id=$22 RETURNING *`,
      [
        next.name, next.description || null, next.category, next.calculation_type, Number(next.calculation_value || 0),
        next.effective_from, next.effective_to || null,
        next.max_monthly_amount === '' || next.max_monthly_amount == null ? null : Number(next.max_monthly_amount),
        next.frequency || 'monthly', next.automatic !== false, next.approval_required === true,
        next.employee_ids || [], next.department_ids || [], next.designation_ids || [],
        next.employee_group || null, next.formula_expression || null, next.eligible_component_codes || [],
        JSON.stringify(next.rule_config || {}), next.priority ?? 100, next.is_active !== false,
        req.params.id, req.companyId,
      ],
    );
    const action = old.is_active && !result.rows[0].is_active ? 'disabled' : 'updated';
    await query(`INSERT INTO deduction_policy_audit(policy_id,company_id,actor_id,action,before_values,after_values) VALUES($1,$2,$3,$4,$5,$6)`, [req.params.id, req.companyId, req.user.id, action, JSON.stringify(old), JSON.stringify(result.rows[0])]);
    res.json(result.rows[0]);
  } catch (err) { res.status(500).json({ message: err.message }); }
});

router.get('/deduction-policies/:id/audit', authenticate, authorize(...ROLE_GROUPS.PAYROLL_VIEWERS), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const [auditRows, generatedRows] = await Promise.all([
      query(`SELECT dpa.*, u.email AS actor_email FROM deduction_policy_audit dpa LEFT JOIN users u ON dpa.actor_id = u.id WHERE dpa.policy_id=$1 AND dpa.company_id=$2 ORDER BY dpa.created_at DESC`, [req.params.id, req.companyId]),
      query(`SELECT pdl.*, e.first_name, e.last_name, e.employee_code FROM payroll_deduction_ledger pdl JOIN employees e ON pdl.employee_id = e.id WHERE pdl.policy_id=$1 AND pdl.company_id=$2 ORDER BY pdl.created_at DESC LIMIT 50`, [req.params.id, req.companyId]),
    ]);
    res.json({ audit: auditRows.rows, generated: generatedRows.rows });
  } catch (err) { res.status(500).json({ message: err.message }); }
});

// ─────────────────────────────────────────────────────────────────────────────
// PAYROLL SETTINGS
// ─────────────────────────────────────────────────────────────────────────────

router.get('/settings', authenticate, tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const compRes = await query(
      'SELECT company_seal_url, authorized_signature_url FROM companies WHERE id = $1',
      [req.companyId],
    );
    const comp = compRes.rows[0] || {};

    const result = await query(
      'SELECT * FROM payroll_settings WHERE company_id = $1',
      [req.companyId],
    );
    if (result.rows.length === 0) {
      // Return defaults if not configured yet
      return res.json({
        company_id: req.companyId,
        salary_cycle: 'monthly',
        payroll_start_day: 1,
        payroll_end_day: 31,
        salary_payout_day: 5,
        working_days_rule: 26,
        overtime_rate: 1.5,
        late_penalty_enabled: true,
        company_seal_url: comp.company_seal_url || '',
        authorized_signature_url: comp.authorized_signature_url || '',
      });
    }
    res.json({
      ...result.rows[0],
      company_seal_url: comp.company_seal_url || '',
      authorized_signature_url: comp.authorized_signature_url || '',
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.put('/settings', authenticate, authorize(...ROLE_GROUPS.ALL_POLICY_EDITORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const {
    salary_cycle = 'monthly',
    payroll_start_day = 1,
    payroll_end_day = 31,
    salary_payout_day = 5,
    working_days_rule = 26,
    overtime_rate = 1.5,
    late_penalty_enabled = true,
    lwp_salary_basis = 'gross',
    lwp_divisor_type = 'working_days',
    lwp_custom_divisor = 30,
    lwp_fixed_daily_amount = 0,
    absent_deduction_enabled = true,
    absent_deduction_basis = 'gross',
    absent_requires_approval = false,
    absent_max_monthly_amount = null,
    half_day_deduction_pct = 50,
    half_day_deduction_basis = 'gross',
    half_day_auto_apply = true,
    half_day_requires_approval = false,
    half_day_max_monthly_count = null,
    unauthorized_absence_policy = {},
    late_policy_config = {},
    early_leave_policy_config = {},
    sandwich_policy_enabled = false,
  } = req.body;

  try {
    const oldRes = await query('SELECT * FROM payroll_settings WHERE company_id = $1', [req.companyId]);
    const result = await query(
      `INSERT INTO payroll_settings
         (company_id, salary_cycle, payroll_start_day, payroll_end_day,
          salary_payout_day, working_days_rule, overtime_rate, late_penalty_enabled,
          lwp_salary_basis, lwp_divisor_type, lwp_custom_divisor, lwp_fixed_daily_amount,
          absent_deduction_enabled, absent_deduction_basis, absent_requires_approval, absent_max_monthly_amount,
          half_day_deduction_pct, half_day_deduction_basis, half_day_auto_apply, half_day_requires_approval, half_day_max_monthly_count,
          unauthorized_absence_policy, late_policy_config, early_leave_policy_config, sandwich_policy_enabled, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,now())
       ON CONFLICT (company_id) DO UPDATE SET
         salary_cycle                = EXCLUDED.salary_cycle,
         payroll_start_day           = EXCLUDED.payroll_start_day,
         payroll_end_day             = EXCLUDED.payroll_end_day,
         salary_payout_day           = EXCLUDED.salary_payout_day,
         working_days_rule           = EXCLUDED.working_days_rule,
         overtime_rate               = EXCLUDED.overtime_rate,
         late_penalty_enabled        = EXCLUDED.late_penalty_enabled,
         lwp_salary_basis            = EXCLUDED.lwp_salary_basis,
         lwp_divisor_type            = EXCLUDED.lwp_divisor_type,
         lwp_custom_divisor          = EXCLUDED.lwp_custom_divisor,
         lwp_fixed_daily_amount      = EXCLUDED.lwp_fixed_daily_amount,
         absent_deduction_enabled    = EXCLUDED.absent_deduction_enabled,
         absent_deduction_basis      = EXCLUDED.absent_deduction_basis,
         absent_requires_approval    = EXCLUDED.absent_requires_approval,
         absent_max_monthly_amount   = EXCLUDED.absent_max_monthly_amount,
         half_day_deduction_pct      = EXCLUDED.half_day_deduction_pct,
         half_day_deduction_basis    = EXCLUDED.half_day_deduction_basis,
         half_day_auto_apply         = EXCLUDED.half_day_auto_apply,
         half_day_requires_approval  = EXCLUDED.half_day_requires_approval,
         half_day_max_monthly_count  = EXCLUDED.half_day_max_monthly_count,
         unauthorized_absence_policy = EXCLUDED.unauthorized_absence_policy,
         late_policy_config          = EXCLUDED.late_policy_config,
         early_leave_policy_config   = EXCLUDED.early_leave_policy_config,
         sandwich_policy_enabled     = EXCLUDED.sandwich_policy_enabled,
         updated_at                  = now()
       RETURNING *`,
      [
        req.companyId, salary_cycle, payroll_start_day, payroll_end_day,
        salary_payout_day, working_days_rule, overtime_rate, late_penalty_enabled,
        lwp_salary_basis, lwp_divisor_type, Number(lwp_custom_divisor || 30), Number(lwp_fixed_daily_amount || 0),
        Boolean(absent_deduction_enabled), absent_deduction_basis, Boolean(absent_requires_approval),
        absent_max_monthly_amount === '' || absent_max_monthly_amount == null ? null : Number(absent_max_monthly_amount),
        Number(half_day_deduction_pct ?? 50), half_day_deduction_basis, Boolean(half_day_auto_apply),
        Boolean(half_day_requires_approval),
        half_day_max_monthly_count === '' || half_day_max_monthly_count == null ? null : Number(half_day_max_monthly_count),
        JSON.stringify(unauthorized_absence_policy || {}),
        JSON.stringify(late_policy_config || {}),
        JSON.stringify(early_leave_policy_config || {}),
        Boolean(sandwich_policy_enabled),
      ],
    );

    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'settings_updated', entityType: 'payroll_settings',
      oldValues: oldRes.rows[0] || null,
      newValues: result.rows[0], ...getRequestMeta(req),
    });

    if (req.body.company_seal_url !== undefined || req.body.authorized_signature_url !== undefined) {
      const compFields = [];
      const compVals = [];
      let cIdx = 1;
      if (req.body.company_seal_url !== undefined) {
        compFields.push(`company_seal_url = $${cIdx++}`);
        compVals.push(req.body.company_seal_url || null);
      }
      if (req.body.authorized_signature_url !== undefined) {
        compFields.push(`authorized_signature_url = $${cIdx++}`);
        compVals.push(req.body.authorized_signature_url || null);
      }
      if (compFields.length > 0) {
        compFields.push('updated_at = NOW()');
        compVals.push(req.companyId);
        await query(`UPDATE companies SET ${compFields.join(', ')} WHERE id = $${cIdx}`, compVals);
      }
    }

    const compRes = await query(
      'SELECT company_seal_url, authorized_signature_url FROM companies WHERE id = $1',
      [req.companyId],
    );
    const comp = compRes.rows[0] || {};

    res.json({
      ...result.rows[0],
      company_seal_url: comp.company_seal_url || '',
      authorized_signature_url: comp.authorized_signature_url || '',
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// SALARY COMPONENTS
// ─────────────────────────────────────────────────────────────────────────────

router.get('/components', authenticate, tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const result = await query(
      `SELECT * FROM salary_components
       WHERE company_id = $1 AND deleted_at IS NULL
       ORDER BY display_order ASC, component_type, component_name`,
      [req.companyId],
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/components', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  const {
    component_name, component_code, component_type,
    calculation_type, default_value, percentage_of,
    percentage_value, formula_expression, is_taxable,
    is_mandatory = true, display_order = 0,
  } = req.body;

  if (!component_name || !component_code || !component_type || !calculation_type) {
    return res.status(400).json({ message: 'component_name, component_code, component_type, and calculation_type are required' });
  }

  if (!['earning', 'deduction'].includes(component_type)) {
    return res.status(400).json({ message: 'component_type must be earning or deduction' });
  }

  if (!['fixed', 'percentage', 'formula', 'dynamic'].includes(calculation_type)) {
    return res.status(400).json({ message: 'Invalid calculation_type' });
  }

  // Validate formula if provided
  if (calculation_type === 'formula' && formula_expression) {
    const check = validateFormula(formula_expression);
    if (!check.valid) {
      return res.status(400).json({ message: `Invalid formula: ${check.error}` });
    }
  }

  try {
    const result = await query(
      `INSERT INTO salary_components
         (company_id, component_name, component_code, component_type,
          calculation_type, default_value, percentage_of, percentage_value,
          formula_expression, is_taxable, is_mandatory, display_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       RETURNING *`,
      [req.companyId, component_name, component_code.toUpperCase(), component_type,
       calculation_type, default_value === '' ? 0 : (default_value ?? 0), percentage_of === '' ? null : (percentage_of ?? null), percentage_value === '' ? null : (percentage_value ?? null),
       formula_expression === '' ? null : (formula_expression ?? null), is_taxable ?? false, is_mandatory, display_order === '' ? 0 : (display_order ?? 0)],
    );

    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'component_created', entityType: 'salary_component',
      entityId: result.rows[0].id, newValues: result.rows[0], ...getRequestMeta(req),
    });

    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ message: `Component code '${component_code}' already exists` });
    res.status(500).json({ message: err.message });
  }
});

router.put('/components/:id', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  const { id } = req.params;
  const {
    component_name, component_type, calculation_type,
    default_value, percentage_of, percentage_value,
    formula_expression, is_taxable, is_mandatory, is_active, display_order,
  } = req.body;

  if (calculation_type === 'formula' && formula_expression) {
    const check = validateFormula(formula_expression);
    if (!check.valid) {
      return res.status(400).json({ message: `Invalid formula: ${check.error}` });
    }
  }

  try {
    const old = await query('SELECT * FROM salary_components WHERE id = $1 AND company_id = $2', [id, req.companyId]);
    if (old.rows.length === 0) return res.status(404).json({ message: 'Component not found' });

    const result = await query(
      `UPDATE salary_components SET
         component_name     = COALESCE($1, component_name),
         component_type     = COALESCE($2, component_type),
         calculation_type   = COALESCE($3, calculation_type),
         default_value      = COALESCE($4, default_value),
         percentage_of      = COALESCE($5, percentage_of),
         percentage_value   = COALESCE($6, percentage_value),
         formula_expression = COALESCE($7, formula_expression),
         is_taxable         = COALESCE($8, is_taxable),
         is_mandatory       = COALESCE($9, is_mandatory),
         is_active          = COALESCE($10, is_active),
         display_order      = COALESCE($11, display_order),
         updated_at         = now()
       WHERE id = $12 AND company_id = $13
       RETURNING *`,
      [component_name, component_type, calculation_type, default_value === '' ? 0 : default_value,
       percentage_of === '' ? null : percentage_of, percentage_value === '' ? null : percentage_value, formula_expression === '' ? null : formula_expression, is_taxable,
       is_mandatory, is_active, display_order === '' ? 0 : display_order, id, req.companyId],
    );

    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'component_updated', entityType: 'salary_component', entityId: Number(id),
      oldValues: old.rows[0], newValues: result.rows[0], ...getRequestMeta(req),
    });

    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.delete('/components/:id', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    await query(
      'UPDATE salary_components SET deleted_at = now(), is_active = false WHERE id = $1 AND company_id = $2',
      [req.params.id, req.companyId],
    );
    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'component_deleted', entityType: 'salary_component',
      entityId: Number(req.params.id), ...getRequestMeta(req),
    });
    res.json({ message: 'Component deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// SALARY STRUCTURE TEMPLATES
// ─────────────────────────────────────────────────────────────────────────────

router.get('/templates', authenticate, tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const result = await query(
      `SELECT sst.*,
         COUNT(stc.id) AS component_count,
         u.email AS created_by_email
       FROM salary_structure_templates sst
       LEFT JOIN salary_template_components stc ON stc.template_id = sst.id AND stc.is_active = true
       LEFT JOIN users u ON sst.created_by = u.id
       WHERE sst.company_id = $1 AND sst.deleted_at IS NULL
       GROUP BY sst.id, u.email
       ORDER BY sst.template_name`,
      [req.companyId],
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/templates', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  const { template_name, description, components = [] } = req.body;

  if (!template_name) return res.status(400).json({ message: 'template_name is required' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const tResult = await client.query(
      `INSERT INTO salary_structure_templates (company_id, template_name, description, created_by)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [req.companyId, template_name, description ?? null, req.user.id],
    );
    const template = tResult.rows[0];

    // Attach components
    for (const comp of components) {
      await client.query(
        `INSERT INTO salary_template_components
           (template_id, component_id, sort_order, override_value, override_percentage, override_formula)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (template_id, component_id) DO NOTHING`,
        [template.id, comp.component_id, comp.sort_order ?? 0,
         comp.override_value ?? null, comp.override_percentage ?? null, comp.override_formula ?? null],
      );
    }

    await client.query('COMMIT');

    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'template_created', entityType: 'salary_structure_template',
      entityId: template.id, newValues: { template_name, component_count: components.length },
      ...getRequestMeta(req),
    });

    res.status(201).json(template);
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ message: err.message });
  } finally {
    client.release();
  }
});

router.get('/templates/:id', authenticate, tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const tResult = await query(
      'SELECT * FROM salary_structure_templates WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
      [req.params.id, req.companyId],
    );
    if (tResult.rows.length === 0) return res.status(404).json({ message: 'Template not found' });

    const compResult = await query(
      `SELECT stc.*, sc.component_name, sc.component_code, sc.component_type,
              sc.calculation_type, sc.default_value, sc.percentage_of, sc.percentage_value,
              sc.formula_expression, sc.is_taxable, sc.is_mandatory, sc.display_order
       FROM salary_template_components stc
       JOIN salary_components sc ON stc.component_id = sc.id
       WHERE stc.template_id = $1 AND stc.is_active = true AND sc.deleted_at IS NULL
       ORDER BY stc.sort_order, sc.display_order`,
      [req.params.id],
    );

    res.json({ ...tResult.rows[0], components: compResult.rows });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.put('/templates/:id', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  const { template_name, description, is_active, components } = req.body;
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const result = await client.query(
      `UPDATE salary_structure_templates SET
         template_name = COALESCE($1, template_name),
         description   = COALESCE($2, description),
         is_active     = COALESCE($3, is_active),
         updated_at    = now()
       WHERE id = $4 AND company_id = $5
       RETURNING *`,
      [template_name, description, is_active, req.params.id, req.companyId],
    );
    if (result.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Template not found' });
    }

    // Update components if provided
    if (Array.isArray(components)) {
      // Deactivate all existing
      await client.query('UPDATE salary_template_components SET is_active = false WHERE template_id = $1', [req.params.id]);

      // Re-insert/update active ones
      for (const comp of components) {
        await client.query(
          `INSERT INTO salary_template_components
             (template_id, component_id, sort_order, override_value, override_percentage, override_formula, is_active)
           VALUES ($1,$2,$3,$4,$5,$6,true)
           ON CONFLICT (template_id, component_id) DO UPDATE SET
             sort_order          = EXCLUDED.sort_order,
             override_value      = EXCLUDED.override_value,
             override_percentage = EXCLUDED.override_percentage,
             override_formula    = EXCLUDED.override_formula,
             is_active           = true`,
          [req.params.id, comp.component_id, comp.sort_order ?? 0,
           comp.override_value ?? null, comp.override_percentage ?? null, comp.override_formula ?? null],
        );
      }
    }

    await client.query('COMMIT');

    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'template_updated', entityType: 'salary_structure_template',
      entityId: Number(req.params.id), ...getRequestMeta(req),
    });

    res.json(result.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ message: err.message });
  } finally {
    client.release();
  }
});

router.delete('/templates/:id', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    await query(
      'UPDATE salary_structure_templates SET deleted_at = now(), is_active = false WHERE id = $1 AND company_id = $2',
      [req.params.id, req.companyId],
    );
    res.json({ message: 'Template deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// EMPLOYEE SALARY ASSIGNMENTS
// ─────────────────────────────────────────────────────────────────────────────

router.get('/assignments', authenticate, authorize('company_admin', 'super_admin', 'hr_manager'), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const result = await query(
      `SELECT esa.*,
         e.first_name, e.last_name, e.employee_code,
         sst.template_name
       FROM employee_salary_assignments esa
       JOIN employees e ON esa.employee_id = e.id
       JOIN salary_structure_templates sst ON esa.template_id = sst.id
       WHERE esa.company_id = $1
       ORDER BY e.first_name, esa.effective_from DESC`,
      [req.companyId],
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/assignments/:employeeId', authenticate, tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const result = await query(
      `SELECT esa.*,
         sst.template_name,
         e.first_name, e.last_name, e.employee_code
       FROM employee_salary_assignments esa
       JOIN salary_structure_templates sst ON esa.template_id = sst.id
       JOIN employees e ON esa.employee_id = e.id
       WHERE esa.employee_id = $1 AND esa.company_id = $2
       ORDER BY esa.effective_from DESC`,
      [req.params.employeeId, req.companyId],
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

const parseOptionalMoney = (value) => {
  if (value === '' || value === null || value === undefined) return null;
  const num = Number(value);
  return Number.isFinite(num) ? roundMoney(num) : NaN;
};

const normalizeSalaryPair = (rawCtc, rawGross) => {
  let ctc = parseOptionalMoney(rawCtc);
  let gross = parseOptionalMoney(rawGross);
  if (Number.isNaN(ctc) || Number.isNaN(gross)) {
    return { error: 'CTC and Monthly Gross must be valid numbers.' };
  }
  if ((ctc !== null && ctc < 0) || (gross !== null && gross < 0)) {
    return { error: 'CTC and Monthly Gross cannot be negative.' };
  }
  if (gross === null && ctc !== null) gross = roundMoney(ctc / 12);
  if (ctc === null && gross !== null) ctc = roundMoney(gross * 12);
  return { ctc, gross_salary: gross };
};

router.post('/assignments/preview-breakdown', authenticate, tenantIsolation, requireCompanyContext, async (req, res) => {
  const { template_id, ctc, gross_salary, component_overrides } = req.body;
  if (!template_id) {
    return res.status(400).json({ message: 'template_id is required' });
  }
  const pair = normalizeSalaryPair(ctc, gross_salary);
  if (pair.error) {
    return res.status(400).json({ message: pair.error });
  }
  try {
    const rawComponents = await getTemplateComponents(Number(template_id), req.companyId);
    const resolved = resolveTemplateComponentsForGross(rawComponents, {
      grossSalary: pair.gross_salary || 0,
      ctc: pair.ctc || 0,
      componentOverrides: Array.isArray(component_overrides) ? component_overrides : null,
    });
    const fixedEarnings = resolved.filter((c) => c.component_type === 'earning' && c.calculation_type !== 'dynamic');
    const totalAllocated = roundMoney(fixedEarnings.reduce((s, c) => s + Number(c.amount || 0), 0));
    const targetGross = roundMoney(pair.gross_salary || 0);
    const diff = roundMoney(targetGross - totalAllocated);

    res.json({
      gross_salary: targetGross,
      ctc: roundMoney(pair.ctc || 0),
      components: resolved,
      total_allocated_earnings: totalAllocated,
      difference: diff,
      is_matched: fixedEarnings.length === 0 || targetGross === 0 || Math.abs(diff) <= 0.01,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/assignments', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  const {
    employee_id, template_id, effective_from, ctc,
    gross_salary, payment_type = 'bank_transfer',
    bank_account, bank_ifsc, bank_name, notes,
    component_overrides = [],
  } = req.body;

  const pair = normalizeSalaryPair(ctc, gross_salary);
  if (pair.error) {
    return res.status(400).json({ message: pair.error });
  }
  if (!employee_id || !template_id || !effective_from || (!pair.ctc && !pair.gross_salary)) {
    return res.status(400).json({ message: 'employee_id, template_id, effective_from, and ctc or gross_salary are required' });
  }

  const normalizedOverrides = Array.isArray(component_overrides)
    ? component_overrides
        .filter((o) => o && o.component_id != null && o.amount !== '' && o.amount != null && Number.isFinite(Number(o.amount)))
        .map((o) => ({ component_id: Number(o.component_id), component_code: o.component_code || null, amount: roundMoney(Number(o.amount)) }))
    : [];

  if (normalizedOverrides.length > 0 && pair.gross_salary > 0) {
    const rawComponents = await getTemplateComponents(Number(template_id), req.companyId);
    const resolvedCheck = resolveTemplateComponentsForGross(rawComponents, {
      grossSalary: pair.gross_salary,
      ctc: pair.ctc,
      componentOverrides: normalizedOverrides,
    });
    const earnedTotal = roundMoney(
      resolvedCheck
        .filter((c) => c.component_type === 'earning' && c.calculation_type !== 'dynamic')
        .reduce((s, c) => s + Number(c.amount || 0), 0),
    );
    const ovTotal = roundMoney(normalizedOverrides.reduce((s, o) => s + Number(o.amount || 0), 0));
    if (Math.abs(ovTotal - pair.gross_salary) > 0.01 && Math.abs(earnedTotal - pair.gross_salary) > 0.01) {
      return res.status(400).json({
        message: `Allocated salary components total (₹${ovTotal}) must equal Monthly Gross Salary (₹${pair.gross_salary}).`,
      });
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Deactivate previous assignment (set effective_to)
    await client.query(
      `UPDATE employee_salary_assignments
       SET salary_status = 'revised', effective_to = $1::date - 1, updated_at = now()
       WHERE employee_id = $2 AND company_id = $3 AND salary_status = 'active'`,
      [effective_from, employee_id, req.companyId],
    );

    const result = await client.query(
      `INSERT INTO employee_salary_assignments
         (company_id, employee_id, template_id, effective_from, ctc, gross_salary,
          payment_type, bank_account, bank_ifsc, bank_name, notes, component_overrides, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13)
       RETURNING *`,
      [req.companyId, employee_id, template_id, effective_from, pair.ctc,
       pair.gross_salary, payment_type, bank_account ?? null, bank_ifsc ?? null,
       bank_name ?? null, notes ?? null, JSON.stringify(normalizedOverrides), req.user.id],
    );

    await client.query('COMMIT');

    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'assignment_created', entityType: 'employee_salary_assignment',
      entityId: result.rows[0].id, newValues: result.rows[0], ...getRequestMeta(req),
    });

    res.status(201).json(result.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ message: err.message });
  } finally {
    client.release();
  }
});

router.put('/assignments/:id', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  const { template_id, effective_from, ctc, gross_salary, payment_type, bank_account, bank_ifsc, bank_name, notes, component_overrides } = req.body;
  const pair = normalizeSalaryPair(ctc, gross_salary);
  if (pair.error) {
    return res.status(400).json({ message: pair.error });
  }

  const normalizedOverrides = Array.isArray(component_overrides)
    ? component_overrides
        .filter((o) => o && o.component_id != null && o.amount !== '' && o.amount != null && Number.isFinite(Number(o.amount)))
        .map((o) => ({ component_id: Number(o.component_id), component_code: o.component_code || null, amount: roundMoney(Number(o.amount)) }))
    : null;

  try {
    const existingRes = await query(
      `SELECT * FROM employee_salary_assignments WHERE id = $1 AND company_id = $2`,
      [req.params.id, req.companyId],
    );
    if (!existingRes.rows.length) {
      return res.status(404).json({ message: 'Assignment not found' });
    }
    const cur = existingRes.rows[0];
    const targetGross = pair.gross_salary ?? Number(cur.gross_salary || 0);
    const targetTemplate = template_id ?? cur.template_id;

    if (normalizedOverrides && normalizedOverrides.length > 0 && targetGross > 0) {
      const ovTotal = roundMoney(normalizedOverrides.reduce((s, o) => s + Number(o.amount || 0), 0));
      if (Math.abs(ovTotal - targetGross) > 0.01) {
        return res.status(400).json({
          message: `Allocated salary components total (₹${ovTotal}) must equal Monthly Gross Salary (₹${targetGross}).`,
        });
      }
    }

    const result = await query(
      `UPDATE employee_salary_assignments SET
         template_id    = COALESCE($1, template_id),
         effective_from = COALESCE($2, effective_from),
         ctc          = COALESCE($3, ctc),
         gross_salary = COALESCE($4, gross_salary),
         payment_type = COALESCE($5, payment_type),
         bank_account = COALESCE($6, bank_account),
         bank_ifsc    = COALESCE($7, bank_ifsc),
         bank_name    = COALESCE($8, bank_name),
         notes        = COALESCE($9, notes),
         component_overrides = COALESCE($10::jsonb, component_overrides),
         updated_at   = now()
       WHERE id = $11 AND company_id = $12
       RETURNING *`,
      [targetTemplate, effective_from, pair.ctc, pair.gross_salary, payment_type, bank_account, bank_ifsc, bank_name, notes, normalizedOverrides !== null ? JSON.stringify(normalizedOverrides) : null, req.params.id, req.companyId],
    );
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PAYROLL CYCLES
// ─────────────────────────────────────────────────────────────────────────────

router.get('/cycles', authenticate, tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const result = await query(
      `SELECT pc.*,
         COUNT(pri.id) AS total_employees,
         SUM(pri.net_salary) AS total_net_salary,
         SUM(pri.gross_salary) AS total_gross_salary,
         u1.email AS initiated_by_email,
         u2.email AS approved_by_email
       FROM payroll_cycles pc
       LEFT JOIN payroll_run_items pri ON pri.cycle_id = pc.id
       LEFT JOIN users u1 ON pc.initiated_by = u1.id
       LEFT JOIN users u2 ON pc.approved_by  = u2.id
       WHERE pc.company_id = $1
       GROUP BY pc.id, u1.email, u2.email
       ORDER BY pc.cycle_year DESC, pc.cycle_month DESC`,
      [req.companyId],
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/cycles', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  const { cycle_month, cycle_year, payout_date, notes } = req.body;

  if (!cycle_month || !cycle_year) {
    return res.status(400).json({ message: 'cycle_month and cycle_year are required' });
  }

  try {
    // Get payroll settings for period dates
    const settingsResult = await query(
      'SELECT * FROM payroll_settings WHERE company_id = $1',
      [req.companyId],
    );
    const settings = settingsResult.rows[0] ?? { payroll_start_day: 1, payroll_end_day: 31, salary_payout_day: 5 };

    const periodStart = `${cycle_year}-${String(cycle_month).padStart(2, '0')}-${String(settings.payroll_start_day).padStart(2, '0')}`;
    const lastDayOfMonth = new Date(cycle_year, cycle_month, 0).getDate();
    const endDay = Math.min(settings.payroll_end_day, lastDayOfMonth);
    const periodEnd = `${cycle_year}-${String(cycle_month).padStart(2, '0')}-${String(endDay).padStart(2, '0')}`;

    const result = await query(
      `INSERT INTO payroll_cycles
         (company_id, cycle_month, cycle_year, period_start, period_end, payout_date, initiated_by, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING *`,
      [req.companyId, cycle_month, cycle_year, periodStart, periodEnd,
       payout_date ?? null, req.user.id, notes ?? null],
    );

    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'cycle_created', entityType: 'payroll_cycle',
      entityId: result.rows[0].id,
      newValues: { cycle_month, cycle_year, period_start: periodStart, period_end: periodEnd },
      ...getRequestMeta(req),
    });

    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ message: `Payroll cycle for ${cycle_month}/${cycle_year} already exists` });
    res.status(500).json({ message: err.message });
  }
});

router.get('/cycles/:id', authenticate, tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const cycleResult = await query(
      `SELECT pc.*, u1.email AS initiated_by_email, u2.email AS approved_by_email
       FROM payroll_cycles pc
       LEFT JOIN users u1 ON pc.initiated_by = u1.id
       LEFT JOIN users u2 ON pc.approved_by  = u2.id
       WHERE pc.id = $1 AND pc.company_id = $2`,
      [req.params.id, req.companyId],
    );
    if (cycleResult.rows.length === 0) return res.status(404).json({ message: 'Cycle not found' });

    const itemsResult = await query(
      `SELECT pri.*,
         e.first_name, e.last_name, e.employee_code,
         d.name AS department_name, dg.title AS designation_title
       FROM payroll_run_items pri
       JOIN employees e ON pri.employee_id = e.id
       LEFT JOIN departments d  ON e.department_id  = d.id
       LEFT JOIN designations dg ON e.designation_id = dg.id
       WHERE pri.cycle_id = $1
       ORDER BY e.first_name`,
      [req.params.id],
    );

    res.json({ ...cycleResult.rows[0], items: itemsResult.rows });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PAYROLL RUN
// ─────────────────────────────────────────────────────────────────────────────

router.post('/cycles/:id/run', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  const cycleId = Number(req.params.id);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Lock and fetch cycle
    const cycleResult = await client.query(
      'SELECT * FROM payroll_cycles WHERE id = $1 AND company_id = $2 FOR UPDATE',
      [cycleId, req.companyId],
    );
    if (cycleResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Payroll cycle not found' });
    }

    const cycle = cycleResult.rows[0];
    if (cycle.status === 'approved' || cycle.status === 'paid') {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: `Cannot re-run a ${cycle.status} payroll cycle` });
    }

    // Update cycle status to processing
    await client.query(
      'UPDATE payroll_cycles SET status = $1, updated_at = now() WHERE id = $2',
      ['processing', cycleId],
    );

    // Get settings
    const settingsResult = await client.query(
      'SELECT working_days_rule, overtime_rate FROM payroll_settings WHERE company_id = $1',
      [req.companyId],
    );
    const settings = settingsResult.rows[0] ?? { working_days_rule: 26, overtime_rate: 1.5 };

    // Auto-mark absents for the period
    try {
      await autoMarkAbsent(req.companyId, null, cycle.period_start, cycle.period_end);
    } catch (e) {
      console.warn('[payroll/run] autoMarkAbsent warning:', e.message);
    }

    await client.query('COMMIT');

    // Run outside the transaction (bulk, uses its own queries)
    const runResult = await runPayrollCycle(
      cycleId,
      req.companyId,
      cycle.period_start,
      cycle.period_end,
      settings.working_days_rule,
      req.user.id,
      null, // Use global pool for bulk run
    );

    // Update cycle status to calculated (ready for review)
    await query(
      'UPDATE payroll_cycles SET status = $1, updated_at = now() WHERE id = $2',
      ['calculated', cycleId],
    );

    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'payroll_run', entityType: 'payroll_cycle', entityId: cycleId,
      newValues: { processed: runResult.processed, skipped: runResult.skipped, errors: runResult.errors },
      ...getRequestMeta(req),
    });

    res.json({
      message: 'Payroll calculated successfully',
      cycle_id: cycleId,
      ...runResult,
    });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    res.status(500).json({ message: err.message });
  } finally {
    client.release();
  }
});

router.post('/cycles/:id/submit-review', authenticate, authorize(...ROLE_GROUPS.PAYROLL_OPERATORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const cycleId = Number(req.params.id);
  try {
    const result = await query(
      `UPDATE payroll_cycles SET status = 'pending_review', updated_at = now()
       WHERE id = $1 AND company_id = $2 AND status IN ('draft','calculated')
       RETURNING *`,
      [cycleId, req.companyId],
    );
    if (!result.rows.length) return res.status(409).json({ message: 'Cycle must be calculated or draft before submitting for review.' });
    await query(`UPDATE payroll_run_items SET status = 'pending_review', updated_at = now() WHERE cycle_id = $1 AND frozen_at IS NULL`, [cycleId]);
    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'payroll_submitted_review', entityType: 'payroll_cycle', entityId: cycleId,
      ...getRequestMeta(req),
    });
    res.json({ message: 'Payroll cycle submitted for review', cycle: result.rows[0] });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/cycles/:id/approve', authenticate, authorize(...ROLE_GROUPS.PAYROLL_APPROVERS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const cycleId = Number(req.params.id);
  const client  = await pool.connect();

  try {
    await client.query('BEGIN');

    const cycleResult = await client.query(
      'SELECT * FROM payroll_cycles WHERE id = $1 AND company_id = $2 FOR UPDATE',
      [cycleId, req.companyId],
    );
    if (cycleResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Cycle not found' });
    }

    const cycle = cycleResult.rows[0];
    if (!['draft', 'processing', 'calculated', 'pending_review', 'reversed'].includes(cycle.status)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: `Cannot approve a ${cycle.status} cycle` });
    }

    // Freeze all run items
    await client.query(
      `UPDATE payroll_run_items
       SET status = 'approved', frozen_at = now(), approved_by = $1, approved_at = now(), updated_at = now()
       WHERE cycle_id = $2 AND frozen_at IS NULL`,
      [req.user.id, cycleId],
    );

    // Finalize pending loan repayments for this cycle (prevent over-recovery!)
    const loanReps = await client.query(
      `UPDATE loan_repayments SET status = 'deducted'
       WHERE cycle_id = $1 AND company_id = $2 AND status = 'pending'
       RETURNING loan_id, amount`,
      [cycleId, req.companyId],
    );
    for (const rep of loanReps.rows) {
      await client.query(
        `UPDATE employee_loans
         SET outstanding_balance = GREATEST(0, outstanding_balance - $1),
             paid_emis = paid_emis + 1,
             status = CASE WHEN GREATEST(0, outstanding_balance - $1) <= 0 THEN 'closed' ELSE status END,
             updated_at = now()
         WHERE id = $2 AND company_id = $3`,
        [rep.amount, rep.loan_id, req.companyId],
      );
    }

    // Finalize pending salary advance recoveries for this cycle
    const advReps = await client.query(
      `UPDATE advance_recoveries SET status = 'deducted'
       WHERE cycle_id = $1 AND company_id = $2 AND status = 'pending'
       RETURNING advance_id, amount`,
      [cycleId, req.companyId],
    );
    for (const rep of advReps.rows) {
      await client.query(
        `UPDATE salary_advances
         SET outstanding_amount = GREATEST(0, outstanding_amount - $1),
             status = CASE WHEN GREATEST(0, outstanding_amount - $1) <= 0 THEN 'recovered' ELSE status END,
             updated_at = now()
         WHERE id = $2 AND company_id = $3`,
        [rep.amount, rep.advance_id, req.companyId],
      );
    }

    // Mark one-time policies used in this cycle
    await client.query(
      `UPDATE deduction_policies dp
       SET one_time_applied_cycle_id = $1, updated_at = now()
       FROM payroll_deduction_ledger pdl
       WHERE pdl.cycle_id = $1 AND pdl.policy_id = dp.id AND dp.frequency = 'one_time' AND dp.one_time_applied_cycle_id IS NULL`,
      [cycleId],
    );

    // Update cycle
    await client.query(
      'UPDATE payroll_cycles SET status = $1, approved_by = $2, approved_at = now(), updated_at = now() WHERE id = $3',
      ['approved', req.user.id, cycleId],
    );

    await client.query('COMMIT');

    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'payroll_approved', entityType: 'payroll_cycle', entityId: cycleId,
      newValues: { loans_settled: loanReps.rowCount, advances_settled: advReps.rowCount },
      ...getRequestMeta(req),
    });

    res.json({ message: 'Payroll cycle approved and frozen', cycle_id: cycleId });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ message: err.message });
  } finally {
    client.release();
  }
});

router.post('/cycles/:id/publish', authenticate, authorize(...ROLE_GROUPS.PAYROLL_OPERATORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const cycleId = Number(req.params.id);
  try {
    const result = await query(
      `UPDATE payroll_cycles SET status = 'published', updated_at = now()
       WHERE id = $1 AND company_id = $2 AND status = 'approved'
       RETURNING *`,
      [cycleId, req.companyId],
    );
    if (!result.rows.length) return res.status(409).json({ message: 'Cycle must be approved before publishing payslips.' });
    await query(`UPDATE payroll_run_items SET status = 'published', updated_at = now() WHERE cycle_id = $1`, [cycleId]);
    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'payroll_published', entityType: 'payroll_cycle', entityId: cycleId,
      ...getRequestMeta(req),
    });
    res.json({ message: 'Payslips published to employees', cycle: result.rows[0] });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/cycles/:id/mark-paid', authenticate, authorize(...ROLE_GROUPS.PAYROLL_APPROVERS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const cycleId = Number(req.params.id);
  const { send_emails = false } = req.body;
  const client  = await pool.connect();

  try {
    await client.query('BEGIN');

    const cycleResult = await client.query(
      'SELECT * FROM payroll_cycles WHERE id = $1 AND company_id = $2 FOR UPDATE',
      [cycleId, req.companyId],
    );
    if (cycleResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Cycle not found' });
    }

    const cycle = cycleResult.rows[0];
    if (!['approved', 'published'].includes(cycle.status)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Cycle must be approved or published before marking paid' });
    }

    await client.query(
      "UPDATE payroll_run_items SET status = 'paid', updated_at = now() WHERE cycle_id = $1",
      [cycleId],
    );
    await client.query(
      'UPDATE payroll_cycles SET status = $1, paid_at = now(), updated_at = now() WHERE id = $2',
      ['paid', cycleId],
    );

    await client.query('COMMIT');

    // Optionally send salary credit emails
    if (send_emails) {
      const itemsResult = await query(
        `SELECT pri.net_salary, e.first_name, u.email
         FROM payroll_run_items pri
         JOIN employees e ON pri.employee_id = e.id
         JOIN users u ON e.user_id = u.id
         WHERE pri.cycle_id = $1`,
        [cycleId],
      );

      const monthName = new Date(cycle.cycle_year, cycle.cycle_month - 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' });

      for (const item of itemsResult.rows) {
        try {
          await sendEmail({
            to: item.email,
            subject: `Salary Credited — ${monthName}`,
            text: `Hello ${item.first_name},\n\nYour salary for ${monthName} has been credited.\nNet Salary: ₹${Number(item.net_salary).toLocaleString('en-IN')}\n\nThank you!\nAttendify`,
          });
        } catch (emailErr) {
          console.error('[payroll/mark-paid] Email failed for', item.email, emailErr.message);
        }
      }
    }

    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'payroll_paid', entityType: 'payroll_cycle', entityId: cycleId,
      newValues: { send_emails }, ...getRequestMeta(req),
    });

    res.json({ message: 'Payroll marked as paid', cycle_id: cycleId });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    res.status(500).json({ message: err.message });
  } finally {
    client.release();
  }
});

router.post('/cycles/:id/cancel', authenticate, authorize(...ROLE_GROUPS.PAYROLL_APPROVERS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const cycleId = Number(req.params.id);
  try {
    const result = await query(
      "UPDATE payroll_cycles SET status = 'cancelled', updated_at = now() WHERE id = $1 AND company_id = $2 AND status IN ('draft','processing','calculated','pending_review') RETURNING *",
      [cycleId, req.companyId],
    );
    if (result.rows.length === 0) return res.status(409).json({ message: 'Cannot cancel — cycle not found or already approved/paid' });
    res.json({ message: 'Cycle cancelled', cycle: result.rows[0] });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/cycles/:id/revert', authenticate, authorize(...ROLE_GROUPS.PAYROLL_APPROVERS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const cycleId = Number(req.params.id);
  const { reason = 'Authorized payroll reversal' } = req.body || {};
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const cycleRes = await client.query('SELECT status FROM payroll_cycles WHERE id = $1 AND company_id = $2 FOR UPDATE', [cycleId, req.companyId]);
    if (cycleRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Cycle not found' });
    }
    const cycle = cycleRes.rows[0];
    if (!['paid', 'approved', 'published'].includes(cycle.status)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: `Cannot revert a ${cycle.status} cycle` });
    }

    // Restore any loan repayments deducted by this cycle
    const revLoans = await client.query(
      `UPDATE loan_repayments SET status = 'reversed'
       WHERE cycle_id = $1 AND company_id = $2 AND status = 'deducted'
       RETURNING loan_id, amount`,
      [cycleId, req.companyId],
    );
    for (const rep of revLoans.rows) {
      await client.query(
        `UPDATE employee_loans
         SET outstanding_balance = outstanding_balance + $1,
             paid_emis = GREATEST(0, paid_emis - 1),
             status = 'active',
             updated_at = now()
         WHERE id = $2 AND company_id = $3`,
        [rep.amount, rep.loan_id, req.companyId],
      );
    }

    // Restore any advance recoveries deducted by this cycle
    const revAdv = await client.query(
      `UPDATE advance_recoveries SET status = 'reversed'
       WHERE cycle_id = $1 AND company_id = $2 AND status = 'deducted'
       RETURNING advance_id, amount`,
      [cycleId, req.companyId],
    );
    for (const rep of revAdv.rows) {
      await client.query(
        `UPDATE salary_advances
         SET outstanding_amount = outstanding_amount + $1,
             status = 'active',
             updated_at = now()
         WHERE id = $2 AND company_id = $3`,
        [rep.amount, rep.advance_id, req.companyId],
      );
    }

    // Release one-time policies tied to this cycle
    await client.query(
      `UPDATE deduction_policies SET one_time_applied_cycle_id = NULL WHERE one_time_applied_cycle_id = $1 AND company_id = $2`,
      [cycleId, req.companyId],
    );

    const updated = await client.query(
      "UPDATE payroll_cycles SET status = 'reversed', paid_at = NULL, approved_at = NULL, updated_at = now() WHERE id = $1 RETURNING *",
      [cycleId]
    );

    // Unfreeze run items so authorized admin can re-run or adjust
    await client.query(
      "UPDATE payroll_run_items SET status = 'reversed', frozen_at = NULL, updated_at = now() WHERE cycle_id = $1",
      [cycleId]
    );

    await client.query('COMMIT');

    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'payroll_reverted', entityType: 'payroll_cycle', entityId: cycleId,
      oldValues: { status: cycle.status },
      newValues: { status: 'reversed', reason, reversed_loans: revLoans.rowCount, reversed_advances: revAdv.rowCount },
      ...getRequestMeta(req),
    });

    res.json({ message: 'Payroll reversed and unfrozen. Loan/advance balances restored.', cycle: updated.rows[0] });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    res.status(500).json({ message: err.message });
  } finally {
    client.release();
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// RUN ITEMS
// ─────────────────────────────────────────────────────────────────────────────

router.get('/cycles/:id/items', authenticate, tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const result = await query(
      `SELECT pri.*,
         e.first_name, e.last_name, e.employee_code, e.bank_account_number, e.bank_name, e.bank_ifsc,
         d.name  AS department_name,
         dg.title AS designation_title
       FROM payroll_run_items pri
       JOIN employees e ON pri.employee_id = e.id
       LEFT JOIN departments d   ON e.department_id   = d.id
       LEFT JOIN designations dg ON e.designation_id = dg.id
       WHERE pri.cycle_id = $1 AND pri.company_id = $2
       ORDER BY e.first_name`,
      [req.params.id, req.companyId],
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/run-items/:id', authenticate, authorize(...ROLE_GROUPS.PAYROLL_VIEWERS), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const result = await query(
      `SELECT pri.*,
         e.first_name, e.last_name, e.employee_code, e.bank_account_number, e.bank_name, e.bank_ifsc,
         d.name AS department_name, dg.title AS designation_title,
         pc.cycle_month, pc.cycle_year, pc.period_start, pc.period_end
       FROM payroll_run_items pri
       JOIN employees e ON pri.employee_id = e.id
       LEFT JOIN departments d ON e.department_id = d.id
       LEFT JOIN designations dg ON e.designation_id = dg.id
       JOIN payroll_cycles pc ON pri.cycle_id = pc.id
       WHERE pri.id = $1 AND pri.company_id = $2`,
      [req.params.id, req.companyId],
    );
    if (result.rows.length === 0) return res.status(404).json({ message: 'Run item not found' });

    const [adjResult, ledgerResult] = await Promise.all([
      query('SELECT * FROM payroll_adjustments WHERE run_item_id = $1 ORDER BY created_at', [req.params.id]),
      query('SELECT * FROM payroll_deduction_ledger WHERE run_item_id = $1 ORDER BY is_employer_only ASC, id ASC', [req.params.id]),
    ]);

    res.json({ ...result.rows[0], adjustments: adjResult.rows, deduction_ledger: ledgerResult.rows });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/run-items/:id/deduction-ledger', authenticate, authorize(...ROLE_GROUPS.PAYROLL_VIEWERS), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const rows = await query(
      `SELECT pdl.*, u.email AS approved_by_email
       FROM payroll_deduction_ledger pdl
       LEFT JOIN users u ON pdl.approved_by = u.id
       WHERE pdl.run_item_id = $1 AND pdl.company_id = $2
       ORDER BY pdl.is_employer_only ASC, pdl.id ASC`,
      [req.params.id, req.companyId],
    );
    res.json(rows.rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.put('/run-items/:id/adjust', authenticate, authorize(...ROLE_GROUPS.PAYROLL_OPERATORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const { adjustment_type, label, reason, amount, category = 'other' } = req.body;

  if (!adjustment_type || !label || !String(reason || '').trim() || !amount) {
    return res.status(400).json({ message: 'adjustment_type, label, reason, amount are required' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Verify item is not frozen
    const itemResult = await client.query(
      'SELECT * FROM payroll_run_items WHERE id = $1 AND company_id = $2 FOR UPDATE',
      [req.params.id, req.companyId],
    );
    if (itemResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Run item not found' });
    }
    const item = itemResult.rows[0];
    if (item.frozen_at) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Cannot adjust a frozen payroll item. Use an authorized reversal first.' });
    }

    const beforeValue = Number(item.net_salary || 0);
    const numAmt = roundMoney(amount);
    const sign = adjustment_type === 'earning' ? 1 : -1;
    const afterValue = Math.max(0, roundMoney(beforeValue + sign * numAmt));

    // Insert adjustment with before & after values
    const adjResult = await client.query(
      `INSERT INTO payroll_adjustments
         (company_id, run_item_id, employee_id, adjustment_type, label, reason, amount, category, before_value, after_value, applied_by, approved_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11) RETURNING *`,
      [req.companyId, req.params.id, item.employee_id, adjustment_type, label, reason.trim(), numAmt, category, beforeValue, afterValue, req.user.id],
    );

    // Also add adjustment deduction to deduction ledger if it is a deduction
    if (adjustment_type === 'deduction') {
      const cycleRes = await client.query('SELECT cycle_month, cycle_year FROM payroll_cycles WHERE id = $1', [item.cycle_id]);
      const cy = cycleRes.rows[0] || { cycle_month: 1, cycle_year: new Date().getFullYear() };
      await client.query(
        `INSERT INTO payroll_deduction_ledger (
           company_id, cycle_id, run_item_id, employee_id, deduction_code, deduction_name,
           category, calculation_type, original_basis_amount, rate_or_value, units_or_occurrences,
           formula_text, explanation, calculated_amount, source_type, source_id, source_ref_key,
           approval_status, approved_by, payroll_month, payroll_year
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'fixed',$8,$8,1,$9,$10,$8,'adjustment',$11,$12,'approved',$13,$14,$15)`,
        [
          req.companyId, item.cycle_id, item.id, item.employee_id,
          `ADJ_${adjResult.rows[0].id}`, label, category, numAmt,
          `Manual Adjustment: ₹${numAmt.toLocaleString('en-IN')}`, reason.trim(),
          adjResult.rows[0].id, `ADJ_${adjResult.rows[0].id}`, req.user.id, cy.cycle_month, cy.cycle_year,
        ],
      );
    }

    await client.query(
      `UPDATE payroll_run_items SET
         net_salary       = $1,
         total_earnings   = CASE WHEN $2 = 'earning' THEN total_earnings + $3 ELSE total_earnings END,
         total_deductions = CASE WHEN $2 = 'deduction' THEN total_deductions + $3 ELSE total_deductions END,
         updated_at       = now()
       WHERE id = $4`,
      [afterValue, adjustment_type, numAmt, req.params.id],
    );

    await client.query('COMMIT');

    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'run_item_adjusted', entityType: 'payroll_run_item', entityId: Number(req.params.id),
      oldValues: { net_salary: beforeValue },
      newValues: { ...adjResult.rows[0], net_salary: afterValue },
      ...getRequestMeta(req),
    });

    res.json(adjResult.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ message: err.message });
  } finally {
    client.release();
  }
});

// ─── PATCH individual component amount in snapshot ────────────────────────────
// Body: { earnings_snapshot?: [...], deductions_snapshot?: [...] }
// Allows the preview dialog to save edited component amounts.
router.put('/run-items/:id/snapshot', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  const { earnings_snapshot, deductions_snapshot } = req.body;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const itemRes = await client.query(
      'SELECT * FROM payroll_run_items WHERE id = $1 AND company_id = $2 FOR UPDATE',
      [req.params.id, req.companyId],
    );
    if (itemRes.rows.length === 0) { await client.query('ROLLBACK'); return res.status(404).json({ message: 'Run item not found' }); }
    if (itemRes.rows[0].frozen_at)  { await client.query('ROLLBACK'); return res.status(409).json({ message: 'Cannot edit a frozen payroll item' }); }

    const item = itemRes.rows[0];

    // Use provided snapshots or fall back to existing ones
    const newEarnings   = earnings_snapshot   ?? item.earnings_snapshot   ?? [];
    const newDeductions = deductions_snapshot ?? item.deductions_snapshot ?? [];

    // Recalculate totals from updated snapshots
    const totalEarnings   = newEarnings.reduce((s, c)   => s + Number(c.amount ?? 0), 0);
    const totalDeductions = newDeductions.reduce((s, c) => s + Number(c.amount ?? 0), 0);
    const incentiveTotal  = newEarnings.filter(c => c.calculation_type === 'dynamic' || c.component_code?.toLowerCase() === 'incentive').reduce((s, c) => s + Number(c.amount ?? 0), 0);

    // Fetch existing adjustments to include in net
    const adjRes = await client.query(
      "SELECT adjustment_type, amount FROM payroll_adjustments WHERE run_item_id = $1",
      [req.params.id],
    );
    const adjNet = adjRes.rows.reduce((s, a) => s + (a.adjustment_type === 'earning' ? 1 : -1) * Number(a.amount), 0);

    const newNet = totalEarnings - totalDeductions + adjNet;

    await client.query(
      `UPDATE payroll_run_items SET
         earnings_snapshot   = $1,
         deductions_snapshot = $2,
         total_earnings      = $3,
         total_deductions    = $4,
         incentive_total     = $5,
         net_salary          = $6,
         updated_at          = now()
       WHERE id = $7`,
      [
        JSON.stringify(newEarnings),
        JSON.stringify(newDeductions),
        totalEarnings,
        totalDeductions,
        incentiveTotal,
        newNet,
        req.params.id,
      ],
    );

    await client.query('COMMIT');

    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'run_item_snapshot_edited', entityType: 'payroll_run_item', entityId: Number(req.params.id),
      oldValues: { total_earnings: item.total_earnings, total_deductions: item.total_deductions, net_salary: item.net_salary },
      newValues: { total_earnings: totalEarnings, total_deductions: totalDeductions, net_salary: newNet },
      ...getRequestMeta(req),
    });

    res.json({ message: 'Snapshot updated', total_earnings: totalEarnings, total_deductions: totalDeductions, net_salary: newNet });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    res.status(500).json({ message: err.message });
  } finally {
    client.release();
  }
});

// Recalculate single employee
router.post('/run-items/:id/recalculate', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const itemResult = await client.query(
      `SELECT pri.*, pc.period_start, pc.period_end
       FROM payroll_run_items pri
       JOIN payroll_cycles pc ON pri.cycle_id = pc.id
       WHERE pri.id = $1 AND pri.company_id = $2 FOR UPDATE`,
      [req.params.id, req.companyId],
    );
    if (itemResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Run item not found' });
    }

    const item = itemResult.rows[0];
    if (item.frozen_at) {
      await client.query('ROLLBACK');
      return res.status(409).json({ message: 'Cannot recalculate a frozen payroll item' });
    }

    const settingsResult = await client.query(
      'SELECT working_days_rule FROM payroll_settings WHERE company_id = $1',
      [req.companyId],
    );
    const workingDays = settingsResult.rows[0]?.working_days_rule ?? 26;

    await client.query('COMMIT');

    const calc = await calculateEmployeePayroll({
      employeeId: item.employee_id,
      companyId: req.companyId,
      periodStart: item.period_start,
      periodEnd: item.period_end,
      workingDays,
    });

    if (!calc.success) return res.status(400).json({ message: calc.message });

    await query(
      `UPDATE payroll_run_items SET
         working_days = $1, present_days = $2, absent_days = $3, paid_leave_days = $4,
         unpaid_leave_days = $5, late_minutes = $6, basic_earned = $7, total_earnings = $8,
         incentive_total = $9, overtime_amount = $10, total_deductions = $11,
         leave_deduction = $12, late_penalty = $13, gross_salary = $14, net_salary = $15,
         earnings_snapshot = $16, deductions_snapshot = $17, attendance_snapshot = $18,
         processed_by = $19, processed_at = now(), updated_at = now()
       WHERE id = $20`,
      [
        calc.working_days, calc.present_days, calc.absent_days, calc.paid_leave_days,
        calc.unpaid_leave_days, calc.late_minutes, calc.basic_earned, calc.total_earnings,
        calc.incentive_total, calc.overtime_amount, calc.total_deductions,
        calc.leave_deduction, calc.late_penalty, calc.gross_salary_paid, calc.net_salary,
        JSON.stringify(calc.earnings_snapshot), JSON.stringify(calc.deductions_snapshot),
        JSON.stringify(calc.attendance_snapshot), req.user.id, req.params.id,
      ],
    );

    res.json({ message: 'Recalculated', ...calc });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    res.status(500).json({ message: err.message });
  } finally {
    client.release();
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PAYSLIPS
// ─────────────────────────────────────────────────────────────────────────────

// Company admin: get/generate payslip for a run item
router.get('/run-items/:id/payslip', authenticate, tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const result = await query(
      `SELECT pri.*,
         e.first_name, e.last_name, e.employee_code,
         COALESCE(esa.bank_account, e.bank_account_number) AS emp_bank_account,
         COALESCE(esa.bank_name, e.bank_name) AS emp_bank_name,
         COALESCE(esa.bank_ifsc, e.bank_ifsc) AS emp_bank_ifsc,
         e.joining_date, e.pan_number,
         d.name AS department_name, dg.title AS designation_title,
         pc.cycle_month, pc.cycle_year, pc.period_start, pc.period_end, pc.payout_date,
         c.company_name, c.address, COALESCE(c.phone, c.tel_no) AS phone, COALESCE(c.email, c.company_email) AS company_email, COALESCE(c.logo_url, c.logo) AS logo_url,
         c.website, c.gst_number, c.pan_number AS company_pan, c.bank_name AS company_bank_name,
         c.company_seal_url, c.authorized_signature_url,
         c.payslip_footer,
         esa.payment_type, esa.ctc
       FROM payroll_run_items pri
       JOIN employees e ON pri.employee_id = e.id
       LEFT JOIN departments d ON e.department_id = d.id
       LEFT JOIN designations dg ON e.designation_id = dg.id
       JOIN payroll_cycles pc ON pri.cycle_id = pc.id
       JOIN companies c ON pri.company_id = c.id
       LEFT JOIN employee_salary_assignments esa ON pri.assignment_id = esa.id
       WHERE pri.id = $1 AND pri.company_id = $2`,
      [req.params.id, req.companyId],
    );

    if (result.rows.length === 0) return res.status(404).json({ message: 'Payroll run item not found' });

    const item = result.rows[0];

    // Fetch adjustments & itemized deduction ledger
    const [adjResult, ledgerResult] = await Promise.all([
      query('SELECT * FROM payroll_adjustments WHERE run_item_id = $1 ORDER BY created_at', [req.params.id]),
      query('SELECT deduction_code, deduction_name, category, calculation_type, original_basis_amount, rate_or_value, units_or_occurrences, divisor, formula_text, explanation, calculated_amount, is_employer_only FROM payroll_deduction_ledger WHERE run_item_id = $1 ORDER BY is_employer_only ASC, id ASC', [req.params.id]),
    ]);

    // Update viewed_at if employee
    if (req.user.role === 'employee') {
      await query(
        'UPDATE payslips SET viewed_by_employee_at = now() WHERE run_item_id = $1',
        [req.params.id],
      );
    }

    res.json({
      ...item,
      adjustments: adjResult.rows,
      deduction_ledger: ledgerResult.rows.filter((r) => !r.is_employer_only),
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Employee: view my payslips
router.get('/my-payslips', authenticate, tenantIsolation, async (req, res) => {
  try {
    const empResult = await query(
      'SELECT id, company_id FROM employees WHERE user_id = $1',
      [req.user.id],
    );
    if (empResult.rows.length === 0) return res.status(404).json({ message: 'Employee profile not found' });

    const emp = empResult.rows[0];
    const result = await query(
      `SELECT pri.id, pri.cycle_id, pri.gross_salary, pri.net_salary, pri.status, pri.frozen_at,
         pc.cycle_month, pc.cycle_year, pc.period_start, pc.period_end, pc.payout_date,
         pri.present_days, pri.working_days, pri.absent_days, pri.paid_leave_days, pri.unpaid_leave_days,
         pri.total_deductions, pri.leave_deduction, pri.late_penalty, pri.incentive_total,
         pri.attendance_snapshot, pri.deductions_snapshot, pri.reconciliation_snapshot
       FROM payroll_run_items pri
       JOIN payroll_cycles pc ON pri.cycle_id = pc.id
       WHERE pri.employee_id = $1 AND pri.company_id = $2
         AND pri.status IN ('approved','published','paid')
       ORDER BY pc.cycle_year DESC, pc.cycle_month DESC`,
      [emp.id, emp.company_id],
    );

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/my-payslips/:runItemId', authenticate, tenantIsolation, async (req, res) => {
  try {
    const empResult = await query(
      'SELECT id, company_id FROM employees WHERE user_id = $1',
      [req.user.id],
    );
    if (empResult.rows.length === 0) return res.status(404).json({ message: 'Employee profile not found' });

    const emp = empResult.rows[0];
    const result = await query(
      `SELECT pri.*,
         e.first_name, e.last_name, e.employee_code, e.pan_number, e.joining_date,
         d.name AS department_name, dg.title AS designation_title,
         pc.cycle_month, pc.cycle_year, pc.period_start, pc.period_end, pc.payout_date,
         c.company_name, c.address, COALESCE(c.phone, c.tel_no) AS phone, COALESCE(c.email, c.company_email) AS company_email, COALESCE(c.logo_url, c.logo) AS logo_url,
         c.website, c.gst_number, c.company_seal_url, c.authorized_signature_url, c.payslip_footer,
         esa.payment_type,
         COALESCE(esa.bank_account, e.bank_account_number) AS emp_bank_account,
         COALESCE(esa.bank_ifsc, e.bank_ifsc) AS emp_bank_ifsc,
         COALESCE(esa.bank_name, e.bank_name) AS emp_bank_name,
         esa.ctc
       FROM payroll_run_items pri
       JOIN employees e ON pri.employee_id = e.id
       LEFT JOIN departments d ON e.department_id = d.id
       LEFT JOIN designations dg ON e.designation_id = dg.id
       JOIN payroll_cycles pc ON pri.cycle_id = pc.id
       JOIN companies c ON pri.company_id = c.id
       LEFT JOIN employee_salary_assignments esa ON pri.assignment_id = esa.id
       WHERE pri.id = $1 AND pri.employee_id = $2 AND pri.status IN ('approved','published','paid')`,
      [req.params.runItemId, emp.id],
    );

    if (result.rows.length === 0) return res.status(404).json({ message: 'Payslip not found' });

    // Fetch sanitized deduction breakdown ledger (no internal confidential admin audit notes)
    const ledgerRes = await query(
      `SELECT deduction_code, deduction_name, category, calculation_type,
              original_basis_amount, rate_or_value, units_or_occurrences, divisor,
              formula_text, explanation, calculated_amount, payroll_month, payroll_year
       FROM payroll_deduction_ledger
       WHERE run_item_id = $1 AND is_employer_only = false
       ORDER BY id ASC`,
      [req.params.runItemId],
    );

    res.json({ ...result.rows[0], deduction_ledger: ledgerRes.rows });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// HISTORY
// ─────────────────────────────────────────────────────────────────────────────

router.get('/history', authenticate, tenantIsolation, requireCompanyContext, async (req, res) => {
  const { month, year, employee_id, status, page = 1, limit = 50 } = req.query;
  const offset = (Number(page) - 1) * Number(limit);

  try {
    let whereClause = 'WHERE pri.company_id = $1';
    const params = [req.companyId];

    if (month) { params.push(month); whereClause += ` AND pc.cycle_month = $${params.length}`; }
    if (year)  { params.push(year);  whereClause += ` AND pc.cycle_year  = $${params.length}`; }
    if (employee_id) { params.push(employee_id); whereClause += ` AND pri.employee_id = $${params.length}`; }
    if (status)      { params.push(status);       whereClause += ` AND pri.status = $${params.length}`; }

    params.push(Number(limit)); params.push(offset);

    const result = await query(
      `SELECT pri.id, pri.gross_salary, pri.net_salary, pri.status, pri.present_days, pri.working_days,
         pri.incentive_total, pri.total_deductions, pri.late_penalty, pri.frozen_at,
         e.first_name, e.last_name, e.employee_code,
         pc.cycle_month, pc.cycle_year
       FROM payroll_run_items pri
       JOIN employees e ON pri.employee_id = e.id
       JOIN payroll_cycles pc ON pri.cycle_id = pc.id
       ${whereClause}
       ORDER BY pc.cycle_year DESC, pc.cycle_month DESC, e.first_name
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// AUDIT LOG
// ─────────────────────────────────────────────────────────────────────────────

router.get('/audit-logs', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  const { page = 1, limit = 50 } = req.query;
  const offset = (Number(page) - 1) * Number(limit);

  try {
    const result = await query(
      `SELECT pal.*, u.email AS user_email
       FROM payroll_audit_logs pal
       LEFT JOIN users u ON pal.user_id = u.id
       WHERE pal.company_id = $1
       ORDER BY pal.created_at DESC
       LIMIT $2 OFFSET $3`,
      [req.companyId, Number(limit), offset],
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// FORMULA VALIDATOR (utility endpoint)
// ─────────────────────────────────────────────────────────────────────────────

router.post('/validate-formula', authenticate, async (req, res) => {
  const { expression } = req.body;
  if (!expression) return res.status(400).json({ message: 'expression is required' });
  const result = validateFormula(expression);
  res.json(result);
});

// ─────────────────────────────────────────────────────────────────────────────
// BACKWARD-COMPATIBLE LEGACY ENDPOINTS
// (kept so existing frontend still works during migration)
// ─────────────────────────────────────────────────────────────────────────────

router.get('/salary-structure/:employeeId', authenticate, tenantIsolation, async (req, res) => {
  try {
    const result = await query(
      `SELECT * FROM salary_structures
       WHERE employee_id = $1 AND ($2::int IS NULL OR company_id = $2) AND is_active = true
       ORDER BY effective_from DESC LIMIT 1`,
      [req.params.employeeId, req.companyId],
    );
    res.json(result.rows[0] || null);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/salary-structure', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  const { employee_id, basic_salary, allowances, deductions, effective_from } = req.body;
  try {
    await query(
      'UPDATE salary_structures SET is_active = false WHERE employee_id = $1 AND company_id = $2',
      [employee_id, req.companyId],
    );
    const result = await query(
      `INSERT INTO salary_structures (employee_id, company_id, basic_salary, allowances, deductions, effective_from)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [employee_id, req.companyId, basic_salary, JSON.stringify(allowances), JSON.stringify(deductions), effective_from],
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/calculate', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  const { month, year, employee_id, incentive_amount = 0 } = req.body;
  try {
    const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
    const endDate   = new Date(year, month, 0).toISOString().split('T')[0];
    await autoMarkAbsent(req.companyId, employee_id || null, startDate, endDate);

    let empIds = [];
    if (employee_id) {
      empIds = [employee_id];
    } else {
      const r = await query('SELECT id FROM employees WHERE company_id = $1 AND status = $2', [req.companyId, 'active']);
      empIds = r.rows.map(e => e.id);
    }

    const results = [];
    for (const empId of empIds) {
      const salaryResult = await query('SELECT * FROM salary_structures WHERE employee_id = $1 AND is_active = true LIMIT 1', [empId]);
      if (!salaryResult.rows.length) continue;
      const salary = salaryResult.rows[0];

      const attResult = await query(
        `SELECT COUNT(*) FILTER (
                  WHERE status IN ('present', 'on_duty', 'holiday')
                     OR is_early_release = TRUE
                     OR work_date IN (SELECT holiday_date FROM holidays WHERE company_id = $4 AND holiday_date BETWEEN $5::date AND $6::date)
                ) AS present_days,
                COUNT(*) FILTER (
                  WHERE status = 'absent'
                    AND COALESCE(is_early_release, FALSE) = FALSE
                    AND work_date NOT IN (SELECT holiday_date FROM holidays WHERE company_id = $4 AND holiday_date BETWEEN $5::date AND $6::date)
                ) AS absent_days,
                COUNT(*) FILTER (WHERE status = 'on_leave') AS leave_days,
                COALESCE(SUM(late_minutes) FILTER (
                  WHERE work_date NOT IN (SELECT holiday_date FROM holidays WHERE company_id = $4 AND holiday_date BETWEEN $5::date AND $6::date)
                ), 0) AS total_late_minutes,
                COALESCE(SUM(early_leave_minutes) FILTER (
                  WHERE COALESCE(is_early_release, FALSE) = FALSE
                    AND work_date NOT IN (SELECT holiday_date FROM holidays WHERE company_id = $4 AND holiday_date BETWEEN $5::date AND $6::date)
                ), 0) AS total_early_leave_minutes
         FROM attendance_records
         WHERE employee_id = $1 AND EXTRACT(MONTH FROM work_date) = $2 AND EXTRACT(YEAR FROM work_date) = $3`,
        [empId, month, year, req.companyId, startDate, endDate],
      );
      const att = attResult.rows[0];

      // Declared company holidays without attendance records are still credited as Full Day Present
      const extraHolidaysRes = await query(
        `SELECT COUNT(*)::int AS holiday_days
         FROM holidays h
         WHERE h.company_id = $1
           AND h.holiday_date BETWEEN $2::date AND $3::date
           AND NOT EXISTS (
             SELECT 1 FROM attendance_records ar
             WHERE ar.employee_id = $4 AND ar.work_date = h.holiday_date
           )`,
        [req.companyId, startDate, endDate, empId],
      );
      const unrecordedHolidays = Number(extraHolidaysRes.rows[0]?.holiday_days || 0);

      const shiftResult = await query(
        `SELECT s.late_penalty_per_minute, s.early_leave_penalty_per_minute
         FROM employee_shifts es JOIN shifts s ON es.shift_id = s.id
         WHERE es.employee_id = $1 AND (es.effective_to IS NULL OR es.effective_to >= CURRENT_DATE) LIMIT 1`,
        [empId],
      );
      const shift = shiftResult.rows[0] ?? { late_penalty_per_minute: 0, early_leave_penalty_per_minute: 0 };

      const workingDaysResult = await query('SELECT working_days_rule FROM payroll_settings WHERE company_id = $1', [req.companyId]);
      const workingDays = workingDaysResult.rows[0]?.working_days_rule ?? 26;

      const basicSalary       = parseFloat(salary.basic_salary);
      const allowances        = salary.allowances || {};
      const deductions        = salary.deductions || {};
      const totalAllowances   = Object.values(allowances).reduce((s, v) => s + parseFloat(v || 0), 0);
      const totalDeductions   = Object.values(deductions).reduce((s, v) => s + parseFloat(v || 0), 0);

      const incResult = await query(
        `SELECT COALESCE(SUM(incentive_amount),0) AS total FROM incentive_submissions
         WHERE employee_id=$1 AND company_id=$2 AND status='approved'
           AND COALESCE(performance_month, EXTRACT(MONTH FROM submitted_at)::int)=$3
           AND COALESCE(performance_year, EXTRACT(YEAR FROM submitted_at)::int)=$4`,
        [empId, req.companyId, month, year],
      );
      const incentives = Number(incResult.rows[0]?.total ?? 0) + Number(incentive_amount);

      const tierResult = await query(
        `SELECT min_sales_amount, target_total_salary FROM company_sales_target_tiers
         WHERE company_id=$1 AND is_active=TRUE AND min_sales_amount <= $2
         ORDER BY min_sales_amount DESC LIMIT 1`,
        [req.companyId, 0],
      );
      const targetTotalSalary = Number(tierResult.rows[0]?.target_total_salary ?? 0);
      const extraIncome       = Math.max(0, targetTotalSalary - basicSalary);

      const presentDays        = Number(att.present_days ?? 0) + unrecordedHolidays;
      const latePenalties      = parseFloat(shift.late_penalty_per_minute) * parseInt(att.total_late_minutes || 0);
      const earlyLeavePenalties = parseFloat(shift.early_leave_penalty_per_minute) * parseInt(att.total_early_leave_minutes || 0);
      const proratedBasic      = (basicSalary / workingDays) * presentDays;
      const proratedExtra      = (extraIncome  / workingDays) * presentDays;
      const grossSalary        = proratedBasic + proratedExtra + totalAllowances + incentives;
      const netSalary          = grossSalary - totalDeductions - latePenalties - earlyLeavePenalties;

      const payrollResult = await query(
        `INSERT INTO payroll_calculations (
           employee_id, company_id, month, year, basic_salary, total_allowances, total_deductions,
           late_penalties, early_leave_penalties, sales_total, target_total_salary, extra_income,
           incentives, gross_salary, net_salary, working_days, present_days, absent_days, leave_days,
           status, processed_by, processed_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'processed',$20,NOW())
         ON CONFLICT (employee_id, month, year) DO UPDATE SET
           basic_salary=EXCLUDED.basic_salary, total_allowances=EXCLUDED.total_allowances,
           total_deductions=EXCLUDED.total_deductions, late_penalties=EXCLUDED.late_penalties,
           early_leave_penalties=EXCLUDED.early_leave_penalties, sales_total=EXCLUDED.sales_total,
           target_total_salary=EXCLUDED.target_total_salary, extra_income=EXCLUDED.extra_income,
           incentives=EXCLUDED.incentives, gross_salary=EXCLUDED.gross_salary, net_salary=EXCLUDED.net_salary,
           working_days=EXCLUDED.working_days, present_days=EXCLUDED.present_days,
           absent_days=EXCLUDED.absent_days, leave_days=EXCLUDED.leave_days,
           processed_by=EXCLUDED.processed_by, processed_at=NOW()
         RETURNING *`,
        [empId, req.companyId, month, year, basicSalary, totalAllowances, totalDeductions,
         latePenalties, earlyLeavePenalties, 0, targetTotalSalary, extraIncome,
         incentives, grossSalary, netSalary, workingDays,
         presentDays, att.absent_days, att.leave_days, req.user.id],
      );
      results.push(payrollResult.rows[0]);
    }

    res.json({ message: 'Payroll calculated successfully', count: results.length, data: results });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/credit', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  const { month, year, employee_id, note } = req.body;
  if (!month || !year || !employee_id) return res.status(400).json({ message: 'month, year, employee_id required' });

  try {
    const payResult = await query(
      `SELECT pc.*, e.first_name, e.last_name, u.email
       FROM payroll_calculations pc JOIN employees e ON pc.employee_id = e.id JOIN users u ON e.user_id = u.id
       WHERE pc.employee_id = $1 AND pc.month = $2 AND pc.year = $3 AND pc.company_id = $4`,
      [employee_id, month, year, req.companyId],
    );
    if (!payResult.rows.length) return res.status(404).json({ message: 'Payroll record not found' });
    const payroll = payResult.rows[0];

    await query("UPDATE payroll_calculations SET status = 'paid', processed_at = NOW() WHERE id = $1", [payroll.id]);
    try {
      await sendEmail({
        to: payroll.email,
        subject: `Salary credited for ${month}/${year}`,
        text: `Hello ${payroll.first_name},\n\nYour salary for ${month}/${year} has been credited. Net: ₹${payroll.net_salary}.\n${note ? `Note: ${note}\n` : ''}\nThank you!\nAttendify`,
      });
    } catch (e) { console.error('Email failed:', e.message); }

    res.json({ message: 'Salary marked as paid', payroll_id: payroll.id });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/records', authenticate, tenantIsolation, async (req, res) => {
  const { month, year, employee_id } = req.query;
  try {
    let q = `SELECT pc.*, e.first_name, e.last_name, e.employee_code
             FROM payroll_calculations pc JOIN employees e ON pc.employee_id = e.id
             WHERE ($1::int IS NULL OR pc.company_id = $1)`;
    const params = [req.companyId];
    if (month)       { params.push(month);       q += ` AND pc.month = $${params.length}`; }
    if (year)        { params.push(year);         q += ` AND pc.year = $${params.length}`; }
    if (employee_id) { params.push(employee_id);  q += ` AND pc.employee_id = $${params.length}`; }
    q += ' ORDER BY pc.year DESC, pc.month DESC, e.first_name';
    const result = await query(q, params);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/payslips', authenticate, tenantIsolation, async (req, res) => {
  try {
    const empResult = await query('SELECT id FROM employees WHERE user_id = $1', [req.user.id]);
    if (!empResult.rows.length) return res.status(404).json({ message: 'Employee profile not found' });
    const result = await query(
      `SELECT ps.*, pc.month, pc.year, pc.net_salary
       FROM payslips ps JOIN payroll_calculations pc ON ps.payroll_id = pc.id
       WHERE ps.employee_id = $1 ORDER BY pc.year DESC, pc.month DESC`,
      [empResult.rows[0].id],
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/payslips/:payrollId', authenticate, authorize('company_admin', 'super_admin'), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const payrollResult = await query(
      'SELECT * FROM payroll_calculations WHERE id = $1 AND ($2::int IS NULL OR company_id = $2)',
      [req.params.payrollId, req.companyId],
    );
    if (!payrollResult.rows.length) return res.status(404).json({ message: 'Payroll record not found' });
    const payroll = payrollResult.rows[0];

    const existing = await query('SELECT * FROM payslips WHERE payroll_id = $1', [payroll.id]);
    if (existing.rows.length) return res.json(existing.rows[0]);

    const payslipUrl = `/payslips/${payroll.id}.pdf`;
    const result = await query(
      'INSERT INTO payslips (payroll_id, employee_id, company_id, payslip_url) VALUES ($1,$2,$3,$4) RETURNING *',
      [payroll.id, payroll.employee_id, req.companyId, payslipUrl],
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// EMPLOYEE LOANS & SALARY ADVANCES (Phase 8)
// ─────────────────────────────────────────────────────────────────────────────

router.get('/loans', authenticate, authorize(...ROLE_GROUPS.PAYROLL_VIEWERS), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const result = await query(
      `SELECT l.*, e.first_name, e.last_name, e.employee_code, d.name AS department_name
       FROM employee_loans l
       JOIN employees e ON l.employee_id = e.id
       LEFT JOIN departments d ON e.department_id = d.id
       WHERE l.company_id = $1
       ORDER BY CASE l.status WHEN 'active' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END, l.created_at DESC`,
      [req.companyId],
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/loans', authenticate, authorize(...ROLE_GROUPS.PAYROLL_OPERATORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const {
    employee_id, loan_reference, loan_type = 'personal',
    principal_amount, interest_rate = 0, emi_count, emi_amount,
    loan_start_date, recovery_start_month, recovery_start_year,
    recovery_end_month = null, recovery_end_year = null, notes = '',
  } = req.body;

  if (!employee_id || !principal_amount || !emi_count || !loan_start_date || !recovery_start_month || !recovery_start_year) {
    return res.status(400).json({ message: 'employee_id, principal_amount, emi_count, loan_start_date, recovery_start_month, recovery_start_year are required.' });
  }

  const principal = roundMoney(principal_amount);
  const rate = Number(interest_rate || 0);
  const count = Math.max(1, Number(emi_count));
  const totalRepayable = roundMoney(principal + (principal * (rate / 100)));
  const computedEmi = emi_amount && Number(emi_amount) > 0 ? roundMoney(emi_amount) : roundMoney(totalRepayable / count);

  try {
    const ref = loan_reference || `LN-${Date.now().toString().slice(-6)}`;
    const result = await query(
      `INSERT INTO employee_loans (
         company_id, employee_id, loan_reference, loan_type, principal_amount, interest_rate,
         total_repayable, emi_amount, emi_count, paid_emis, outstanding_balance,
         loan_start_date, recovery_start_month, recovery_start_year,
         recovery_end_month, recovery_end_year, status, notes, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,$7,$10,$11,$12,$13,$14,'active',$15,$16)
       RETURNING *`,
      [
        req.companyId, employee_id, ref, loan_type, principal, rate,
        totalRepayable, computedEmi, count, loan_start_date,
        Number(recovery_start_month), Number(recovery_start_year),
        recovery_end_month ? Number(recovery_end_month) : null,
        recovery_end_year ? Number(recovery_end_year) : null,
        notes, req.user.id,
      ],
    );
    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'loan_created', entityType: 'employee_loan', entityId: result.rows[0].id,
      newValues: result.rows[0], ...getRequestMeta(req),
    });
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.put('/loans/:id', authenticate, authorize(...ROLE_GROUPS.PAYROLL_OPERATORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const { action, emi_amount, notes, closure_amount } = req.body;
  try {
    const curRes = await query('SELECT * FROM employee_loans WHERE id = $1 AND company_id = $2', [req.params.id, req.companyId]);
    if (!curRes.rows.length) return res.status(404).json({ message: 'Loan not found' });
    const loan = curRes.rows[0];

    let nextStatus = loan.status;
    let nextBalance = Number(loan.outstanding_balance);
    if (action === 'pause') nextStatus = 'paused';
    else if (action === 'resume') nextStatus = nextBalance > 0 ? 'active' : 'closed';
    else if (action === 'cancel') nextStatus = 'cancelled';
    else if (action === 'early_closure') {
      const paid = closure_amount != null ? Math.min(nextBalance, roundMoney(closure_amount)) : nextBalance;
      await query(
        `INSERT INTO loan_repayments (company_id, loan_id, employee_id, amount, repayment_type, status, notes, created_by)
         VALUES ($1,$2,$3,$4,'early_closure','deducted',$5,$6)`,
        [req.companyId, loan.id, loan.employee_id, paid, notes || 'Early loan closure settlement', req.user.id],
      );
      nextBalance = Math.max(0, roundMoney(nextBalance - paid));
      nextStatus = nextBalance <= 0 ? 'closed' : loan.status;
    }

    const updated = await query(
      `UPDATE employee_loans
       SET status = $1,
           outstanding_balance = $2,
           emi_amount = COALESCE($3, emi_amount),
           notes = COALESCE($4, notes),
           updated_at = now()
       WHERE id = $5 AND company_id = $6 RETURNING *`,
      [nextStatus, nextBalance, emi_amount ?? null, notes ?? null, req.params.id, req.companyId],
    );
    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: `loan_${action || 'updated'}`, entityType: 'employee_loan', entityId: loan.id,
      oldValues: loan, newValues: updated.rows[0], ...getRequestMeta(req),
    });
    res.json(updated.rows[0]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/loans/:id/repayments', authenticate, authorize(...ROLE_GROUPS.PAYROLL_VIEWERS), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const result = await query(
      `SELECT lr.*, pc.cycle_month, pc.cycle_year
       FROM loan_repayments lr
       LEFT JOIN payroll_cycles pc ON lr.cycle_id = pc.id
       WHERE lr.loan_id = $1 AND lr.company_id = $2
       ORDER BY lr.created_at DESC`,
      [req.params.id, req.companyId],
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/advances', authenticate, authorize(...ROLE_GROUPS.PAYROLL_VIEWERS), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const result = await query(
      `SELECT sa.*, e.first_name, e.last_name, e.employee_code
       FROM salary_advances sa
       JOIN employees e ON sa.employee_id = e.id
       WHERE sa.company_id = $1
       ORDER BY CASE sa.status WHEN 'active' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END, sa.created_at DESC`,
      [req.companyId],
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/advances', authenticate, authorize(...ROLE_GROUPS.PAYROLL_OPERATORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const {
    employee_id, advance_reference, advance_amount, approval_date,
    recovery_schedule = 'single', installment_amount,
    recovery_start_month, recovery_start_year, notes = '',
  } = req.body;

  if (!employee_id || !advance_amount || !approval_date || !recovery_start_month || !recovery_start_year) {
    return res.status(400).json({ message: 'employee_id, advance_amount, approval_date, recovery_start_month, recovery_start_year are required.' });
  }
  const amt = roundMoney(advance_amount);
  const instAmt = recovery_schedule === 'single'
    ? amt
    : roundMoney(installment_amount && Number(installment_amount) > 0 ? installment_amount : amt);

  try {
    const ref = advance_reference || `ADV-${Date.now().toString().slice(-6)}`;
    const result = await query(
      `INSERT INTO salary_advances (
         company_id, employee_id, advance_reference, advance_amount, approval_date,
         recovery_schedule, installment_amount, outstanding_amount,
         recovery_start_month, recovery_start_year, status, notes, approved_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$4,$8,$9,'active',$10,$11) RETURNING *`,
      [req.companyId, employee_id, ref, amt, approval_date, recovery_schedule, instAmt, Number(recovery_start_month), Number(recovery_start_year), notes, req.user.id],
    );
    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'advance_created', entityType: 'salary_advance', entityId: result.rows[0].id,
      newValues: result.rows[0], ...getRequestMeta(req),
    });
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.put('/advances/:id', authenticate, authorize(...ROLE_GROUPS.PAYROLL_OPERATORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const { action, installment_amount, notes } = req.body;
  try {
    const cur = await query('SELECT * FROM salary_advances WHERE id = $1 AND company_id = $2', [req.params.id, req.companyId]);
    if (!cur.rows.length) return res.status(404).json({ message: 'Salary advance not found' });
    const adv = cur.rows[0];
    let nextStatus = adv.status;
    let nextOutstanding = Number(adv.outstanding_amount);
    if (action === 'pause') nextStatus = 'paused';
    else if (action === 'resume') nextStatus = nextOutstanding > 0 ? 'active' : 'recovered';
    else if (action === 'cancel') nextStatus = 'cancelled';
    else if (action === 'mark_recovered') { nextOutstanding = 0; nextStatus = 'recovered'; }

    const updated = await query(
      `UPDATE salary_advances
       SET status = $1, outstanding_amount = $2, installment_amount = COALESCE($3, installment_amount),
           notes = COALESCE($4, notes), updated_at = now()
       WHERE id = $5 AND company_id = $6 RETURNING *`,
      [nextStatus, nextOutstanding, installment_amount ?? null, notes ?? null, req.params.id, req.companyId],
    );
    res.json(updated.rows[0]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// STATUTORY SETTINGS & EMPLOYEE TAX DECLARATIONS (Phase 9)
// ─────────────────────────────────────────────────────────────────────────────

router.get('/statutory-settings', authenticate, authorize(...ROLE_GROUPS.PAYROLL_VIEWERS), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const result = await query('SELECT * FROM company_statutory_settings WHERE company_id = $1', [req.companyId]);
    const row = result.rows[0] || {
      company_id: req.companyId,
      pf_enabled: false, pf_employee_rate: 12, pf_employer_rate: 12, pf_wage_ceiling: 15000, pf_cap_at_ceiling: true, pf_salary_basis: 'basic', pf_effective_from: '2024-04-01',
      esi_enabled: false, esi_employee_rate: 0.75, esi_employer_rate: 3.25, esi_wage_threshold: 21000, esi_salary_basis: 'gross', esi_effective_from: '2024-04-01',
      pt_enabled: false, pt_state: 'Maharashtra', pt_slabs: STATE_PT_SLABS.Maharashtra, pt_effective_from: '2024-04-01',
      tds_enabled: false, tds_default_regime: 'new', tds_standard_deduction_new: 75000, tds_standard_deduction_old: 50000, tds_cess_rate: 4, tds_effective_from: '2024-04-01',
    };
    res.json({ ...row, state_presets: STATE_PT_SLABS });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.put('/statutory-settings', authenticate, authorize(...ROLE_GROUPS.ALL_POLICY_EDITORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const errMsg = validateStatutoryConfig(req.body);
  if (errMsg) return res.status(400).json({ message: errMsg });

  const s = req.body;
  try {
    const result = await query(
      `INSERT INTO company_statutory_settings (
         company_id, pf_enabled, pf_employee_rate, pf_employer_rate, pf_wage_ceiling, pf_cap_at_ceiling, pf_salary_basis, pf_effective_from,
         esi_enabled, esi_employee_rate, esi_employer_rate, esi_wage_threshold, esi_salary_basis, esi_effective_from,
         pt_enabled, pt_state, pt_slabs, pt_effective_from,
         tds_enabled, tds_default_regime, tds_standard_deduction_new, tds_standard_deduction_old, tds_cess_rate, tds_effective_from,
         updated_by, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,now())
       ON CONFLICT (company_id) DO UPDATE SET
         pf_enabled = EXCLUDED.pf_enabled, pf_employee_rate = EXCLUDED.pf_employee_rate, pf_employer_rate = EXCLUDED.pf_employer_rate,
         pf_wage_ceiling = EXCLUDED.pf_wage_ceiling, pf_cap_at_ceiling = EXCLUDED.pf_cap_at_ceiling, pf_salary_basis = EXCLUDED.pf_salary_basis, pf_effective_from = EXCLUDED.pf_effective_from,
         esi_enabled = EXCLUDED.esi_enabled, esi_employee_rate = EXCLUDED.esi_employee_rate, esi_employer_rate = EXCLUDED.esi_employer_rate,
         esi_wage_threshold = EXCLUDED.esi_wage_threshold, esi_salary_basis = EXCLUDED.esi_salary_basis, esi_effective_from = EXCLUDED.esi_effective_from,
         pt_enabled = EXCLUDED.pt_enabled, pt_state = EXCLUDED.pt_state, pt_slabs = EXCLUDED.pt_slabs, pt_effective_from = EXCLUDED.pt_effective_from,
         tds_enabled = EXCLUDED.tds_enabled, tds_default_regime = EXCLUDED.tds_default_regime,
         tds_standard_deduction_new = EXCLUDED.tds_standard_deduction_new, tds_standard_deduction_old = EXCLUDED.tds_standard_deduction_old,
         tds_cess_rate = EXCLUDED.tds_cess_rate, tds_effective_from = EXCLUDED.tds_effective_from,
         updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING *`,
      [
        req.companyId,
        Boolean(s.pf_enabled), Number(s.pf_employee_rate ?? 12), Number(s.pf_employer_rate ?? 12), Number(s.pf_wage_ceiling ?? 15000), s.pf_cap_at_ceiling !== false, s.pf_salary_basis || 'basic', s.pf_effective_from || '2024-04-01',
        Boolean(s.esi_enabled), Number(s.esi_employee_rate ?? 0.75), Number(s.esi_employer_rate ?? 3.25), Number(s.esi_wage_threshold ?? 21000), s.esi_salary_basis || 'gross', s.esi_effective_from || '2024-04-01',
        Boolean(s.pt_enabled), s.pt_state || 'Maharashtra', JSON.stringify(s.pt_slabs || STATE_PT_SLABS[s.pt_state] || []), s.pt_effective_from || '2024-04-01',
        Boolean(s.tds_enabled), s.tds_default_regime || 'new', Number(s.tds_standard_deduction_new ?? 75000), Number(s.tds_standard_deduction_old ?? 50000), Number(s.tds_cess_rate ?? 4), s.tds_effective_from || '2024-04-01',
        req.user.id,
      ],
    );
    await writePayrollAudit({
      companyId: req.companyId, userId: req.user.id,
      action: 'statutory_settings_updated', entityType: 'company_statutory_settings',
      newValues: result.rows[0], ...getRequestMeta(req),
    });
    res.json({ ...result.rows[0], state_presets: STATE_PT_SLABS });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/tax-declarations', authenticate, authorize(...ROLE_GROUPS.PAYROLL_VIEWERS), tenantIsolation, requireCompanyContext, async (req, res) => {
  try {
    const result = await query(
      `SELECT td.*, e.first_name, e.last_name, e.employee_code
       FROM employee_tax_declarations td
       JOIN employees e ON td.employee_id = e.id
       WHERE td.company_id = $1
       ORDER BY td.financial_year DESC, e.first_name ASC`,
      [req.companyId],
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/tax-declarations', authenticate, authorize(...ROLE_GROUPS.PAYROLL_OPERATORS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const {
    employee_id, financial_year = '2026-27', tax_regime = 'new',
    section_80c = 0, section_80d = 0, hra_exemption = 0,
    other_exemptions = 0, previous_employer_income = 0, previous_tds_paid = 0, is_verified = false,
  } = req.body;
  if (!employee_id || !financial_year) return res.status(400).json({ message: 'employee_id and financial_year are required' });

  try {
    const result = await query(
      `INSERT INTO employee_tax_declarations (
         company_id, employee_id, financial_year, tax_regime,
         section_80c, section_80d, hra_exemption, other_exemptions,
         previous_employer_income, previous_tds_paid, is_verified, updated_by, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now())
       ON CONFLICT (employee_id, financial_year) DO UPDATE SET
         tax_regime = EXCLUDED.tax_regime, section_80c = EXCLUDED.section_80c, section_80d = EXCLUDED.section_80d,
         hra_exemption = EXCLUDED.hra_exemption, other_exemptions = EXCLUDED.other_exemptions,
         previous_employer_income = EXCLUDED.previous_employer_income, previous_tds_paid = EXCLUDED.previous_tds_paid,
         is_verified = EXCLUDED.is_verified, updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING *`,
      [
        req.companyId, employee_id, financial_year, tax_regime,
        Number(section_80c || 0), Number(section_80d || 0), Number(hra_exemption || 0),
        Number(other_exemptions || 0), Number(previous_employer_income || 0), Number(previous_tds_paid || 0),
        Boolean(is_verified), req.user.id,
      ],
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PAYROLL PREVIEW & WHAT-IF DEDUCTION SIMULATOR (Phase 11 — Non-Mutating!)
// ─────────────────────────────────────────────────────────────────────────────

router.post('/preview-simulation', authenticate, authorize(...ROLE_GROUPS.PAYROLL_VIEWERS), tenantIsolation, requireCompanyContext, async (req, res) => {
  const {
    cycle_month, cycle_year, employee_id, department_id,
    policy_overrides = null,
  } = req.body;

  const month = Number(cycle_month || new Date().getMonth() + 1);
  const year = Number(cycle_year || new Date().getFullYear());
  const periodStart = `${year}-${String(month).padStart(2, '0')}-01`;
  const lastDay = new Date(year, month, 0).getDate();
  const periodEnd = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

  try {
    const params = [req.companyId];
    let filterSql = '';
    if (employee_id) {
      params.push(Number(employee_id));
      filterSql += ` AND e.id = $${params.length}`;
    }
    if (department_id) {
      params.push(Number(department_id));
      filterSql += ` AND e.department_id = $${params.length}`;
    }

    const empRes = await query(
      `SELECT e.id, e.first_name, e.last_name, e.employee_code, d.name AS department_name
       FROM employees e
       LEFT JOIN departments d ON e.department_id = d.id
       WHERE e.company_id = $1 AND e.status = 'active' AND e.deleted_at IS NULL
         ${filterSql}
       ORDER BY e.first_name ASC
       LIMIT 100`,
      params,
    );

    const previews = [];
    for (const emp of empRes.rows) {
      const baseline = await calculateEmployeePayroll({
        employeeId: emp.id,
        companyId: req.companyId,
        periodStart,
        periodEnd,
      });
      if (!baseline.success) continue;

      let simulated = baseline;
      if (policy_overrides && Object.keys(policy_overrides).length > 0) {
        simulated = await calculateEmployeePayroll({
          employeeId: emp.id,
          companyId: req.companyId,
          periodStart,
          periodEnd,
          simulationOverrides: policy_overrides,
        });
      }

      previews.push({
        employee_id: emp.id,
        employee_name: `${emp.first_name} ${emp.last_name}`,
        employee_code: emp.employee_code,
        department_name: emp.department_name || 'General',
        baseline: {
          total_earnings: baseline.total_earnings,
          total_deductions: baseline.total_deductions,
          net_salary: baseline.net_salary,
          deductions_snapshot: baseline.deductions_snapshot,
          employer_contributions_snapshot: baseline.employer_contributions_snapshot,
          reconciliation_snapshot: baseline.reconciliation_snapshot,
          earnings_snapshot: baseline.earnings_snapshot,
        },
        simulated: {
          total_earnings: simulated.total_earnings,
          total_deductions: simulated.total_deductions,
          net_salary: simulated.net_salary,
          deductions_snapshot: simulated.deductions_snapshot,
          employer_contributions_snapshot: simulated.employer_contributions_snapshot,
          reconciliation_snapshot: simulated.reconciliation_snapshot,
          earnings_snapshot: simulated.earnings_snapshot,
        },
        net_delta: roundMoney(simulated.net_salary - baseline.net_salary),
        deduction_delta: roundMoney(simulated.total_deductions - baseline.total_deductions),
      });
    }

    res.json({
      period_start: periodStart,
      period_end: periodEnd,
      cycle_month: month,
      cycle_year: year,
      count: previews.length,
      previews,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

export default router;
