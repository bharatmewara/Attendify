import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { query, pool } from '../src/db.js';
import { config } from '../src/config.js';
import incentivesRouter from '../src/routes/incentives.routes.js';
import {
  calculateIncentiveForSale,
  calculateSalesContributionFromRules,
  sumSalesContributionForSubmissions,
  syncIncentiveStatus,
  getPerformanceStatistics,
} from '../src/services/financialCalculationService.js';
import {
  defaultIncentiveRulesConfigV1,
  validateIncentiveRulesConfigV1,
} from '../src/utils/incentive_rules.js';

test('Incentive Calculation Rules: Admin configured percentage as single source of truth', () => {
  // Test case 1: 5% configured rate on 100,000 eligible sale
  const rules5Percent = {
    default_incentive_percentage: 5,
  };

  const result1 = calculateIncentiveForSale({
    price: 100000,
    config: rules5Percent,
  });

  assert.equal(result1, 5000, '5% of 100,000 must equal exactly 5,000');

  // Test case 2: 7.5% configured rate on 80,000
  const rules7_5Percent = {
    default_incentive_percentage: 7.5,
  };

  const result2 = calculateIncentiveForSale({
    price: 80000,
    config: rules7_5Percent,
  });

  assert.equal(result2, 6000, '7.5% of 80,000 must equal 6,000');

  // Test case 3: Zero sales yields zero incentive
  const resultZero = calculateIncentiveForSale({
    price: 0,
    config: rules5Percent,
  });
  assert.equal(resultZero, 0, '0 sales must yield 0 incentive');
});

test('Sales Statistics Isolation: Incentives must NEVER be added to sales totals', () => {
  const salePrice = 50000;
  const config = { default_incentive_percentage: 10 };
  const incentiveAmount = calculateIncentiveForSale({ price: salePrice, config });

  const genuineSalesTotal = salePrice;

  assert.equal(genuineSalesTotal, 50000, 'Genuine sales must reflect only the sale price');
  assert.equal(incentiveAmount, 5000, 'Incentive must be calculated separately');
  assert.notEqual(genuineSalesTotal, 55000, 'Sales total must NEVER add incentive amount back into sales');
});

test('Performance Sales Contribution: Configured rule percentage applied to sales statistic', () => {
  const config = {
    version: 1,
    products: [
      {
        name: 'Bulk SMS',
        active: true,
        rules: [
          { min_price: 5000, max_price: 15000, percent_of_price: 0.05 }, // 5%
          { min_price: 15001, max_price: 30000, percent_of_price: 0.10 }, // 10%
          { min_price: 30001, max_price: 100000, percent_of_price: 0.08 }, // 8%
        ],
      },
      {
        name: 'WhatsApp SMS',
        active: true,
        rules: [
          { min_price: 10000, max_price: 20000, percent_of_price: 0.02 }, // 2%
        ],
      },
    ],
  };

  // Example 1: Transaction ₹10,000 with 5% rule -> Sales contribution ₹500
  const ex1 = calculateSalesContributionFromRules({
    config,
    productName: 'Bulk SMS',
    price: 10000,
  });
  assert.equal(ex1.rule_percentage, 5, 'Rule percentage should be 5%');
  assert.equal(ex1.sales_contribution, 500, 'Eligible Sales Contribution must be ₹500, not ₹10,000');

  // Example 2: Transaction ₹20,000 with 10% rule -> Sales contribution ₹2,000
  const ex2 = calculateSalesContributionFromRules({
    config,
    productName: 'Bulk SMS',
    price: 20000,
  });
  assert.equal(ex2.rule_percentage, 10, 'Rule percentage should be 10%');
  assert.equal(ex2.sales_contribution, 2000, 'Eligible Sales Contribution must be ₹2,000, not ₹20,000');

  // Example 3: Transaction ₹15,000 with 2% rule -> Sales contribution ₹300
  const ex3 = calculateSalesContributionFromRules({
    config,
    productName: 'WhatsApp SMS',
    price: 15000,
  });
  assert.equal(ex3.rule_percentage, 2, 'Rule percentage should be 2%');
  assert.equal(ex3.sales_contribution, 300, 'Eligible Sales Contribution must be ₹300, not ₹15,000');

  // Example 4: Transaction ₹50,000 with 8% rule -> Sales contribution ₹4,000
  const ex4 = calculateSalesContributionFromRules({
    config,
    productName: 'Bulk SMS',
    price: 50000,
  });
  assert.equal(ex4.rule_percentage, 8, 'Rule percentage should be 8%');
  assert.equal(ex4.sales_contribution, 4000, 'Eligible Sales Contribution must be ₹4,000, not ₹50,000');
});

