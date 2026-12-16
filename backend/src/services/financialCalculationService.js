/**
 * financialCalculationService.js
 * ----------------------------------------------------------------------
 * Authoritative financial calculation service for Attendify HRMS.
 *
 * Rules:
 *  1. Sales Statistics MUST represent genuine sales transactions only.
 *  2. Incentive amounts must NEVER be added to sales, revenue, or sales totals.
 *  3. Incentives are calculated separately using the admin-configured policy.
 *  4. Admin-configured percentage / slabs is the SINGLE SOURCE OF TRUTH.
 *  5. Performance period is strictly the month & year of original performance/submission,
 *     regardless of approval date. Approving a previous month's claim in a later month
 *     must NEVER reattribute the incentive to the approval month.
 *  6. Approval actions are idempotent.
 */

import { query } from '../db.js';
import {
  calculateIncentiveFromRules,
  defaultIncentiveRulesConfigV1,
  calculateSalesContributionFromRules,
  getApplicableRulePercentage,
} from '../utils/incentive_rules.js';

export const roundMoney = (value) => Math.round(Number(value || 0) * 100) / 100;

export function resolveEffectiveSubmissionSalesContribution(row, config) {
  const { rule_percentage, sales_contribution } = calculateSalesContributionFromRules({
    config,
    productName: row.product_name,
    smsQuantity: row.sms_quantity,
    rate: row.rate,
    price: row.price,
    packageType: row.package_type,
  });
  return {
    rule_percentage,
    sales_contribution: rule_percentage > 0 ? roundMoney(sales_contribution) : roundMoney(row.price),
  };
}

export {
  calculateSalesContributionFromRules,
  getApplicableRulePercentage,
} from '../utils/incentive_rules.js';

/**
 * Fetch company-configured incentive rules from database
 */
export async function getCompanyIncentiveRules(companyId) {
  try {
    const result = await query(
      `SELECT config
       FROM company_incentive_rules
       WHERE company_id = $1::int
         AND is_active = TRUE
       ORDER BY updated_at DESC, id DESC
       LIMIT 1`,
      [companyId],
    );
    return result.rows[0]?.config || defaultIncentiveRulesConfigV1();
  } catch (error) {
    console.error('Failed to fetch incentive rules:', error.message);
    return defaultIncentiveRulesConfigV1();
  }
}

/**
 * Calculate incentive for a sale transaction based on admin rules
 */
export function calculateIncentiveForSale({
  config,
  productName,
  smsQuantity,
  rate,
  price,
  packageType = 'new',
}) {
  const priceNum = roundMoney(price);
  if (!Number.isFinite(priceNum) || priceNum <= 0) {
    return 0;
  }

  // 1. If rules config provides rule-based calculation (slabs, product percent, flat)
  const ruleResult = calculateIncentiveFromRules({
    config,
    productName,
    smsQuantity,
    rate,
    price: priceNum,
    packageType,
  });

  if (ruleResult !== null && ruleResult !== undefined && Number.isFinite(ruleResult)) {
    return roundMoney(ruleResult);
  }

  // 2. Check for company-level default incentive percentage
  const defaultPct = Number(config?.default_incentive_percentage ?? config?.incentive_percentage);
  if (Number.isFinite(defaultPct) && defaultPct >= 0) {
    let incentive = (priceNum * defaultPct) / 100;
    if (String(packageType).toLowerCase() === 'renew') {
      const mult = Number(config?.renewal_multiplier ?? 0.5);
      incentive *= Number.isFinite(mult) ? mult : 0.5;
    }
    return roundMoney(incentive);
  }

  return 0;
}

/**
 * Authoritative Performance Statistics Calculation
 *
 * Guaranteed invariants:
 * - Sales Statistics = genuine qualifying sales only
 * - Incentive Statistics = calculated incentives only
 * - Grouped strictly by performance period (performance_month & performance_year)
 */
export async function getPerformanceStatistics({ companyId, employeeId = null, month, year }) {
  const targetMonth = Number(month);
  const targetYear = Number(year);
  const config = await getCompanyIncentiveRules(companyId);

  // If no employee specified, return company/team breakdown for all relevant employees
  if (!employeeId) {
    const submissionsResult = await query(
      `SELECT
         s.id,
         s.employee_id,
         s.product_name,
         s.sms_quantity,
         s.rate,
         s.price,
         s.price_gross,
         s.package_type,
         s.incentive_amount,
         e.id AS emp_id,
         e.first_name,
         e.last_name,
         e.employee_code,
         e.status AS employment_status
       FROM employees e
       LEFT JOIN incentive_submissions s
         ON s.employee_id = e.id
        AND s.company_id = e.company_id
        AND s.status = 'approved'
        AND COALESCE(s.performance_month, EXTRACT(MONTH FROM s.submitted_at)::int) = $2
        AND COALESCE(s.performance_year, EXTRACT(YEAR FROM s.submitted_at)::int) = $3
       WHERE e.company_id = $1::int
         AND (e.deleted_at IS NULL OR s.id IS NOT NULL)
       ORDER BY e.first_name ASC`,
      [companyId, targetMonth, targetYear],
    );

    const empMap = new Map();
    for (const row of submissionsResult.rows) {
      if (!empMap.has(row.emp_id)) {
        empMap.set(row.emp_id, {
          employee_id: row.emp_id,
          first_name: row.first_name,
          last_name: row.last_name,
          employee_code: row.employee_code,
          employment_status: row.employment_status,
          clients_total: 0,
          sales_total: 0,
          sales_gross_total: 0,
          transaction_amount_total: 0,
          incentives_total: 0,
          new_count: 0,
          renew_count: 0,
        });
      }

      if (row.id) {
        const emp = empMap.get(row.emp_id);
        const { sales_contribution } = resolveEffectiveSubmissionSalesContribution(row, config);

        const netPrice = roundMoney(row.price);
        const grossPrice = roundMoney(row.price_gross || row.price);

        emp.clients_total += 1;
        emp.sales_total = roundMoney(emp.sales_total + sales_contribution);
        emp.sales_gross_total = roundMoney(emp.sales_gross_total + grossPrice);
        emp.transaction_amount_total = roundMoney(emp.transaction_amount_total + netPrice);
        emp.incentives_total = roundMoney(emp.incentives_total + roundMoney(row.incentive_amount));
        if (String(row.package_type).toLowerCase() === 'renew') {
          emp.renew_count += 1;
        } else {
          emp.new_count += 1;
        }
      }
    }

    const employees = Array.from(empMap.values()).sort((a, b) => b.sales_total - a.sales_total);
    const orgSummary = employees.reduce(
      (acc, row) => {
        acc.clients_total += row.clients_total;
        acc.sales_total = roundMoney(acc.sales_total + row.sales_total);
        acc.sales_gross_total = roundMoney(acc.sales_gross_total + row.sales_gross_total);
        acc.transaction_amount_total = roundMoney(acc.transaction_amount_total + row.transaction_amount_total);
        acc.incentives_total = roundMoney(acc.incentives_total + row.incentives_total);
        acc.new_count += row.new_count;
        acc.renew_count += row.renew_count;
        return acc;
      },
      { clients_total: 0, sales_total: 0, sales_gross_total: 0, transaction_amount_total: 0, incentives_total: 0, new_count: 0, renew_count: 0 },
    );

    const orgBreakdownResult = await query(
      `SELECT
         status,
         COALESCE(SUM(incentive_amount), 0)::decimal(12,2) AS total_amount
       FROM incentive_submissions
       WHERE company_id = $1::int
         AND COALESCE(performance_month, EXTRACT(MONTH FROM submitted_at)::int) = $2
         AND COALESCE(performance_year, EXTRACT(YEAR FROM submitted_at)::int) = $3
       GROUP BY status`,
      [companyId, targetMonth, targetYear],
    );
    let orgPending = 0, orgApproved = 0, orgPaid = 0;
    for (const bRow of orgBreakdownResult.rows) {
      const bAmt = Number(bRow.total_amount || 0);
      const bStatus = String(bRow.status || '').toLowerCase();
      if (bStatus === 'pending') orgPending = roundMoney(orgPending + bAmt);
      else if (bStatus === 'approved') orgApproved = roundMoney(orgApproved + bAmt);
      else if (bStatus === 'paid') orgPaid = roundMoney(orgPaid + bAmt);
    }
    orgSummary.incentives_pending = orgPending;
    orgSummary.incentives_approved = orgApproved > 0 ? orgApproved : orgSummary.incentives_total;
    orgSummary.incentives_paid = orgPaid;
    orgSummary.incentives_earned = roundMoney(orgSummary.incentives_approved + orgPaid);
    orgSummary.incentives_estimated = roundMoney(orgPending + orgSummary.incentives_earned);

    return {
      month: targetMonth,
      year: targetYear,
      summary: orgSummary,
      employees,
    };
  }

  // Detailed Transactions for Single Employee
  const detailsResult = await query(
    `SELECT
       id,
       client_name,
       product_name,
       package_type,
       payment_mode,
       sms_quantity,
       rate,
       price,
       price_gross,
       gst_applied,
       incentive_amount,
       client_location,
       client_mobile_1,
       client_mobile_2,
       client_email,
       client_panel_username,
       client_panel_password,
       submitted_at,
       approved_at,
       COALESCE(performance_month, EXTRACT(MONTH FROM submitted_at)::int) AS performance_month,
       COALESCE(performance_year, EXTRACT(YEAR FROM submitted_at)::int) AS performance_year
     FROM incentive_submissions
     WHERE company_id = $1::int
       AND employee_id = $2::int
       AND status = 'approved'
       AND COALESCE(performance_month, EXTRACT(MONTH FROM submitted_at)::int) = $3
       AND COALESCE(performance_year, EXTRACT(YEAR FROM submitted_at)::int) = $4
     ORDER BY submitted_at DESC, id DESC`,
    [companyId, employeeId, targetMonth, targetYear],
  );

  let salesContributionTotal = 0;
  let transactionGrossTotal = 0;
  let transactionNetTotal = 0;
  let incentivesTotal = 0;
  let smsTotal = 0;
  let newCount = 0;
  let renewCount = 0;

  const paymentGroups = new Map();

  const detailsWithContribution = detailsResult.rows.map((row) => {
    const { rule_percentage, sales_contribution } = resolveEffectiveSubmissionSalesContribution(row, config);

    const netPrice = roundMoney(row.price);
    const grossPrice = roundMoney(row.price_gross || row.price);
    const incAmount = roundMoney(row.incentive_amount);

    salesContributionTotal = roundMoney(salesContributionTotal + sales_contribution);
    transactionNetTotal = roundMoney(transactionNetTotal + netPrice);
    transactionGrossTotal = roundMoney(transactionGrossTotal + grossPrice);
    incentivesTotal = roundMoney(incentivesTotal + incAmount);
    smsTotal += Number(row.sms_quantity || 0);

    if (String(row.package_type).toLowerCase() === 'renew') {
      renewCount += 1;
    } else {
      newCount += 1;
    }

    const rawMode = row.payment_mode !== null && row.payment_mode !== undefined ? String(row.payment_mode).trim() : '';
    const modeKey = rawMode.length > 0 ? rawMode : 'Unknown';

    if (!paymentGroups.has(modeKey)) {
      paymentGroups.set(modeKey, {
        payment_mode: modeKey,
        total: 0,
        transaction_total: 0,
        sales_contribution: 0,
        count: 0,
      });
    }
    const pGroup = paymentGroups.get(modeKey);
    pGroup.total = roundMoney(pGroup.total + netPrice);
    pGroup.transaction_total = roundMoney(pGroup.transaction_total + netPrice);
    pGroup.sales_contribution = roundMoney(pGroup.sales_contribution + sales_contribution);
    pGroup.count += 1;

    return {
      ...row,
      price: netPrice,
      price_gross: grossPrice,
      rule_percentage,
      sales_contribution,
    };
  });

  const payment_breakdown = Array.from(paymentGroups.values()).sort((a, b) => b.transaction_total - a.transaction_total);

  // Incentive breakdown by status (pending, approved, paid)
  const breakdownResult = await query(
    `SELECT
       status,
       COALESCE(SUM(incentive_amount), 0)::decimal(12,2) AS total_amount,
       COUNT(*)::int AS count
     FROM incentive_submissions
     WHERE company_id = $1::int
       AND employee_id = $2::int
       AND COALESCE(performance_month, EXTRACT(MONTH FROM submitted_at)::int) = $3
       AND COALESCE(performance_year, EXTRACT(YEAR FROM submitted_at)::int) = $4
     GROUP BY status`,
    [companyId, employeeId, targetMonth, targetYear],
  );

  let incPending = 0;
  let incApproved = 0;
  let incPaid = 0;

  for (const bRow of breakdownResult.rows) {
    const bAmt = Number(bRow.total_amount || 0);
    const bStatus = String(bRow.status || '').toLowerCase();
    if (bStatus === 'pending') incPending = roundMoney(incPending + bAmt);
    else if (bStatus === 'approved') incApproved = roundMoney(incApproved + bAmt);
    else if (bStatus === 'paid') incPaid = roundMoney(incPaid + bAmt);
  }

  const incEarned = roundMoney(incApproved + incPaid);
  const incEstimated = roundMoney(incPending + incApproved + incPaid);

  const summary = {
    clients_total: detailsResult.rows.length,
    sales_total: salesContributionTotal,
    sales_gross_total: transactionGrossTotal,
    transaction_amount_total: transactionNetTotal,
    incentives_total: incApproved > 0 ? incApproved : incentivesTotal,
    incentives_pending: incPending,
    incentives_approved: incApproved > 0 ? incApproved : incentivesTotal,
    incentives_paid: incPaid,
    incentives_earned: incEarned > 0 ? incEarned : incentivesTotal,
    incentives_estimated: incEstimated > 0 ? incEstimated : (incentivesTotal + incPending),
    sms_total: smsTotal,
    new_count: newCount,
    renew_count: renewCount,
  };

  // Target and salary tiers (target completion gates whether Target Salary bonus is unlocked)
  const targetEval = await evaluateEmployeeTargetBonus({
    companyId,
    employeeId,
    month: targetMonth,
    year: targetYear,
    salesTotal: salesContributionTotal,
    rulesConfig: config,
  });

  const target_sales_amount = targetEval.assigned_target !== null
    ? String(targetEval.assigned_target)
    : null;
  const targetSalesValue = targetEval.assigned_target;

  const tierAtTargetResult =
    targetSalesValue !== null && Number.isFinite(targetSalesValue)
      ? await query(
          `SELECT min_sales_amount, target_total_salary
           FROM company_sales_target_tiers
           WHERE company_id = $1::int
             AND is_active = TRUE
             AND min_sales_amount <= $2::decimal(12,2)
           ORDER BY min_sales_amount DESC
           LIMIT 1`,
          [companyId, targetSalesValue],
        )
      : { rows: [] };

  const employeeResult = await query(
    `SELECT id, first_name, last_name, employee_code, status
     FROM employees
     WHERE id = $1::int AND company_id = $2::int`,
    [employeeId, companyId],
  );

  return {
    month: targetMonth,
    year: targetYear,
    employee: employeeResult.rows[0] || { id: employeeId },
    target_sales_amount,
    target_reached: targetEval.target_reached,
    target_bonus: targetEval.target_bonus,
    tier_applied: targetEval.tier_applied,
    tier_at_target: tierAtTargetResult.rows[0] || null,
    summary,
    payment_breakdown,
    details: detailsWithContribution,
  };
}