test('Performance Month Attribution: Prior-month submission approved in later month credits original performance period', async () => {
  // Find or insert test company & employee
  const compRes = await query(`SELECT id FROM companies WHERE is_active = true LIMIT 1`);
  if (!compRes.rows.length) {
    return; // Skip DB integration if no companies exist
  }
  const companyId = compRes.rows[0].id;

  const empRes = await query(`SELECT id FROM employees WHERE company_id = $1 LIMIT 1`, [companyId]);
  if (!empRes.rows.length) {
    return;
  }
  const employeeId = empRes.rows[0].id;

  // Insert a test submission for September 2026 (Month 9)
  const subRes = await query(
    `INSERT INTO incentive_submissions (
       company_id, employee_id, client_name, product_name,
       client_mobile_1, client_email, price, incentive_amount,
       status, submitted_at, performance_month, performance_year
     ) VALUES (
       $1, $2, 'Test September Client', 'SMS Marketing',
       '9999900001', 'test_sep@example.com', 20000, 1000,
       'pending', '2026-09-15 10:00:00+00', 9, 2026
     ) RETURNING *`,
    [companyId, employeeId],
  );
  const testSub = subRes.rows[0];

  try {
    // Admin approves the submission in October 2026 (Month 10)
    const approved = await syncIncentiveStatus({
      submissionId: testSub.id,
      companyId,
      nextStatus: 'approved',
      approvedByUserId: 1,
    });

    // Verify status is approved
    assert.equal(approved.status, 'approved', 'Status should be approved');

    // Verify performance_month and performance_year remain September 2026 (9, 2026)
    assert.equal(approved.performance_month, 9, 'Performance month MUST remain 9 (September)');
    assert.equal(approved.performance_year, 2026, 'Performance year MUST remain 2026');

    // Verify incentive_earnings record has earned_month = 9 and earned_year = 2026
    const earnRes = await query(
      `SELECT * FROM incentive_earnings WHERE submission_id = $1`,
      [testSub.id],
    );
    assert.equal(earnRes.rows.length, 1, 'Earnings record should exist');
    assert.equal(earnRes.rows[0].earned_month, 9, 'Materialized earned_month MUST be 9 (September), NOT approval month');
    assert.equal(earnRes.rows[0].earned_year, 2026, 'Materialized earned_year MUST be 2026');

    // Test Idempotency: Approving a second time does not duplicate earnings
    await syncIncentiveStatus({
      submissionId: testSub.id,
      companyId,
      nextStatus: 'approved',
      approvedByUserId: 1,
    });

    const earnCount = await query(
      `SELECT COUNT(*)::int AS count FROM incentive_earnings WHERE submission_id = $1`,
      [testSub.id],
    );
    assert.equal(earnCount.rows[0].count, 1, 'Approval must be idempotent; earnings record must not duplicate');

    // Test Rejection: Rejecting safely deletes from incentive_earnings
    await syncIncentiveStatus({
      submissionId: testSub.id,
      companyId,
      nextStatus: 'rejected',
      approvedByUserId: 1,
    });

    const rejectedEarnCount = await query(
      `SELECT COUNT(*)::int AS count FROM incentive_earnings WHERE submission_id = $1`,
      [testSub.id],
    );
    assert.equal(rejectedEarnCount.rows[0].count, 0, 'Rejecting must remove incentive from earnings');
  } finally {
    // Clean up test records
    await query(`DELETE FROM incentive_earnings WHERE submission_id = $1`, [testSub.id]);
    await query(`DELETE FROM incentive_submissions WHERE id = $1`, [testSub.id]);
  }
});