/**
 * Performance History across multiple months
 * Grouped strictly by original performance month (performance_year & performance_month)
 */
export async function getPerformanceHistory({ companyId, employeeId, monthsBack = 6 }) {
  const safeMonths = Math.max(1, Math.min(36, Number(monthsBack) || 6));
  const config = await getCompanyIncentiveRules(companyId);

  const rowsResult = await query(
    `SELECT
       COALESCE(performance_year, EXTRACT(YEAR FROM submitted_at)::int) AS year,
       COALESCE(performance_month, EXTRACT(MONTH FROM submitted_at)::int) AS month,
       id,
       client_name,
       product_name,
       package_type,
       payment_mode,
       sms_quantity,
       rate,
       price,
       price_gross,
       gst_applied,
       incentive_amount,
       client_location,
       client_mobile_1,
       client_mobile_2,
       client_email,
       client_panel_username,
       client_panel_password,
       submitted_at,
       approved_at
     FROM incentive_submissions
     WHERE company_id = $1::int
       AND employee_id = $2::int
       AND status = 'approved'
       AND submitted_at >= (date_trunc('month', NOW()) - (($3::int - 1) * INTERVAL '1 month'))
     ORDER BY submitted_at DESC
     LIMIT 5000`,
    [companyId, employeeId, safeMonths],
  );

  const groupsMap = new Map();
  for (const row of rowsResult.rows) {
    const key = `${row.year}-${row.month}`;
    if (!groupsMap.has(key)) {
      groupsMap.set(key, {
        year: Number(row.year),
        month: Number(row.month),
        summary: {
          clients_total: 0,
          sales_total: 0,
          transaction_amount_total: 0,
          incentives_total: 0,
          sms_total: 0,
        },
        details: [],
      });
    }
    const group = groupsMap.get(key);
    const { rule_percentage, sales_contribution } = resolveEffectiveSubmissionSalesContribution(row, config);

    const netPrice = roundMoney(row.price);
    const grossPrice = roundMoney(row.price_gross || row.price);
    const incAmount = roundMoney(row.incentive_amount);

    group.details.push({
      ...row,
      price: netPrice,
      price_gross: grossPrice,
      rule_percentage,
      sales_contribution,
    });
    group.summary.clients_total += 1;
    group.summary.sales_total = roundMoney(group.summary.sales_total + sales_contribution);
    group.summary.transaction_amount_total = roundMoney(group.summary.transaction_amount_total + netPrice);
    group.summary.incentives_total = roundMoney(group.summary.incentives_total + incAmount);
    group.summary.sms_total += Number(row.sms_quantity || 0);
  }

  const groups = Array.from(groupsMap.values()).sort((a, b) => {
    if (a.year !== b.year) return b.year - a.year;
    return b.month - a.month;
  });

  return { months_back: safeMonths, groups };
}

/**
 * Idempotent Incentive Approval & Earnings Synchronization
 *
 * Ensures:
 * - Approval does NOT change performance month/year.
 * - Prior-month submissions approved in subsequent months credit the original performance month.
 * - Repeated approvals do NOT duplicate records or amounts.
 * - Rejections and refunds safely remove materialized earnings.
 */
export async function syncIncentiveStatus({
  submissionId,
  companyId,
  nextStatus,
  approvedByUserId,
}) {
  const allowed = ['pending', 'approved', 'rejected', 'refunded'];
  if (!allowed.includes(String(nextStatus))) {
    throw new Error(`Invalid status: ${nextStatus}. Must be one of ${allowed.join(', ')}`);
  }

  // 1. Fetch current submission
  const existing = await query(
    `SELECT *
     FROM incentive_submissions
     WHERE id = $1::int AND company_id = $2::int`,
    [submissionId, companyId],
  );
  if (!existing.rows.length) {
    throw new Error('Incentive submission not found');
  }

  const current = existing.rows[0];
  const perfMonth = current.performance_month || new Date(current.submitted_at).getUTCMonth() + 1;
  const perfYear = current.performance_year || new Date(current.submitted_at).getUTCFullYear();

  // 2. Update submission status and metadata without touching performance_month / performance_year
  const updateResult = await query(
    `UPDATE incentive_submissions
     SET status = $1::varchar(20),
         approved_by = CASE WHEN $1::varchar(20) = 'approved' THEN $2::int ELSE NULL END,
         approved_at = CASE WHEN $1::varchar(20) = 'approved' THEN COALESCE(approved_at, NOW()) ELSE NULL END,
         performance_month = COALESCE(performance_month, $3::int),
         performance_year = COALESCE(performance_year, $4::int)
     WHERE id = $5::int
       AND company_id = $6::int
     RETURNING *`,
    [nextStatus, approvedByUserId, perfMonth, perfYear, submissionId, companyId],
  );
  const updated = updateResult.rows[0];

  // 3. Sync incentive_earnings materialized table
  if (updated.status === 'approved') {
    await query(
      `INSERT INTO incentive_earnings (
         company_id, employee_id, submission_id,
         earned_month, earned_year, earned_at,
         client_name, product_name, package_type, payment_mode, sms_quantity, price, incentive_amount, client_location,
         submitted_at, approved_by, approved_at
       )
       VALUES (
         $1::int, $2::int, $3::int,
         $4::int, $5::int, $6::timestamptz,
         $7, $8, $9, $10, $11::int, $12::decimal(10,2), $13::decimal(10,2), $14,
         $15::timestamptz, $16::int, $17::timestamptz
       )
       ON CONFLICT (submission_id)
       DO UPDATE SET
         earned_month = EXCLUDED.earned_month,
         earned_year = EXCLUDED.earned_year,
         earned_at = EXCLUDED.earned_at,
         client_name = EXCLUDED.client_name,
         product_name = EXCLUDED.product_name,
         package_type = EXCLUDED.package_type,
         payment_mode = EXCLUDED.payment_mode,
         sms_quantity = EXCLUDED.sms_quantity,
         price = EXCLUDED.price,
         incentive_amount = EXCLUDED.incentive_amount,
         client_location = EXCLUDED.client_location,
         approved_by = EXCLUDED.approved_by,
         approved_at = EXCLUDED.approved_at`,
      [
        updated.company_id,
        updated.employee_id,
        updated.id,
        perfMonth,
        perfYear,
        updated.submitted_at, // earned_at corresponds to performance/submission period
        updated.client_name,
        updated.product_name,
        updated.package_type,
        updated.payment_mode,
        updated.sms_quantity || null,
        updated.price || 0,
        updated.incentive_amount,
        updated.client_location,
        updated.submitted_at,
        updated.approved_by,
        updated.approved_at,
      ],
    );
  } else {
    // Rejected, refunded, or pending: remove from earnings
    await query(
      `DELETE FROM incentive_earnings
       WHERE submission_id = $1::int AND company_id = $2::int`,
      [submissionId, companyId],
    );
  }

  return updated;
}