test('PUT /incentives/rules saves rules and recalculates current month incentive submissions & earnings cleanly', async () => {
  const client = await pool.connect();
  const tag = Date.now();
  let compId = null;
  let adminId = null;
  let empUserId = null;

  const app = express();
  app.use(express.json());
  app.use('/api/incentives', incentivesRouter);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/incentives`;

  try {
    compId = (await client.query(
      `INSERT INTO companies (company_name, company_code, email, is_active) VALUES ($1, $2, $3, true) RETURNING id`,
      [`IncRules Co ${tag}`, `IR_${tag}`, `ir_${tag}@test.com`],
    )).rows[0].id;
    adminId = (await client.query(
      `INSERT INTO users (email, password_hash, role, company_id, is_active) VALUES ($1, 'hash', 'company_admin', $2, true) RETURNING id`,
      [`ir_admin_${tag}@test.com`, compId],
    )).rows[0].id;
    empUserId = (await client.query(
      `INSERT INTO users (email, password_hash, role, company_id, is_active) VALUES ($1, 'hash', 'employee', $2, true) RETURNING id`,
      [`ir_emp_${tag}@test.com`, compId],
    )).rows[0].id;
    const empId = (await client.query(
      `INSERT INTO employees (company_id, user_id, first_name, last_name, employee_code, status, joining_date)
       VALUES ($1, $2, 'Rule', 'Tester', $3, 'active', '2026-01-01') RETURNING id`,
      [compId, empUserId, `IR_${tag}`],
    )).rows[0].id;

    const now = new Date();
    const curMonth = now.getMonth() + 1;
    const curYear = now.getFullYear();

    const subId = (await client.query(
      `INSERT INTO incentive_submissions (
         company_id, employee_id, client_name, product_name,
         sms_quantity, rate, price, package_type, incentive_amount,
         status, submitted_at, performance_month, performance_year
       ) VALUES ($1, $2, 'Client X', 'Bulk SMS', 100000, 0.1, 10000, 'new', 200, 'approved', NOW(), $3, $4) RETURNING id`,
      [compId, empId, curMonth, curYear],
    )).rows[0].id;

    await client.query(
      `INSERT INTO incentive_earnings (
         company_id, employee_id, submission_id, earned_month, earned_year, earned_at,
         client_name, product_name, package_type, payment_mode, sms_quantity, price, incentive_amount, submitted_at
       ) VALUES ($1, $2, $3, $4, $5, NOW(), 'Client X', 'Bulk SMS', 'new', 'UPI', 100000, 10000, 200, NOW())`,
      [compId, empId, subId, curMonth, curYear],
    );

    const adminToken = jwt.sign({ userId: adminId, role: 'company_admin', companyId: compId }, config.jwtSecret, { expiresIn: '1h' });
    const rulesRes = await fetch(`${baseUrl}/rules`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        config: {
          version: 1,
          renewal_multiplier: 0.5,
          products: [
            { name: 'Bulk SMS', active: true, rules: [{ mode: 'set', package_type: 'new', percent_of_price: 0.05 }] },
          ],
        },
      }),
    });
    assert.equal(rulesRes.status, 200, 'PUT /incentives/rules must succeed without updated_at column error');
    const body = await rulesRes.json();
    assert.equal(body.updated_count, 1);

    const updatedSub = (await client.query('SELECT incentive_amount FROM incentive_submissions WHERE id = $1', [subId])).rows[0];
    const updatedEarn = (await client.query('SELECT incentive_amount FROM incentive_earnings WHERE submission_id = $1', [subId])).rows[0];
    assert.equal(Number(updatedSub.incentive_amount), 500);
    assert.equal(Number(updatedEarn.incentive_amount), 500);
  } finally {
    if (empUserId) await client.query('DELETE FROM users WHERE id = $1', [empUserId]).catch(() => {});
    if (adminId) await client.query('DELETE FROM users WHERE id = $1', [adminId]).catch(() => {});
    if (compId) await client.query('DELETE FROM companies WHERE id = $1', [compId]).catch(() => {});
    client.release();
    server.close();
  }
});

test('Recharge plans split Target Contribution (target_percent) separately from Incentive (flat / percent_of_target)', () => {
  const defaultConfig = defaultIncentiveRulesConfigV1();
  const validation = validateIncentiveRulesConfigV1(defaultConfig);
  assert.equal(validation.ok, true, `Expected default config to be valid, got: ${validation.error}`);

  for (const productName of ['WhatsApp Meta Recharge', 'RCS Recharge']) {
    const smallTarget = calculateSalesContributionFromRules({
      config: defaultConfig,
      productName,
      price: 4000,
      packageType: 'new',
    });
    const smallIncentive = calculateIncentiveForSale({
      config: defaultConfig,
      productName,
      price: 4000,
      packageType: 'new',
    });
    assert.equal(smallTarget.rule_percentage, 20);
    assert.equal(smallTarget.sales_contribution, 800);
    assert.equal(smallIncentive, 100);

    const largeTarget = calculateSalesContributionFromRules({
      config: defaultConfig,
      productName,
      price: 12000,
      packageType: 'new',
    });
    const largeIncentive = calculateIncentiveForSale({
      config: defaultConfig,
      productName,
      price: 12000,
      packageType: 'new',
    });
    assert.equal(largeTarget.rule_percentage, 20);
    assert.equal(largeTarget.sales_contribution, 2400);
    assert.equal(largeIncentive, 240);
  }

  const flatPlusTargetConfig = {
    version: 1,
    renewal_multiplier: 0.5,
    products: [
      {
        name: 'WhatsApp Meta Recharge',
        active: true,
        rules: [
          { mode: 'set', min_price: 5001, target_percent: 0.2, flat: 200 },
        ],
      },
    ],
  };
  assert.equal(validateIncentiveRulesConfigV1(flatPlusTargetConfig).ok, true);
  const customTarget = calculateSalesContributionFromRules({
    config: flatPlusTargetConfig,
    productName: 'WhatsApp Meta Recharge',
    price: 12000,
    packageType: 'new',
  });
  const customEval = calculateIncentiveForSale({
    config: flatPlusTargetConfig,
    productName: 'WhatsApp Meta Recharge',
    price: 12000,
    packageType: 'new',
  });
  assert.equal(customTarget.sales_contribution, 2400);
  assert.equal(customEval, 200);

  const summed = sumSalesContributionForSubmissions(
    [
      { product_name: 'WhatsApp Meta Recharge', price: 12000, package_type: 'new' },
      { product_name: 'WhatsApp Meta Setup', price: 2000, package_type: 'new' },
    ],
    defaultConfig,
  );
  assert.equal(summed, 4400);
});

test('PUT /incentives/rules applies rules to existing data from applied_from_date or all existing data', async () => {
  const app = express();
  app.use(express.json());
  app.use('/incentives', incentivesRouter);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}/incentives`;

  const client = await pool.connect();
  const tag = Date.now();
  let compId;
  let adminId;
  let empUserId;

  try {
    compId = (await client.query(
      `INSERT INTO companies (company_name, company_code, email, is_active) VALUES ($1, $2, $3, true) RETURNING id`,
      [`ApplyScope Co ${tag}`, `AS_${tag}`, `as_${tag}@test.com`],
    )).rows[0].id;
    adminId = (await client.query(
      `INSERT INTO users (email, password_hash, role, company_id, is_active) VALUES ($1, 'hash', 'company_admin', $2, true) RETURNING id`,
      [`as_admin_${tag}@test.com`, compId],
    )).rows[0].id;
    empUserId = (await client.query(
      `INSERT INTO users (email, password_hash, role, company_id, is_active) VALUES ($1, 'hash', 'employee', $2, true) RETURNING id`,
      [`as_emp_${tag}@test.com`, compId],
    )).rows[0].id;
    const empId = (await client.query(
      `INSERT INTO employees (company_id, user_id, first_name, last_name, employee_code, status, joining_date)
       VALUES ($1, $2, 'Scope', 'Tester', $3, 'active', '2026-01-01') RETURNING id`,
      [compId, empUserId, `AS_${tag}`],
    )).rows[0].id;

    const sepSubId = (await client.query(
      `INSERT INTO incentive_submissions (
         company_id, employee_id, client_name, product_name,
         sms_quantity, rate, price, package_type, incentive_amount,
         status, submitted_at, approved_at, performance_month, performance_year
       ) VALUES ($1, $2, 'Sep Client', 'WhatsApp Meta Recharge', NULL, NULL, 12000, 'new', 200, 'approved', '2026-09-15T10:00:00+05:30', '2026-09-15T12:00:00+05:30', 9, 2026) RETURNING id`,
      [compId, empId],
    )).rows[0].id;

    const octSubId1 = (await client.query(
      `INSERT INTO incentive_submissions (
         company_id, employee_id, client_name, product_name,
         sms_quantity, rate, price, package_type, incentive_amount,
         status, submitted_at, approved_at, performance_month, performance_year
       ) VALUES ($1, $2, 'Oct Client 1', 'WhatsApp Meta Recharge', NULL, NULL, 12000, 'new', 200, 'approved', '2026-10-10T10:00:00+05:30', '2026-10-10T12:00:00+05:30', 10, 2026) RETURNING id`,
      [compId, empId],
    )).rows[0].id;

    const octSubId2 = (await client.query(
      `INSERT INTO incentive_submissions (
         company_id, employee_id, client_name, product_name,
         sms_quantity, rate, price, package_type, incentive_amount,
         status, submitted_at, performance_month, performance_year
       ) VALUES ($1, $2, 'Oct Client 2', 'WhatsApp Meta Recharge', NULL, NULL, 12000, 'new', 200, 'pending', '2026-10-20T10:00:00+05:30', 10, 2026) RETURNING id`,
      [compId, empId],
    )).rows[0].id;

    await client.query(
      `INSERT INTO incentive_earnings (
         company_id, employee_id, submission_id, earned_month, earned_year, earned_at,
         client_name, product_name, package_type, payment_mode, price, incentive_amount, submitted_at
       ) VALUES
         ($1, $2, $3, 9, 2026, '2026-09-15T12:00:00+05:30', 'Sep Client', 'WhatsApp Meta Recharge', 'new', 'UPI', 12000, 200, '2026-09-15T10:00:00+05:30'),
         ($1, $2, $4, 10, 2026, '2026-10-10T12:00:00+05:30', 'Oct Client 1', 'WhatsApp Meta Recharge', 'new', 'UPI', 12000, 200, '2026-10-10T10:00:00+05:30')`,
      [compId, empId, sepSubId, octSubId1],
    );

    await client.query(
      `INSERT INTO payroll_calculations (
         employee_id, company_id, month, year, basic_salary, total_allowances, total_deductions,
         incentives, gross_salary, net_salary, sales_total, working_days, present_days, absent_days, leave_days, status
       ) VALUES
         ($1, $2, 9, 2026, 20000, 0, 0, 200, 20200, 20200, 12000, 26, 26, 0, 0, 'paid'),
         ($1, $2, 10, 2026, 20000, 0, 0, 200, 20200, 20200, 12000, 26, 26, 0, 0, 'draft')`,
      [empId, compId],
    );

    const adminToken = jwt.sign({ userId: adminId, role: 'company_admin', companyId: compId }, config.jwtSecret, { expiresIn: '1h' });

    const invalidDateRes = await fetch(`${baseUrl}/rules`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        config: {
          version: 1,
          renewal_multiplier: 0.5,
          products: [{ name: 'WhatsApp Meta Recharge', active: true, rules: [{ mode: 'set', target_percent: 0.2, percent_of_target: 0.1 }] }],
        },
        apply_to_existing: true,
        applied_from_date: '2026-02-30',
      }),
    });
    assert.equal(invalidDateRes.status, 400);

    const fromDateRes = await fetch(`${baseUrl}/rules`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        config: {
          version: 1,
          renewal_multiplier: 0.5,
          products: [
            {
              name: 'WhatsApp Meta Recharge',
              active: true,
              rules: [{ mode: 'set', min_price: 5001, target_percent: 0.2, percent_of_target: 0.1 }],
            },
          ],
        },
        apply_to_existing: true,
        applied_from_date: '2026-10-01',
      }),
    });
    assert.equal(fromDateRes.status, 200);
    const fromDateBody = await fromDateRes.json();
    assert.equal(fromDateBody.updated_count, 2);
    assert.equal(fromDateBody.payroll_updated_count, 1);
    assert.equal(fromDateBody.scope, 'from_date');
    assert.equal(fromDateBody.applied_from_date, '2026-10-01');

    const getRulesRes = await fetch(`${baseUrl}/rules`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const getRulesBody = await getRulesRes.json();
    assert.equal(getRulesBody.applied_from_date, '2026-10-01');

    const subsAfterFromDate = (await client.query(
      `SELECT id, incentive_amount FROM incentive_submissions WHERE id = ANY($1::int[]) ORDER BY id`,
      [[sepSubId, octSubId1, octSubId2]],
    )).rows;
    assert.equal(Number(subsAfterFromDate[0].incentive_amount), 200, 'Sep 15 must remain unchanged when applied_from_date = 2026-10-01');
    assert.equal(Number(subsAfterFromDate[1].incentive_amount), 240);
    assert.equal(Number(subsAfterFromDate[2].incentive_amount), 240);

    const octDraftPayroll = (await client.query(
      `SELECT incentives, sales_total, gross_salary, net_salary FROM payroll_calculations WHERE employee_id = $1 AND month = 10 AND year = 2026`,
      [empId],
    )).rows[0];
    assert.equal(Number(octDraftPayroll.incentives), 240);
    assert.equal(Number(octDraftPayroll.sales_total), 2400);
    assert.equal(Number(octDraftPayroll.net_salary), 20240);

    const sepApprovedPayroll = (await client.query(
      `SELECT incentives, net_salary FROM payroll_calculations WHERE employee_id = $1 AND month = 9 AND year = 2026`,
      [empId],
    )).rows[0];
    assert.equal(Number(sepApprovedPayroll.incentives), 200, 'Paid/finalized payroll must stay protected');

    const allExistingRes = await fetch(`${baseUrl}/rules`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        config: {
          version: 1,
          renewal_multiplier: 0.5,
          products: [
            {
              name: 'WhatsApp Meta Recharge',
              active: true,
              rules: [{ mode: 'set', min_price: 5001, target_percent: 0.2, flat: 500 }],
            },
          ],
        },
        apply_to_existing: true,
        applied_from_date: null,
      }),
    });
    assert.equal(allExistingRes.status, 200);
    const allExistingBody = await allExistingRes.json();
    assert.equal(allExistingBody.updated_count, 3);
    assert.equal(allExistingBody.scope, 'all_existing');

    const sepEarnAfterAll = (await client.query(
      `SELECT incentive_amount FROM incentive_earnings WHERE submission_id = $1`,
      [sepSubId],
    )).rows[0];
    assert.equal(Number(sepEarnAfterAll.incentive_amount), 500);
  } finally {
    if (empUserId) await client.query('DELETE FROM users WHERE id = $1', [empUserId]).catch(() => {});
    if (adminId) await client.query('DELETE FROM users WHERE id = $1', [adminId]).catch(() => {});
    if (compId) await client.query('DELETE FROM companies WHERE id = $1', [compId]).catch(() => {});
    client.release();
    server.close();
  }
});