/**
 * Sum target/sales contribution across incentive submission rows, honoring
 * rule-defined target_percent / percent_of_price splits and falling back to
 * full sale price when no target percentage applies.
 */
export function sumSalesContributionForSubmissions(rows = [], rulesConfig = null) {
  let total = 0;
  for (const row of rows) {
    total += resolveEffectiveSubmissionSalesContribution(row, rulesConfig).sales_contribution;
  }
  return roundMoney(total);
}

/**
 * Evaluate employee monthly sales target completion and matching salary tier.
 *
 * Rules:
 * 1. If the employee has an assigned Monthly Employee Sales Target (> 0), they
 *    must reach it (`salesTotal >= assignedTarget`) to unlock any Target Bonus.
 * 2. When reached (or if no monthly target is assigned), find the highest active
 *    Salary Tier (`min_sales_amount <= salesTotal`).
 * 3. Add the tier's full `target_total_salary` on top of Base Salary as the
 *    Target Achievement Bonus.
 */
export async function evaluateEmployeeTargetBonus({
  companyId,
  employeeId,
  month,
  year,
  salesTotal = null,
  rulesConfig = null,
  qFn = query,
}) {
  let effectiveSalesTotal = salesTotal;
  if (effectiveSalesTotal === null || effectiveSalesTotal === undefined) {
    const cfg = rulesConfig || await getCompanyIncentiveRules(companyId);
    const salesRes = await qFn(
      `SELECT product_name, sms_quantity, rate, price, package_type
       FROM incentive_submissions
       WHERE employee_id = $1::int
         AND company_id  = $2::int
         AND status      = 'approved'
         AND COALESCE(performance_month, EXTRACT(MONTH FROM (submitted_at AT TIME ZONE 'Asia/Kolkata'))::int) = $3::int
         AND COALESCE(performance_year,  EXTRACT(YEAR  FROM (submitted_at AT TIME ZONE 'Asia/Kolkata'))::int) = $4::int`,
      [employeeId, companyId, month, year],
    );
    effectiveSalesTotal = sumSalesContributionForSubmissions(salesRes.rows, cfg);
  }
  const normalizedSalesTotal = roundMoney(effectiveSalesTotal);

  const targetRes = await qFn(
    `SELECT target_sales_amount
     FROM employee_monthly_sales_targets
     WHERE company_id = $1::int
       AND employee_id = $2::int
       AND month = $3::int
       AND year = $4::int
     LIMIT 1`,
    [companyId, employeeId, month, year],
  );
  const rawAssignedTarget = targetRes.rows[0]?.target_sales_amount;
  const assignedTarget = rawAssignedTarget !== null && rawAssignedTarget !== undefined
    ? Number(rawAssignedTarget)
    : null;
  const hasAssignedTarget = assignedTarget !== null && Number.isFinite(assignedTarget) && assignedTarget > 0;
  const targetReached = !hasAssignedTarget || normalizedSalesTotal >= assignedTarget;

  let tierApplied = null;
  if (targetReached) {
    const tierRes = await qFn(
      `SELECT min_sales_amount, target_total_salary
       FROM company_sales_target_tiers
       WHERE company_id = $1::int
         AND is_active = TRUE
         AND min_sales_amount <= $2::decimal(12,2)
       ORDER BY min_sales_amount DESC
       LIMIT 1`,
      [companyId, normalizedSalesTotal],
    );
    tierApplied = tierRes.rows[0] || null;
  }

  const targetSalary = tierApplied ? roundMoney(Number(tierApplied.target_total_salary || 0)) : 0;
  return {
    sales_total: normalizedSalesTotal,
    assigned_target: assignedTarget,
    has_assigned_target: hasAssignedTarget,
    target_reached: targetReached,
    tier_applied: tierApplied,
    target_salary: targetSalary,
    target_bonus: targetSalary,
  };
}

/**
 * Keep unfinalized legacy `payroll_calculations` rows synchronized with approved
 * incentives, target completion, and full Target Salary bonus.
 */
export async function syncLegacyPayrollTargetAndIncentives({
  companyId,
  employeeId,
  month,
  year,
  rulesConfig = null,
  qFn = query,
}) {
  const payrollRes = await qFn(
    `SELECT id, basic_salary, total_allowances, total_deductions,
            late_penalties, early_leave_penalties, working_days, present_days, status
     FROM payroll_calculations
     WHERE employee_id = $1::int
       AND company_id = $2::int
       AND month = $3::int
       AND year = $4::int
     LIMIT 1`,
    [employeeId, companyId, month, year],
  );
  const payroll = payrollRes.rows[0];
  if (!payroll) return null;
  const statusLower = String(payroll.status || 'draft').trim().toLowerCase();
  if (['approved', 'published', 'paid'].includes(statusLower)) return null;

  const subsRes = await qFn(
    `SELECT product_name, sms_quantity, rate, price, package_type, incentive_amount
     FROM incentive_submissions
     WHERE employee_id = $1::int
       AND company_id = $2::int
       AND status = 'approved'
       AND COALESCE(performance_month, EXTRACT(MONTH FROM (submitted_at AT TIME ZONE 'Asia/Kolkata'))::int) = $3::int
       AND COALESCE(performance_year, EXTRACT(YEAR FROM (submitted_at AT TIME ZONE 'Asia/Kolkata'))::int) = $4::int`,
    [employeeId, companyId, month, year],
  );
  const totalIncentives = roundMoney(
    subsRes.rows.reduce((sum, r) => sum + Number(r.incentive_amount || 0), 0),
  );
  const cfg = rulesConfig || await getCompanyIncentiveRules(companyId);
  const salesTotal = sumSalesContributionForSubmissions(subsRes.rows, cfg);
  const targetEval = await evaluateEmployeeTargetBonus({
    companyId,
    employeeId,
    month,
    year,
    salesTotal,
    rulesConfig: cfg,
    qFn,
  });

  const basicSalary = Number(payroll.basic_salary || 0);
  const workingDays = Number(payroll.working_days || 26);
  const presentDays = Number(payroll.present_days || 0);
  const earnedBasic = workingDays > 0 ? (basicSalary / workingDays) * presentDays : 0;
  const targetBonus = targetEval.target_bonus;
  const grossSalary = roundMoney(earnedBasic + targetBonus + Number(payroll.total_allowances || 0) + totalIncentives);
  const netSalary = roundMoney(
    grossSalary -
    Number(payroll.total_deductions || 0) -
    Number(payroll.late_penalties || 0) -
    Number(payroll.early_leave_penalties || 0),
  );

  const updRes = await qFn(
    `UPDATE payroll_calculations
     SET incentives = $1::decimal(10,2),
         sales_total = $2::decimal(12,2),
         target_total_salary = $3::decimal(10,2),
         extra_income = $4::decimal(10,2),
         gross_salary = $5::decimal(10,2),
         net_salary = $6::decimal(10,2),
         processed_at = NOW()
     WHERE id = $7::int
       AND company_id = $8::int
     RETURNING *`,
    [totalIncentives, salesTotal, targetEval.target_salary, targetBonus, grossSalary, netSalary, payroll.id, companyId],
  );
  return updRes.rows[0] || null;
}
